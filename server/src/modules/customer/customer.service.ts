import { withPartyTransaction } from "../finance/party-account.service";
import {
  keptFields,
  mergeSnapshot,
  type MergeKeep,
} from "./customer-merge-extras";
import { z } from "zod";
import { customerBody, validateCustomerIdentity } from "./customer.validation";
import { Prisma } from "@prisma/client";
import bcrypt from "bcryptjs";
import prisma from "../../prisma/client";
import { CustomerRepository } from "./customer.repository";
import {
  NotFoundError,
  ConflictError,
  BadRequestError,
  ForbiddenError,
} from "../../shared/errors/appError";

/** The anniversary (YYYY-MM-DD text on the API) as a date for the birthday / anniversary report (#97). */
export function anniversaryOn(
  text: string | null | undefined,
): Date | null | undefined {
  if (text === undefined) return undefined;
  return text ? new Date(`${text}T00:00:00Z`) : null;
}

export class CustomerService {
  private customerRepository: CustomerRepository;

  constructor() {
    this.customerRepository = new CustomerRepository();
  }

  async listCustomers(params: {
    page: number;
    limit: number;
    search?: string;
    category?: string;
    branchId?: string;
    createdById?: string;
    deleted?: boolean;
  }) {
    const skip = (params.page - 1) * params.limit;

    const { customers, total } = await this.customerRepository.listCustomers({
      skip,
      take: params.limit,
      search: params.search,
      category: params.category,
      branchId: params.branchId,
      createdById: params.createdById,
      deleted: params.deleted,
    });

    return {
      customers: customers.map((customer) => ({
        ...customer,
        id: customer.id,
        firstName: customer.firstName,
        lastName: customer.lastName,
        email: customer.email,
        phoneNumber: customer.phoneNumber,
        dateOfBirth: customer.dateOfBirth,
        driverLicenseNumber: customer.driverLicenseNumber,
        address: customer.address,
        city: customer.city,
        state: customer.state,
        country: customer.country,
        preferredContactMethod: customer.preferredContactMethod,
        branchId: customer.branchId,
        createdBy: (customer as any).createdBy ?? null,
        createdAt: customer.createdAt,
        updatedAt: customer.updatedAt,
      })),

      meta: {
        total,
        page: params.page,
        limit: params.limit,
        totalPages: Math.ceil(total / params.limit),
      },
    };
  }

  async getCustomer(id: string) {
    const customer = await this.customerRepository.findCustomerById(id);

    if (!customer) {
      throw new NotFoundError("Customer not found");
    }

    return {
      ...customer,
      id: customer.id,
      firstName: customer.firstName,
      lastName: customer.lastName,
      email: customer.email,
      phoneNumber: customer.phoneNumber,
      dateOfBirth: customer.dateOfBirth,
      driverLicenseNumber: customer.driverLicenseNumber,
      address: customer.address,
      city: customer.city,
      state: customer.state,
      country: customer.country,
      preferredContactMethod: customer.preferredContactMethod,
      branchId: customer.branchId,
      hasAccount: !!customer.account,
      account: customer.account,
      documents: customer.documents,
      serviceHistory: customer.serviceHistory,
      createdAt: customer.createdAt,
      updatedAt: customer.updatedAt,
    };
  }

  // Create a portal account for a customer, or reset the password of an
  // existing one. Used by staff to provision customer logins.
  async upsertCustomerAccount(
    customerId: string,
    data: {
      password: string;
      isActive?: boolean;
    },
  ) {
    const customer = await this.customerRepository.findCustomerById(customerId);

    if (!customer) {
      throw new NotFoundError("Customer not found");
    }

    if (!customer.email || customer.mergedIntoId)
      throw new BadRequestError(
        "An active customer with an email is required for portal access",
      );

    const passwordHash = await bcrypt.hash(data.password, 10);

    const existing = await prisma.customerAccount.findUnique({
      where: {
        customerId,
      },
    });

    let account;
    let created = false;

    if (existing) {
      account = await prisma.customerAccount.update({
        where: {
          customerId,
        },

        data: {
          passwordHash,

          ...(data.isActive !== undefined
            ? {
                isActive: data.isActive,
              }
            : {}),
        },
      });
    } else {
      created = true;

      account = await prisma.customerAccount.create({
        data: {
          customerId,
          passwordHash,

          ...(data.isActive !== undefined
            ? {
                isActive: data.isActive,
              }
            : {}),
        },
      });
    }

    return {
      id: account.id,
      created,
      isActive: account.isActive,
      lastLoginAt: account.lastLoginAt,
    };
  }

  async createCustomer(
    input: z.infer<typeof customerBody> & {
      createdById?: string;
    },
  ) {
    const { createdById, ...body } = input;

    const data = customerBody.superRefine(validateCustomerIdentity).parse(body);

    if (
      data.email &&
      (await prisma.customer.findUnique({
        where: {
          email: data.email,
        },
      }))
    )
      throw new ConflictError(
        "A customer with this email address already exists",
      );

    await this.assertOrganization(data.organizationId);
    const duplicates = await this.findDuplicates(data);

    const customer = await prisma.$transaction(async (tx) => {
      let code = data.code;

      if (!code) {
        const prefix = customerCodePrefix(data.companyName || data.firstName);

        // Admin-supplied legacy codes may occupy generated values; skip them under the sequence lock.
        do {
          const sequence = await tx.documentSequence.upsert({
            where: {
              key: `CUSTOMER_${prefix}`,
            },

            create: {
              key: `CUSTOMER_${prefix}`,
              value: 1,
            },

            update: {
              value: {
                increment: 1,
              },
            },
          });

          code = `${prefix}${String(sequence.value).padStart(6, "0")}`;
        } while (
          await tx.customer.findUnique({
            where: {
              code,
            },

            select: {
              id: true,
            },
          })
        );
      }

      return tx.customer.create({
        data: {
          ...data,
          type: data.partyStatus === "VENDOR" ? "OTHERS" : data.type,
          code,
          createdById,
          email: data.email ?? null,
          salutation: data.type === "CORPORATE" ? "M/S." : data.salutation,
          dateOfBirth: data.dateOfBirth
            ? new Date(data.dateOfBirth)
            : undefined,
          anniversaryOn: anniversaryOn(data.anniversaryDate),
        },
      });
    });

    return {
      ...customer,
      duplicates,
    };
  }

  async findDuplicates(
    data: {
      phoneNumber?: string;
      firstName?: string;
      lastName?: string;
      companyName?: string | null;
    },
    branchId?: string,
  ) {
    const OR: Prisma.CustomerWhereInput[] = [];

    if (data.phoneNumber)
      OR.push({
        phoneNumber: data.phoneNumber,
      });

    if (data.companyName)
      OR.push({
        companyName: {
          equals: data.companyName,
          mode: "insensitive",
        },
      });

    if (data.firstName && data.lastName)
      OR.push({
        firstName: {
          equals: data.firstName,
          mode: "insensitive",
        },

        lastName: {
          equals: data.lastName,
          mode: "insensitive",
        },
      });

    return OR.length
      ? prisma.customer.findMany({
          where: {
            mergedIntoId: null,
            branchId,
            OR,
          },

          select: {
            id: true,
            code: true,
            firstName: true,
            lastName: true,
            companyName: true,
            phoneNumber: true,
          },

          take: 10,
        })
      : [];
  }

  private async assertOrganization(
    organizationId?: string | null,
    customerId?: string,
  ) {
    if (!organizationId) return;
    if (organizationId === customerId)
      throw new BadRequestError("A customer cannot be its own organization");
    if (
      !(await prisma.customer.findFirst({
        where: { id: organizationId, mergedIntoId: null },
        select: { id: true },
      }))
    )
      throw new NotFoundError("Organization customer not found");
  }

  async updateCustomer(
    id: string,
    input: z.infer<ReturnType<typeof customerBody.partial>>,
    actor?: { id: string; branchId?: string | null },
  ) {
    return withPartyTransaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Customer" WHERE id = ${id} FOR UPDATE`;
      const existing = await tx.customer.findUnique({ where: { id } });

      if (!existing || existing.mergedIntoId)
        throw new NotFoundError("Customer not found");
      if (
        actor?.branchId !== undefined &&
        (!actor.branchId ||
          existing.branchId !== actor.branchId ||
          (input.branchId && input.branchId !== actor.branchId))
      )
        throw new ForbiddenError(
          "You can only update customers in your own branch",
        );

      const data = customerBody.superRefine(validateCustomerIdentity).parse({
        ...Object.fromEntries(
          Object.keys(customerBody.shape).map((key) => [
            key,
            existing[key as keyof typeof existing] ?? undefined,
          ]),
        ),

        ...input,
        dateOfBirth: input.dateOfBirth ?? existing.dateOfBirth?.toISOString(),
      });

      if (data.organizationId !== existing.organizationId)
        await this.assertOrganization(data.organizationId, id);

      if (existing.creditType !== "NONE" && input.type && input.type !== "CORPORATE") throw new BadRequestError("Only corporate customers can hold signed credit terms.");
      if ("creditType" in existing && existing.creditType !== "NONE" && (
        (input.creditLimit !== undefined && input.creditLimit !== existing.creditLimit) ||
        (input.creditDays !== undefined && input.creditDays !== existing.creditDays)
      )) {
        throw new BadRequestError("Use Credit Control to change approved customer credit terms.");
      }

      if (actor && (input.creditLimit !== undefined || input.creditDays !== undefined)) {
        await tx.$queryRaw`SELECT set_config('danamotors.customer_actor', ${actor.id}, true)`;
      }

      const customer = await tx.customer.update({
        where: {
          id,
        },

        data: {
          ...data,
          type: data.partyStatus === "VENDOR" ? "OTHERS" : data.type,
          salutation: data.type === "CORPORATE" ? "M/S." : data.salutation,
          dateOfBirth: data.dateOfBirth
            ? new Date(data.dateOfBirth)
            : undefined,
          anniversaryOn: anniversaryOn(data.anniversaryDate),
        },
      });
      if (
        actor &&
        (existing.type !== customer.type ||
          existing.partyStatus !== customer.partyStatus)
      ) {
        await tx.auditLog.create({
          data: {
            userId: actor.id,
            action: "CUSTOMER_CATEGORY_CHANGED",
            details: JSON.stringify({
              customerId: id,
              before: {
                category: existing.type,
                partyStatus: existing.partyStatus,
              },
              after: {
                category: customer.type,
                partyStatus: customer.partyStatus,
              },
            }),
          },
        });
      }
      return customer;
    });
  }

  /**
   * Merges the duplicate (source) into the survivor (target). `keep` chooses, per group of fields (name,
   * phone, email, address), whether the survivor keeps its own details or takes the duplicate's
   * (customer-merge-extras.ts). The audit event records what moved and both records as they were.
   */
  async merge(
    sourceId: string,
    targetId: string,
    actorId: string,
    keep: MergeKeep = {},
  ) {
    if (sourceId === targetId)
      throw new ConflictError("Select two different customers");

    return withPartyTransaction(async (tx) => {
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "Customer" WHERE id IN (${sourceId}, ${targetId}) ORDER BY id FOR UPDATE`,
      );

      const records = await tx.customer.findMany({
        where: {
          id: {
            in: [sourceId, targetId],
          },

          mergedIntoId: null,
        },
      });

      if (records.length !== 2)
        throw new NotFoundError("Active customers not found");

      const source = records.find((c) => c.id === sourceId)!;
      const target = records.find((c) => c.id === targetId)!;
      const activeCredit = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT customer.id FROM "Customer" customer
        WHERE customer.id IN (${sourceId}, ${targetId}) AND (
          customer."creditType" <> 'NONE' OR EXISTS (
            SELECT 1 FROM "CreditControlRequest" request
            WHERE request."customerId" = customer.id AND request.status NOT IN ('CLOSED', 'DECLINED')
          )
        )
      `;
      if (activeCredit.length) {
        throw new ConflictError("Resolve active Credit Control requests and terms before merging these customers.");
      }

      if (
        (source.tallyLedgerId &&
          target.tallyLedgerId &&
          source.tallyLedgerId !== target.tallyLedgerId) ||
        (source.tallyPartyCode &&
          target.tallyPartyCode &&
          source.tallyPartyCode !== target.tallyPartyCode)
      )
        throw new ConflictError(
          "Resolve different Tally accounts before merging",
        );

      // Disable the old portal identity and revoke sessions instead of transferring credentials.
      const account = await tx.customerAccount.findUnique({
        where: {
          customerId: sourceId,
        },
      });

      if (account) {
        await tx.customerRefreshToken.deleteMany({
          where: {
            customerAccountId: account.id,
          },
        });

        await tx.customerAccount.update({
          where: {
            id: account.id,
          },

          data: {
            isActive: false,
          },
        });
      }

      await tx.customer.updateMany({
        where: {
          organizationId: sourceId,
          id: {
            not: targetId,
          },
        },

        data: {
          organizationId: targetId,
        },
      });

      // The surviving customer cannot belong to itself.
      await tx.customer.updateMany({
        where: {
          id: targetId,
          organizationId: sourceId,
        },

        data: {
          organizationId: null,
        },
      });

      // Every relation to Customer moves to the survivor. customer-merge.test.ts checks this list against
      // the schema, so a new relation fails the test until it is added here (or listed as deliberately kept).
      const where = { customerId: sourceId };
      const data = { customerId: targetId };
      // The PSF delegate is available when this code is built with the PSF schema.
      const { psfFollowUp } = tx as typeof tx & {
        psfFollowUp?: {
          updateMany(args: {
            where: typeof where;
            data: typeof data;
          }): Promise<{ count: number }>;
        };
      };

      const moved = {
        vehicles: (await tx.vehicle.updateMany({ where, data })).count,
        vehicleOwnerships: (
          await tx.vehicleOwnership.updateMany({ where, data })
        ).count,
        appointments: (await tx.serviceAppointment.updateMany({ where, data }))
          .count,
        cscCases: (await tx.cscCase.updateMany({ where, data })).count,
        psfFollowUps:
          (await psfFollowUp?.updateMany({ where, data }))?.count ?? 0,
        jobCards: (await tx.jobCard.updateMany({ where, data })).count,
        estimates: (await tx.estimate.updateMany({ where, data })).count,
        customerApprovals: (
          await tx.customerApproval.updateMany({ where, data })
        ).count,
        warrantyCases: (await tx.warrantyCase.updateMany({ where, data }))
          .count,
        invoices: (await tx.invoice.updateMany({ where, data })).count,
        receipts: (await tx.receipt.updateMany({ where, data })).count,
        customerOrders: (await tx.customerOrder.updateMany({ where, data }))
          .count,
        counterSaleReturns: (
          await tx.counterSaleReturn.updateMany({ where, data })
        ).count,
        dispatchChallans: (
          await tx.dispatchChallan.updateMany({ where, data })
        ).count,
        vendorReceipts: (
          await tx.materialReceiptNote.updateMany({
            where: { vendorId: sourceId },
            data: { vendorId: targetId },
          })
        ).count,
        vendorReturns: (
          await tx.vendorReturn.updateMany({
            where: { vendorId: sourceId },
            data: { vendorId: targetId },
          })
        ).count,
        partyNotes: (await tx.partyNote.updateMany({ where, data })).count,
        partyAdjustments: (
          await tx.partyAdjustmentBatch.updateMany({ where, data })
        ).count,
        creditTransactions: (
          await tx.customerCreditTransaction.updateMany({ where, data })
        ).count,
        creditApplications: (
          await tx.customerCreditApplication.updateMany({ where, data })
        ).count,
        outstandingLetters: (
          await tx.outstandingLetter.updateMany({ where, data })
        ).count,
        documents: (await tx.customerDocument.updateMany({ where, data }))
          .count,
        serviceHistory: (await tx.serviceHistory.updateMany({ where, data }))
          .count,
        pdiSettings: (
          await tx.pdiSettings.updateMany({
            where: { defaultCustomerId: sourceId },
            data: { defaultCustomerId: targetId },
          })
        ).count,
        // Customers merged into the duplicate earlier now point at the survivor, so no chain is left behind.
        earlierMerges: (
          await tx.customer.updateMany({
            where: { mergedIntoId: sourceId },
            data: { mergedIntoId: targetId },
          })
        ).count,
      };

      await tx.customer.update({
        where: {
          id: sourceId,
        },

        data: {
          mergedIntoId: targetId,
        },
      });

      // Corporate group: the survivor keeps its own group, or joins the duplicate's when it has none, so the
      // group does not lose a member. A survivor that belonged to the duplicate has just left it (above).
      const survivorGroup =
        target.organizationId === sourceId ? null : target.organizationId;
      const duplicateGroup =
        source.organizationId === targetId ? null : source.organizationId;
      const organizationId = survivorGroup ?? duplicateGroup;

      await tx.auditLog.create({
        data: {
          userId: actorId,
          action: "CUSTOMER_MERGE",

          details: JSON.stringify({
            sourceId,
            targetId,
            moved,
            kept: keep,
            before: {
              source: mergeSnapshot(source),
              target: mergeSnapshot(target),
            },
            ...(!survivorGroup && duplicateGroup
              ? { joinedOrganizationId: duplicateGroup }
              : {}),
            ...(survivorGroup &&
            duplicateGroup &&
            duplicateGroup !== survivorGroup
              ? { droppedOrganizationId: duplicateGroup }
              : {}),
          }),
        },
      });

      // The email is unique: the duplicate gives it up before the survivor takes it.
      if (keep.email === "SOURCE" && source.email)
        await tx.customer.update({
          where: { id: sourceId },
          data: { email: null },
        });

      return tx.customer.update({
        where: {
          id: targetId,
        },

        data: {
          ...(keptFields(source, keep) as Prisma.CustomerUncheckedUpdateInput),
          tallyLedgerId: target.tallyLedgerId ?? source.tallyLedgerId,
          tallyPartyCode: target.tallyPartyCode ?? source.tallyPartyCode,
          organizationId,
        },
      });
    });
  }

  async addCustomerDocument(
    customerId: string,
    data: {
      type: string;
      url: string;
      metadata?: Prisma.InputJsonValue | Prisma.NullableJsonNullValueInput;
    },
  ) {
    const customer = await this.customerRepository.findCustomerById(customerId);

    if (!customer) {
      throw new NotFoundError("Customer not found");
    }

    return this.customerRepository.addDocument({
      customerId,
      type: data.type,
      url: data.url,
      metadata: data.metadata,
    });
  }

  async getCustomerDocuments(customerId: string) {
    const customer = await this.customerRepository.findCustomerById(customerId);

    if (!customer) {
      throw new NotFoundError("Customer not found");
    }

    return this.customerRepository.listDocuments(customerId);
  }

  async addServiceHistory(
    customerId: string,
    data: {
      serviceDate: string;
      description: string;
      vehicleInfo?: string;
      status: string;
      amount?: number;
    },
  ) {
    const customer = await this.customerRepository.findCustomerById(customerId);

    if (!customer) {
      throw new NotFoundError("Customer not found");
    }

    return this.customerRepository.addServiceHistory({
      customerId,
      serviceDate: new Date(data.serviceDate),
      description: data.description,
      vehicleInfo: data.vehicleInfo,
      status: data.status,
      amount: data.amount,
    });
  }

  async getServiceHistory(customerId: string) {
    const customer = await this.customerRepository.findCustomerById(customerId);

    if (!customer) {
      throw new NotFoundError("Customer not found");
    }

    return this.customerRepository.listServiceHistory(customerId);
  }
}

export function customerCodePrefix(name: string) {
  return name.trim().charAt(0).toUpperCase() || "C";
}

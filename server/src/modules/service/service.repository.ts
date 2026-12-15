import type { JobStage } from "@prisma/client";
import { ConflictError } from "../../shared/errors/appError";
import { BookingCreate, createBooking } from "./booking.persistence";
import prisma from "../../prisma/client";
import { jobStatusFilter } from "./job-card-workflow.service";
import {
  Prisma,
  ServiceAppointment,
  Estimate,
  CustomerApproval,
} from "@prisma/client";

export class ServiceRepository {
  async createAppointment(data: BookingCreate) {
    return createBooking(data);
  }

  async listAppointments(params: {
    skip: number;
    take: number;
    search?: string;
    branchId?: string;
    status?: string;
    createdById?: string;
    customerId?: string;
    dateFrom?: string;
    dateTo?: string;
    source?: string;
  }) {
    const where: Record<string, unknown> = {};

    if (params.branchId) {
      where.branchId = params.branchId;
    }

    if (params.status) {
      if (
        ["BOOKED", "CONVERTED", "CANCELLED", "NO_SHOW"].includes(params.status)
      )
        where.bookingStatus = params.status;
      else where.status = params.status;
    }

    if (params.source) {
      where.source = params.source;
    }

    if (params.createdById) {
      where.createdById = params.createdById;
    }

    if (params.customerId) {
      where.customerId = params.customerId;
    }

    const scheduledAtFilter: Record<string, Date> = {};
    if (params.dateFrom) {
      scheduledAtFilter.gte = new Date(`${params.dateFrom}T00:00:00+01:00`);
    }
    if (params.dateTo) {
      scheduledAtFilter.lte = new Date(`${params.dateTo}T23:59:59.999+01:00`);
    }
    if (Object.keys(scheduledAtFilter).length > 0) {
      where.scheduledAt = scheduledAtFilter;
    }

    if (params.search) {
      where.OR = [
        { bookingNumber: { contains: params.search, mode: "insensitive" } },
        { notes: { contains: params.search, mode: "insensitive" } },
        {
          vehicle: {
            registrationNumber: {
              contains: params.search,
              mode: "insensitive",
            },
          },
        },
        { vehicle: { vin: { contains: params.search, mode: "insensitive" } } },
        {
          customer: {
            companyName: { contains: params.search, mode: "insensitive" },
          },
        },
        {
          customer: {
            firstName: { contains: params.search, mode: "insensitive" },
          },
        },
        {
          customer: {
            lastName: { contains: params.search, mode: "insensitive" },
          },
        },
        {
          customer: { email: { contains: params.search, mode: "insensitive" } },
        },
      ];
    }

    const [appointments, total] = await Promise.all([
      prisma.serviceAppointment.findMany({
        where,
        skip: params.skip,
        take: params.take,
        include: {
          customer: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              email: true,
              phoneNumber: true,
            },
          },
          vehicle: true,
          branch: { select: { id: true, name: true } },
          service: {
            select: {
              id: true,
              name: true,
              category: true,
              description: true,
              durationMins: true,
              price: true,
            },
          },
          createdBy: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              email: true,
            },
          },
          jobCards: true,
          requests: { orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
          serviceType: true,
          followUpJob: { select: { id: true, jobNumber: true } },
          enquiry: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              email: true,
              status: true,
            },
          },
        },
        orderBy: { scheduledAt: "desc" },
      }),
      prisma.serviceAppointment.count({ where }),
    ]);

    return { appointments, total };
  }

  async findAppointmentById(id: string) {
    return prisma.serviceAppointment.findUnique({
      where: { id },
      include: {
        customer: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            phoneNumber: true,
          },
        },
        vehicle: true,
        branch: true,
        service: {
          select: {
            id: true,
            name: true,
            category: true,
            description: true,
            durationMins: true,
            price: true,
          },
        },
        createdBy: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
          },
        },
        jobCards: true,
        requests: { orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
        serviceType: true,
        followUpJob: { select: { id: true, jobNumber: true } },
      },
    });
  }

  async updateAppointment(
    id: string,
    data: Partial<ServiceAppointment>,
  ): Promise<ServiceAppointment> {
    return prisma.serviceAppointment.update({
      where: { id },
      data,
    });
  }

  async deleteAppointment(id: string): Promise<void> {
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "ServiceAppointment" WHERE id = ${id} FOR UPDATE`;
      const booking = await tx.serviceAppointment.findUniqueOrThrow({
        where: { id },
        include: { jobCards: { select: { id: true } } },
      });
      if (
        booking.bookingNumber ||
        booking.jobCards.length ||
        booking.bookingStatus !== "BOOKED"
      )
        throw new ConflictError(
          "Cancel this booking with a reason instead of deleting it",
        );
      await tx.serviceAppointment.delete({ where: { id } });
    });
  }

  async listJobCards(params?: {
    skip?: number;
    take?: number;
    branchId?: string;
    customerId?: string;
    search?: string;
    status?: string;
    unassignedTechnician?: boolean;
    jobType?: "SERVICE" | "PDI" | "ALL";
    dateFrom?: string;
    dateTo?: string;
    advisorId?: string;
    technicianId?: string;
    stages?: JobStage[];
  }) {
    const where: Record<string, unknown> = {};
    if (params?.jobType !== "ALL") where.jobType = params?.jobType ?? "SERVICE";

    if (params?.branchId) {
      where.branchId = params.branchId;
    }

    if (params?.customerId) {
      where.customerId = params.customerId;
    }

    if (params?.status) {
      where.status = jobStatusFilter(params.status);
    }

    if (params?.unassignedTechnician) where.technicianId = null;
    if (params?.technicianId) where.technicianId = params.technicianId;
    if (params?.advisorId) where.serviceAdvisorId = params.advisorId;
    if (params?.stages?.length) where.stage = { in: params.stages };

    if (params?.search) {
      where.OR = [
        { jobNumber: { contains: params.search, mode: "insensitive" } },
        {
          customer: {
            phoneNumber: { contains: params.search, mode: "insensitive" },
          },
        },
        {
          customer: {
            companyName: { contains: params.search, mode: "insensitive" },
          },
        },
        { description: { contains: params.search, mode: "insensitive" } },
        {
          customer: {
            firstName: { contains: params.search, mode: "insensitive" },
          },
        },
        {
          customer: {
            lastName: { contains: params.search, mode: "insensitive" },
          },
        },
        { vehicle: { make: { contains: params.search, mode: "insensitive" } } },
        {
          vehicle: { model: { contains: params.search, mode: "insensitive" } },
        },
        { vehicle: { vin: { contains: params.search, mode: "insensitive" } } },
        {
          vehicle: {
            registrationNumber: {
              contains: params.search,
              mode: "insensitive",
            },
          },
        },
      ];
    }

    const createdAtFilter: Record<string, Date> = {};
    if (params?.dateFrom) createdAtFilter.gte = new Date(params.dateFrom);
    if (params?.dateTo)
      createdAtFilter.lte = new Date(
        params.dateTo.length === 10
          ? `${params.dateTo}T23:59:59.999Z`
          : params.dateTo,
      );
    if (Object.keys(createdAtFilter).length > 0)
      where.createdAt = createdAtFilter;

    return prisma.jobCard.findMany({
      where,
      skip: params?.skip ?? 0,
      take: params?.take ?? 50,
      include: {
        repeatRecord: { select: { id: true, status: true, source: true } },
        serviceAdvisor: {
          select: { id: true, firstName: true, lastName: true },
        },
        deliveryAdvisor: {
          select: { id: true, firstName: true, lastName: true },
        },
        service: true,
        serviceType: true,
        bay: true,
        team: true,
        branch: { select: { id: true, name: true } },
        customer: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            companyName: true,
            code: true,
            phoneNumber: true,
          },
        },
        vehicle: true,
        createdBy: {
          select: { id: true, firstName: true, lastName: true },
        },
        technician: {
          select: { id: true, firstName: true, lastName: true },
        },
        stageOwner: {
          select: { id: true, firstName: true, lastName: true },
        },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
  }

  async findJobCardById(id: string) {
    return prisma.jobCard.findUnique({
      where: { id },
      include: {
        advanceReceipts: {
          orderBy: [{ issuedAt: "asc" }, { id: "asc" }],
          select: {
            id: true,
            receiptNumber: true,
            amount: true,
            advanceAmount: true,
            status: true,
            mode: true,
            issuedAt: true,
          },
        },
        labourLines: {
          include: {
            labourItem: { select: { id: true, code: true, description: true } },
            technician: { select: { firstName: true, lastName: true } },
            mechanic: { select: { name: true } },
          },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        },
        previousJob: {
          select: {
            id: true,
            jobNumber: true,
            technician: { select: { firstName: true, lastName: true } },
          },
        },
        repeatRecord: { select: { id: true, status: true, source: true } },
        serviceAdvisor: {
          select: { id: true, firstName: true, lastName: true },
        },
        deliveryAdvisor: {
          select: { id: true, firstName: true, lastName: true },
        },
        service: true,
        serviceType: true,
        bay: true,
        team: true,
        complaints: { include: { complaintCode: true }, orderBy: { id: "asc" } },
        // Check-in summary for the finished step and later steps. Photos and their bytes stay out.
        checkIn: {
          select: {
            fuelLevel: true,
            checklist: true,
            checklistNote: true,
            serviceBookSeen: true,
            serviceBookStamps: true,
            noValuables: true,
            belongingsNote: true,
            instructionsToTechnician: true,
            completedAt: true,
          },
        },
        damageMarks: { select: { id: true, type: true, x: true, y: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
        // Diagnosis summary for the finished step (phase 3): findings text and flags, and the workshop manager's confirmation.
        findings: {
          select: { id: true, complaintId: true, causeAndDefect: true, possibleWarranty: true },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        },
        partsCheck: {
          select: {
            sentAt: true,
            sentBy: { select: { firstName: true, lastName: true } },
            answeredAt: true,
            answeredBy: { select: { firstName: true, lastName: true } },
            storeNote: true,
          },
        },
        diagnosis: {
          select: {
            confirmedAt: true,
            route: true,
            confirmedBy: { select: { firstName: true, lastName: true } },
          },
        },
        statusHistory: {
          include: {
            actor: { select: { id: true, firstName: true, lastName: true } },
          },
          orderBy: { createdAt: "asc" },
        },
        appointment: true,
        branch: true,
        customer: {
          select: {
            id: true,
            type: true,
            partyStatus: true,
            firstName: true,
            lastName: true,
            email: true,
            companyName: true,
            code: true,
            phoneNumber: true,
            tin: true,
            nin: true,
          },
        },
        vehicle: true,
        createdBy: {
          select: { id: true, firstName: true, lastName: true },
        },
        technician: {
          select: { id: true, firstName: true, lastName: true },
        },
        qualityInspector: {
          select: { id: true, firstName: true, lastName: true },
        },
        inspections: true,
        estimates: {
          orderBy: [{ version: "desc" }, { createdAt: "desc" }, { id: "desc" }],
          include: {
            approvals: {
              orderBy: { createdAt: "desc" },
              include: { signature: true },
            },
            lines: true,
          },
        },
        partIssuances: {
          include: {
            requisitionLine: {
              select: {
                requisitionId: true,
                requisition: { select: { status: true } },
              },
            },
            sparePart: {
              select: {
                id: true,
                partNumber: true,
                partFlag: true,
                name: true,
                unitPrice: true,
                retailRate: true,
              },
            },
            issuedBy: {
              select: { id: true, firstName: true, lastName: true },
            },
            returns: true,
          },
        },
        invoices: {
          include: {
            payments: true,
            receipts: true,
          },
        },
        consolidatedInvoices: { include: { payments: true, receipts: true } },
        warrantyAcknowledgedBy: {
          select: { id: true, firstName: true, lastName: true },
        },
        warrantyCase: {
          select: { id: true, caseNumber: true, status: true },
        },
        campaigns: {
          select: {
            campaignId: true,
            campaignCode: true,
            campaignTitle: true,
            campaignType: true,
            attended: true,
            attendedAt: true,
            notAttendedReason: true,
            attendedBy: {
              select: { id: true, firstName: true, lastName: true },
            },
            campaign: {
              select: { status: true, jobCardText: true, printOnJobCard: true },
            },
          },
          orderBy: { createdAt: "asc" },
        },
      },
    });
  }


  async addEstimate(data: {
    jobCardId: string;
    description: string;
    amount: number;
    currency?: string;
    status?: string;
  }): Promise<Estimate> {
    return prisma.estimate.create({ data });
  }

  async addApproval(data: {
    estimateId: string;
    customerId: string;
    approved?: boolean;
    decisionDate?: Date;
    comments?: string;
    status?: string;
  }): Promise<CustomerApproval> {
    return prisma.customerApproval.create({ data });
  }

  async getApprovals(estimateId: string): Promise<CustomerApproval[]> {
    return prisma.customerApproval.findMany({
      where: { estimateId },
    });
  }

  async listInspections(params: InspectionListFilter & { skip?: number; take?: number }) {
    const where = inspectionListWhere(params);
    return prisma.inspection.findMany({
      where,
      skip: params.skip,
      take: params.take,
      include: {
        inspector: { select: { id: true, firstName: true, lastName: true } },
        jobCard: {
          select: {
            id: true,
            jobNumber: true,
            status: true,
            branchId: true,
            branch: { select: { id: true, name: true } },
            customer: {
              select: { id: true, firstName: true, lastName: true },
            },
            vehicle: {
              select: {
                id: true,
                make: true,
                model: true,
                registrationNumber: true,
                vin: true,
              },
            },
          },
        },
      },
      orderBy: { createdAt: "desc" },
    });
  }

  async listEstimates(params: {
    skip?: number;
    take?: number;
    branchId?: string;
    status?: string;
    search?: string;
  }) {
    const where: Record<string, unknown> = { jobCardId: { not: null } };

    if (params.branchId) {
      where.jobCard = { branchId: params.branchId };
    }

    if (params.status) {
      if (
        ["BOOKED", "CONVERTED", "CANCELLED", "NO_SHOW"].includes(params.status)
      )
        where.bookingStatus = params.status;
      else where.status = params.status;
    }

    if (params.search) {
      where.OR = [
        { description: { contains: params.search, mode: "insensitive" } },
        {
          jobCard: {
            jobNumber: { contains: params.search, mode: "insensitive" },
          },
        },
        {
          jobCard: {
            customer: {
              firstName: { contains: params.search, mode: "insensitive" },
            },
          },
        },
        {
          jobCard: {
            customer: {
              lastName: { contains: params.search, mode: "insensitive" },
            },
          },
        },
      ];
    }

    return prisma.estimate.findMany({
      where,
      skip: params.skip,
      take: params.take,
      include: {
        lines: true,
        jobCard: {
          select: {
            id: true,
            jobNumber: true,
            branchId: true,
            branch: { select: { id: true, name: true } },
            customer: {
              select: { id: true, firstName: true, lastName: true },
            },
            vehicle: {
              select: {
                id: true,
                make: true,
                model: true,
                registrationNumber: true,
                vin: true,
              },
            },
          },
        },
        approvals: true,
      },
      orderBy: { createdAt: "desc" },
    });
  }
}

export interface InspectionListFilter {
  branchId?: string;
  /** PASSED or FAILED. */
  result?: string;
  search?: string;
}

/** Quality checks list: branch, result, and a search on notes, job number or customer name. */
export function inspectionListWhere(params: InspectionListFilter): Prisma.InspectionWhereInput {
  const where: Prisma.InspectionWhereInput = {};
  if (params.branchId) where.jobCard = { branchId: params.branchId };
  if (params.result === "PASSED" || params.result === "FAILED") where.result = params.result;
  if (params.search) {
    const search = { contains: params.search, mode: "insensitive" as const };
    where.OR = [
      { notes: search },
      { jobCard: { jobNumber: search } },
      { jobCard: { customer: { firstName: search } } },
      { jobCard: { customer: { lastName: search } } },
    ];
  }
  return where;
}

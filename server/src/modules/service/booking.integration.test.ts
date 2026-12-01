// Point Prisma at the disposable database before any module creates the client. Without this,
// the validation import below created it from server/.env and the fixtures went to the shared database.
const testUrl = process.env.TEST_DATABASE_URL;
if (testUrl && ["localhost", "127.0.0.1"].includes(new URL(testUrl).hostname)) process.env.DATABASE_URL = testUrl;
import { PrismaClient } from "@prisma/client";
import { createAppointmentSchema, updateAppointmentSchema } from './service.validation';
import type { ServiceService } from "./service.service";
import type { BookingCreate } from "./booking.persistence";
import type { JobCardWorkflowService } from "./job-card-workflow.service";

jest.mock("../notification/notification.service", () => ({
  NotificationService: jest
    .fn()
    .mockImplementation(() => ({
      notifyRole: jest.fn().mockResolvedValue(undefined),
      notifyUsers: jest.fn().mockResolvedValue(undefined),
      createNotification: jest.fn().mockResolvedValue(undefined),
    })),
  NOTIFICATION_TYPES: {},
}));
jest.setTimeout(60000);
const database = process.env.TEST_DATABASE_URL;
const suite = database ? describe : describe.skip;
suite("booking transactions on disposable localhost", () => {
  let db: PrismaClient;
  let service: ServiceService;
  let createBooking: typeof import("./booking.persistence").createBooking;
  let workflow: JobCardWorkflowService;
  let branchId: string,
    otherBranchId: string,
    customerId: string,
    advisorId: string,
    teamId: string,
    bayId: string,
    typeId: string,
    modelId: string;
  const run = Date.now().toString();
  let sequence = 0;
  beforeAll(async () => {
    if (
      !database ||
      !["localhost", "127.0.0.1"].includes(new URL(database).hostname)
    )
      throw new Error("Booking tests require disposable localhost");
    process.env.DATABASE_URL = database;
    db = require("../../prisma/client").default;
    service = new (require("./service.service").ServiceService)();
    workflow =
      new (require("./job-card-workflow.service").JobCardWorkflowService)();
    createBooking = require("./booking.persistence").createBooking;
    branchId = (
      await db.branch.create({ data: { name: `Booking fixture ${run}` } })
    ).id;
    otherBranchId = (
      await db.branch.create({ data: { name: `Booking other ${run}` } })
    ).id;
    const role = await db.role.upsert({
      where: { name: "ServiceAdviser" },
      update: {},
      create: { name: "ServiceAdviser" },
    });
    advisorId = (
      await db.user.create({
        data: {
          firstName: "Synthetic",
          lastName: "Advisor",
          email: `booking-${run}@example.test`,
          passwordHash: "test-fixture-not-a-login-hash",
          roleId: role.id,
          branchId,
        },
      })
    ).id;
    customerId = (
      await db.customer.create({
        data: {
          firstName: "Synthetic", lastName: "Booking", branchId,
          tin: "TEST-BOOKING", email: `customer-${run}@example.test`,
          phoneNumber: "08012345678", address: "Synthetic address", postalCode: "100001",
        },
      })
    ).id;
    modelId = (
      await db.workshopMaster.create({
        data: {
          kind: "MODEL",
          code: `BM-${run}`,
          description: "Booking model",
        },
      })
    ).id;
    teamId = (
      await db.workshopMaster.create({
        data: { kind: "TEAM", code: `BT-${run}`, description: "Booking team" },
      })
    ).id;
    bayId = (
      await db.workshopMaster.create({
        data: { kind: "BAY", code: `BB-${run}`, description: "Booking bay" },
      })
    ).id;
    typeId = (
      await db.workshopMaster.create({
        data: {
          kind: "SERVICE_TYPE",
          code: `BS-${run}`,
          description: "Booking service",
        },
      })
    ).id;
    await db.serviceTypeModelSetting.create({
      data: { serviceTypeId: typeId, modelId, serviceCharge: 0 },
    });
  });
  afterAll(async () => {
    await db?.$disconnect();
  });
  async function input(
    extra: Partial<BookingCreate> = {},
  ): Promise<BookingCreate> {
    const vehicleId = (
      await db.vehicle.create({
        data: {
          vin: `BOOKING-${run}-${++sequence}`,
          customerId,
          catalogueId: modelId,
          // Every vehicle names its model (vehicle master check constraint).
          customModel: "Booking fixture model",
        },
      })
    ).id;
    return {
      requests: [{ description: "Synthetic request" }],
      customerId,
      vehicleId,
      branchId,
      serviceTypeId: typeId,
      mileage: 100,
      scheduledAt: new Date(Date.now() + 86400000),
      createdById: advisorId,
      ...extra,
    };
  }
  const jobInput = async (bookingId: string) => {
    const { loadOpeningConsent } = await import("./job-opening-consent.js");
    const booking = await db.serviceAppointment.findUniqueOrThrow({
      where: { id: bookingId },
    });
    const consent = await loadOpeningConsent(db, booking);
    return {
      bayId,
      serviceAdvisorId: advisorId,
      teamId,
      promisedAt: new Date(Date.now() + 172800000).toISOString(),
      description: "Synthetic job",
      complaints: [{ description: "Caller complaint" }],
      openingConsent: { accepted: true as const, termsHash: consent.termsHash },
    };
  };

  it("numbers all creation paths by branch, uses automatic creation time and keeps linked vehicle data", async () => {
    const data = await input();
    const before = Date.now();
    const booking = await service.createAppointment({
      ...data,
      branchName: `Booking fixture ${run}`,
      scheduledAt: data.scheduledAt.toISOString(),
      requests: [{ description: "Noise", spare: 0.1, oil: 0.2, labour: 12.35 }],
      acFitted: true,
    });
    expect(booking.bookingNumber).toBe(
      `${branchId}/${new Date().getFullYear()}000001`,
    );
    expect(booking.createdAt.getTime()).toBeGreaterThanOrEqual(before);
    expect(booking.scheduledAt).toEqual(data.scheduledAt);
    const detail = await service.getAppointment(booking.id);
    expect(detail.vehicle.vin).toContain("BOOKING-");
    expect(detail.totals.estimatedTotal).toBe(12.65);
    const other = await createBooking(await input({ branchId: otherBranchId }));
    expect(other.bookingNumber).toBe(
      `${otherBranchId}/${new Date().getFullYear()}000001`,
    );
    expect(
      (
        await service.listAppointments({
          page: 1,
          limit: 10,
          search: booking.bookingNumber!,
        })
      ).appointments[0].totals.estimatedTotal,
    ).toBe(12.65);
  });
  it("serializes duplicate creations and rolls back numbering on invalid requests", async () => {
    const data = await input();
    const results = await Promise.allSettled([
      createBooking(data),
      createBooking(data),
    ]);
    expect(results.filter((row) => row.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((row) => row.status === "rejected")).toHaveLength(1);
    const key = `BOOKING_${branchId}_${new Date().getFullYear()}`;
    const before = await db.documentSequence.findUniqueOrThrow({
      where: { key },
    });
    await expect(
      createBooking(
        await input({
          requests: [
            { complaintCodeId: "00000000-0000-4000-8000-000000000001" },
          ],
        }),
      ),
    ).rejects.toThrow();
    expect(
      (await db.documentSequence.findUniqueOrThrow({ where: { key } })).value,
    ).toBe(before.value);
  });
  it("rolls back booking, requests and numbering if the audit write fails", async () => {
    const data = await input();
    const key = `BOOKING_${branchId}_${new Date().getFullYear()}`;
    const before = await db.documentSequence.findUnique({ where: { key } });
    const originalTransaction = db.$transaction.bind(db);
    const transaction = jest
      .spyOn(db, "$transaction")
      .mockImplementation(async (callback, options) => {
        if (typeof callback !== "function")
          throw new Error("Expected interactive transaction");
        return originalTransaction(async (tx) => {
          const audit = jest
            .spyOn(tx.auditLog, "create")
            .mockRejectedValue(new Error("Synthetic audit failure"));
          try {
            return await callback(tx);
          } finally {
            audit.mockRestore();
          }
        }, options);
      });
    try {
      await expect(createBooking(data)).rejects.toThrow(
        "Synthetic audit failure",
      );
    } finally {
      transaction.mockRestore();
    }
    expect(
      await db.serviceAppointment.count({
        where: { vehicleId: data.vehicleId },
      }),
    ).toBe(0);
    expect(
      await db.appointmentRequest.count({
        where: { appointment: { vehicleId: data.vehicleId } },
      }),
    ).toBe(0);
    expect(await db.documentSequence.findUnique({ where: { key } })).toEqual(
      before,
    );
  });
  it("rolls back completion with the booking and excludes identifiers from the change log", async () => {
    const legacyCustomer = await db.customer.create({
      data: { firstName: "Synthetic", lastName: "Legacy", branchId },
    });
    expect(legacyCustomer.tin).toBeNull();
    expect(legacyCustomer.nin).toBeNull();
    const vehicle = await db.vehicle.create({
      data: { vin: `LEGACY-${run}`, customerId: legacyCustomer.id, catalogueId: modelId, customModel: "Synthetic booking model" },
    });
    const data: BookingCreate = {
      customerId: legacyCustomer.id, vehicleId: vehicle.id, branchId, createdById: advisorId,
      scheduledAt: new Date(Date.now() + 86400000), requests: [{ description: "Synthetic request" }],
      customerDetails: {
        tin: "TEST-LEGACY", nin: "00000000001", email: `legacy-${run}@example.test`,
        address: "Ogunlana Avenue, Surulere, Lagos (\u00c0d\u00e9g\u00f2k\u00e8 junction)",
        postalCode: "100001", phoneNumber: "+234 801 234 5678",
      },
    };
    await expect(db.$transaction(async (tx) => {
      await createBooking(data, tx);
      throw new Error("Abort after booking");
    })).rejects.toThrow("Abort after booking");
    expect(await db.customer.findUnique({ where: { id: data.customerId } })).toMatchObject({
      tin: null, nin: null, email: null, address: null, postalCode: null, phoneNumber: null,
    });
    expect(await db.serviceAppointment.count({ where: { vehicleId: vehicle.id } })).toBe(0);

    await expect(createBooking({
      ...data,
      customerDetails: { ...data.customerDetails, email: `customer-${run}@example.test` },
    })).rejects.toMatchObject({
      statusCode: 409,
      details: { customerDetails: { email: "This email address already belongs to another customer" } },
    });

    const booked = await createBooking(data);
    expect(booked.customerId).toBe(data.customerId);
    expect(await db.customer.findUnique({ where: { id: data.customerId } })).toMatchObject({
      ...data.customerDetails, phoneNumber: "08012345678",
    });
    const changes = await db.changeLog.findMany({
      where: { entity: "Customer", recordId: data.customerId, action: "UPDATE" },
      select: { changes: true },
    });
    expect(changes).not.toHaveLength(0);
    expect(JSON.stringify(changes)).not.toMatch(/TEST-LEGACY|00000000001|"tin"|"nin"/);
    const profileService = new (await import("../customer/customer.service.js")).CustomerService();
    expect(await profileService.getCustomer(data.customerId)).toMatchObject({
      tin: "TEST-LEGACY", nin: "00000000001",
    });
  });

  it("edits requests with derived totals and does not record booking mileage as actual mileage", async () => {
    const booking = await createBooking(await input());
    const edited = await service.updateAppointment(booking.id, {
      actorId: advisorId,
      mileage: 120,
      acFitted: true,
      requests: [{ description: "New request", spare: 10.11, oil: 20.22 }],
    });
    expect(edited.totals.estimatedTotal).toBe(30.33);
    expect(
      (await db.vehicle.findUniqueOrThrow({ where: { id: booking.vehicleId } }))
        .lastRecordedMileage,
    ).toBeNull();
    await expect(
      service.updateAppointment(booking.id, {
        requests: [],
        actorId: advisorId,
      }),
    ).rejects.toThrow();
    expect(
      await db.auditLog.count({
        where: { action: "BOOKING_UPDATED", details: { contains: booking.id } },
      }),
    ).toBe(1);
  });
  it("requires cancellation reason, prevents reopening and allows a new booking after cancellation or no-show", async () => {
    const data = await input();
    const booking = await createBooking(data);
    await expect(
      service.updateAppointment(booking.id, { status: "Cancelled" }),
    ).rejects.toThrow("reason");
    await service.updateAppointment(booking.id, {
      bookingStatus: "CANCELLED",
      cancelReason: "Customer requested",
      actorId: advisorId,
    });
    await expect(
      service.updateAppointment(booking.id, { bookingStatus: "BOOKED" }),
    ).rejects.toThrow("no longer open");
    await expect(
      service.convertAppointment(
        booking.id,
        await jobInput(booking.id),
        advisorId,
      ),
    ).rejects.toThrow("no longer open");
    const next = await createBooking(data);
    await service.updateAppointment(next.id, {
      bookingStatus: "NO_SHOW",
      actorId: advisorId,
    });
    expect((await createBooking(data)).bookingStatus).toBe("BOOKED");
    await expect(service.deleteAppointment(booking.id)).rejects.toThrow(
      "Cancel",
    );
  });
  it("accepts only follow-up jobs for the same vehicle and branch", async () => {
    const data = await input();
    const job = await db.jobCard.create({
      data: {
        jobNumber: `BOOK-PREV-${run}-${++sequence}`,
        branchId,
        vehicleId: data.vehicleId,
        customerId,
        description: "Earlier job",
        status: "COMPLETED",
      },
    });
    const booking = await createBooking({ ...data, followUpJobId: job.id });
    expect((await service.getAppointment(booking.id)).followUpJob?.id).toBe(
      job.id,
    );
    await expect(
      createBooking(await input({ followUpJobId: job.id })),
    ).rejects.toThrow("Follow-up");
    await expect(
      service.updateAppointment(booking.id, {
        followUpJobId: (
          await db.jobCard.create({
            data: {
              jobNumber: `BOOK-OTHER-${run}-${++sequence}`,
              branchId: otherBranchId,
              vehicleId: data.vehicleId,
              description: "Wrong branch",
            },
          })
        ).id,
      }),
    ).rejects.toThrow("Follow-up");
  });
  it("copies customer, vehicle, service and every request; concurrent conversion creates exactly one linked job", async () => {
    const booking = await createBooking(
      await input({
        acFitted: true,
        requests: [
          { description: "Booking noise", spare: 0.1, oil: 0.2, labour: 12.35 },
        ],
      }),
    );
    const consentedOpening = await jobInput(booking.id);
    const results = await Promise.allSettled([
      service.convertAppointment(booking.id, consentedOpening, advisorId),
      service.convertAppointment(booking.id, consentedOpening, advisorId),
    ]);
    expect(results.filter((row) => row.status === "fulfilled")).toHaveLength(1);
    const linked = await db.jobCard.findMany({
      where: { appointmentId: booking.id },
      include: { complaints: true },
    });
    expect(linked).toHaveLength(1);
    expect(linked[0]).toMatchObject({
      customerId,
      vehicleId: booking.vehicleId,
      serviceTypeId: typeId,
      acFitted: true,
      estimatedParts: 0.1,
      estimatedOil: 0.2,
      estimatedLabour: 12.35,
    });
    expect(linked[0].complaints.map((row) => row.description)).toEqual([
      "Booking noise",
    ]);
    expect(linked[0].openingConsent).toMatchObject({
      accepted: true,
      source: "BOOKING_CONVERSION",
      documentType: "JOB_CARD",
      appointmentId: booking.id,
      capturedById: advisorId,
    });
    expect(
      await db.estimateSignature.count({
        where: { estimate: { jobCardId: linked[0].id } },
      }),
    ).toBe(0);
    const detail = await service.getAppointment(booking.id);
    expect(detail.bookingStatus).toBe("CONVERTED");
    expect(detail.jobCards[0].id).toBe(linked[0].id);
    await expect(
      service.updateAppointment(booking.id, { requests: [] }),
    ).rejects.toThrow("no longer open");
    await db.jobCard.update({
      where: { id: linked[0].id },
      data: { status: "CANCELLED" },
    });
    await expect(
      service.convertAppointment(
        booking.id,
        await jobInput(booking.id),
        advisorId,
      ),
    ).rejects.toThrow("no longer open");
  });
  it("checks a booked vehicle in without a consent tick or promised delivery; Details and Consent ask for them", async () => {
    const booking = await createBooking(
      await input({
        requests: [{ description: "Check-in only", spare: 0, oil: 0, labour: 0 }],
      }),
    );
    const {
      openingConsent: _consent,
      promisedAt: _promised,
      ...arrival
    } = await jobInput(booking.id);
    const job = await service.convertAppointment(booking.id, arrival, advisorId);
    expect(
      await db.jobCard.findUniqueOrThrow({ where: { id: job.id } }),
    ).toMatchObject({ stage: "CHECK_IN", promisedAt: null, openingConsent: null });
    expect(
      await db.serviceAppointment.findUniqueOrThrow({ where: { id: booking.id } }),
    ).toMatchObject({ bookingStatus: "CONVERTED", status: "Checked In" });
  });
  it("keeps legacy bookings without request rows readable and requires a complaint before opening", async () => {
    const booking = await createBooking(await input());
    await db.appointmentRequest.deleteMany({
      where: { appointmentId: booking.id },
    });
    const { complaints: _complaints, ...empty } = await jobInput(booking.id);
    await expect(
      service.convertAppointment(booking.id, empty, advisorId),
    ).rejects.toThrow();
    expect((await service.getAppointment(booking.id)).bookingStatus).toBe(
      "BOOKED",
    );
    expect(
      (
        await service.convertAppointment(
          booking.id,
          await jobInput(booking.id),
          advisorId,
        )
      ).appointmentId,
    ).toBe(booking.id);
  });
  it("uses the same single conversion guard on the legacy job-opening endpoint and rejects mismatched customer", async () => {
    const booking = await createBooking(
      await input({ requests: [{ description: "Saved request", spare: 25 }] }),
    );
    const data = {
      ...(await jobInput(booking.id)),
      appointmentId: booking.id,
      branchName: `Booking fixture ${run}`,
      serviceTypeId: typeId,
      customerId,
      vehicleId: booking.vehicleId,
      mileage: 100,
      createdById: advisorId,
    };
    const other = await db.customer.create({
      data: { firstName: "Synthetic", lastName: "Other", branchId },
    });
    await expect(
      workflow.open({ ...data, customerId: other.id }),
    ).rejects.toThrow("match");
    await workflow.open(data);
    expect((await service.getAppointment(booking.id)).bookingStatus).toBe(
      "CONVERTED",
    );
    await expect(workflow.open(data)).rejects.toThrow("no longer open");
  });
  it("rolls conversion back when job validation fails, preserving requests and mileage", async () => {
    const booking = await createBooking(
      await input({ requests: [{ description: "Retained request" }] }),
    );
    await expect(
      service.convertAppointment(
        booking.id,
        { ...(await jobInput(booking.id)), bayId: teamId },
        advisorId,
      ),
    ).rejects.toThrow();
    expect(
      await db.jobCard.count({ where: { appointmentId: booking.id } }),
    ).toBe(0);
    expect((await service.getAppointment(booking.id)).bookingStatus).toBe(
      "BOOKED",
    );
    expect((await service.getAppointment(booking.id)).requests).toHaveLength(1);
    expect(
      (await db.vehicle.findUniqueOrThrow({ where: { id: booking.vehicleId } }))
        .lastRecordedMileage,
    ).toBeNull();
  });
  it("preserves decreasing-mileage protection at check-in and conversion", async () => {
    const booking = await createBooking(await input());
    await db.vehicle.update({
      where: { id: booking.vehicleId },
      data: { lastRecordedMileage: 200 },
    });
    await expect(
      service.updateAppointment(booking.id, {
        status: "Checked In",
        mileage: 100,
      }),
    ).rejects.toThrow();
    await expect(
      service.convertAppointment(
        booking.id,
        await jobInput(booking.id),
        advisorId,
      ),
    ).rejects.toThrow();
    expect((await service.getAppointment(booking.id)).bookingStatus).toBe(
      "BOOKED",
    );
    await service.updateAppointment(booking.id, {
      status: "Checked In",
      mileage: 220,
    });
    expect(
      (await db.vehicle.findUniqueOrThrow({ where: { id: booking.vehicleId } }))
        .lastRecordedMileage,
    ).toBe(220);
  });
  it("preserves warranty and campaign acknowledgement before check-in or conversion", async () => {
    const booking = await createBooking(
      await input({ requests: [{ description: "Covered fault" }] }),
    );
    const policy = await db.vehicleModel.create({
      data: {
        code: `BP-${run}`,
        name: `Booking warranty ${run}`,
        warrantyDays: 365,
        warrantyKm: 100000,
      },
    });
    const vehicle = await db.vehicle.update({
      where: { id: booking.vehicleId },
      data: { vehicleModelId: policy.id, saleDate: new Date() },
    });
    const campaign = await db.campaign.create({
      data: {
        code: `BC-${run}`,
        title: "Synthetic recall",
        type: "RECALL",
        status: "ACTIVE",
        startDate: new Date(Date.now() - 86400000),
      },
    });
    await db.campaignVehicle.create({
      data: {
        campaignId: campaign.id,
        vehicleId: vehicle.id,
        vin: vehicle.vin,
      },
    });
    await expect(
      service.updateAppointment(booking.id, {
        status: "Checked In",
        mileage: 100,
      }),
    ).rejects.toMatchObject({ code: "WARRANTY_ACK_REQUIRED" });
    await expect(
      service.convertAppointment(
        booking.id,
        await jobInput(booking.id),
        advisorId,
      ),
    ).rejects.toMatchObject({ code: "WARRANTY_ACK_REQUIRED" });
    await expect(
      service.convertAppointment(
        booking.id,
        { ...(await jobInput(booking.id)), warrantyAcknowledged: true },
        advisorId,
      ),
    ).rejects.toMatchObject({ code: "WARRANTY_ACK_REQUIRED" });
    expect((await service.getAppointment(booking.id)).bookingStatus).toBe(
      "BOOKED",
    );
    const card = await service.convertAppointment(
      booking.id,
      {
        ...(await jobInput(booking.id)),
        warrantyAcknowledged: true,
        acknowledgedCampaignIds: [campaign.id],
      },
      advisorId,
    );
    expect(card.warrantyStatusAtCreation).toBe("ACTIVE");
    expect(card.warrantyAcknowledgedById).toBe(advisorId);
    expect(
      await db.jobCardCampaign.count({
        where: { jobCardId: card.id, campaignId: campaign.id },
      }),
    ).toBe(1);
  });

  it("rolls back the job, link, vehicle mileage and sequence when the conversion audit fails", async () => {
    const booking = await createBooking(
      await input({ requests: [{ description: "Audited conversion" }] }),
    );
    await db.$executeRawUnsafe(
      `CREATE FUNCTION booking_test_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action = 'BOOKING_CONVERTED' THEN RAISE EXCEPTION 'Synthetic audit failure'; END IF; RETURN NEW; END $$`,
    );
    await db.$executeRawUnsafe(
      'CREATE TRIGGER booking_test_failure BEFORE INSERT ON "AuditLog" FOR EACH ROW EXECUTE FUNCTION booking_test_failure()',
    );
    try {
      await expect(
        service.convertAppointment(
          booking.id,
          await jobInput(booking.id),
          advisorId,
        ),
      ).rejects.toThrow("Synthetic audit failure");
    } finally {
      await db.$executeRawUnsafe(
        'DROP TRIGGER booking_test_failure ON "AuditLog"',
      );
      await db.$executeRawUnsafe("DROP FUNCTION booking_test_failure()");
    }
    expect(
      await db.jobCard.count({ where: { appointmentId: booking.id } }),
    ).toBe(0);
    expect((await service.getAppointment(booking.id)).bookingStatus).toBe(
      "BOOKED",
    );
    expect(
      (await db.vehicle.findUniqueOrThrow({ where: { id: booking.vehicleId } }))
        .lastRecordedMileage,
    ).toBeNull();
    expect(
      (
        await service.convertAppointment(
          booking.id,
          await jobInput(booking.id),
          advisorId,
        )
      ).appointmentId,
    ).toBe(booking.id);
  });

  it.each([
    "CANCELLED",
    "canceled",
    " cancelled ",
    "COMPLETED",
    "closed",
    "NO_SHOW",
    "no-show",
  ])("does not reopen or convert legacy terminal status %s", async (status) => {
    const booking = await createBooking(await input());
    await db.serviceAppointment.update({
      where: { id: booking.id },
      data: { status },
    });
    await expect(
      service.updateAppointment(booking.id, {
        notes: "Changed",
        actorId: advisorId,
      }),
    ).rejects.toThrow("no longer open");
    await expect(
      service.updateAppointment(booking.id, {
        status: "Pending",
        actorId: advisorId,
      }),
    ).rejects.toThrow("no longer open");
    await expect(
      service.convertAppointment(booking.id, {}, advisorId),
    ).rejects.toThrow("no longer open");
    expect(
      (
        await db.serviceAppointment.findUniqueOrThrow({
          where: { id: booking.id },
        })
      ).status,
    ).toBe(status);
    expect(
      await db.jobCard.count({ where: { appointmentId: booking.id } }),
    ).toBe(0);
  });

  it("normalizes a cancellation spelling and retains its required reason", async () => {
    const booking = await createBooking(await input());
    await expect(
      service.updateAppointment(booking.id, {
        status: "canceled",
        actorId: advisorId,
      }),
    ).rejects.toThrow("reason");
    const saved = await service.updateAppointment(booking.id, {
      status: "canceled",
      cancelReason: "  Customer request  ",
      actorId: advisorId,
    });
    expect(saved).toMatchObject({
      bookingStatus: "CANCELLED",
      status: "Cancelled",
      cancelReason: "Customer request",
    });
  });
  it('saves and edits structured requests through API validation and copies exact codes and amounts on conversion', async () => {
    const data = await input();
    const complaint = await db.workshopMaster.create({ data: { kind: 'COMPLAINT', code: `GRID-C-${run}`, description: 'Structured complaint' } });
    const defect = await db.warrantyDefectCode.create({ data: { code: `GRID-D-${run}`, description: 'Structured defect' } });
    const row = { description: 'Inspect brakes', complaintCodeId: complaint.id, defectCode: defect.code, spare: 0.1, oil: 0.2, labour: 12.35 };
    const { body } = createAppointmentSchema.parse({ body: { customerId, vehicleId: data.vehicleId, branchName: `Booking fixture ${run}`, scheduledAt: data.scheduledAt.toISOString(), requests: [row], serviceTypeId: typeId, mileage: 100 } });
    const saved = await service.createAppointment(body);
    expect(saved.totals.estimatedTotal).toBe(12.65);
    const update = updateAppointmentSchema.parse({ params: { id: saved.id }, body: { requests: [{ ...row, description: 'Updated brake request' }] } });
    const edited = await service.updateAppointment(saved.id, { ...update.body, actorId: advisorId });
    expect(edited.totals.estimatedTotal).toBe(12.65);
    expect(edited.requests[0]).toMatchObject({ complaintCodeId: complaint.id, defectCode: defect.code, description: 'Updated brake request' });
    const card = await service.convertAppointment(saved.id, await jobInput(saved.id), advisorId);
    const copied = await db.jobComplaint.findMany({ where: { jobCardId: card.id } });
    expect(copied[0]).toMatchObject({ complaintCodeId: complaint.id, defectCode: defect.code, description: 'Updated brake request', spare: 0.1, oil: 0.2, labour: 12.35 });
  });

});

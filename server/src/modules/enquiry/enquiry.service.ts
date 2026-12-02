import type { BookingCreate } from "../service/booking.persistence";
import prisma from "../../prisma/client";
import { EnquiryRepository, CreateEnquiryData } from "./enquiry.repository";
import { NotificationService } from "../notification/notification.service";
import { createBooking } from "../service/booking.persistence";
import {
  NotFoundError,
  BadRequestError,
  ConflictError,
} from "../../shared/errors/appError";
import { ROLES } from "../../shared/constants/roles";

const LAGOS_DATE_TIME = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Africa/Lagos",
  dateStyle: "medium",
  timeStyle: "short",
});

/** The enquiry's own words as the booking's customer request (requests hold at most 2000 characters). */
export function enquiryRequestText(serviceDescription: string): string {
  return serviceDescription.trim().slice(0, 2000) || "Service requested online";
}

export class EnquiryService {
  private enquiryRepo = new EnquiryRepository();
  private notificationService = new NotificationService();

  async createEnquiry(data: CreateEnquiryData) {
    const branch = await prisma.branch.findFirst({
      where: { id: data.branchId, isActive: true },
    });
    if (!branch) throw new NotFoundError("Branch not found or inactive");

    const enquiry = await this.enquiryRepo.create(data);

    const payload = {
      type: "APPOINTMENT_CREATE",
      title: "New online booking enquiry",
      message: `${data.firstName} ${data.lastName} submitted a service enquiry at ${branch.name}.`,
      link: `/enquiries/${enquiry.id}`,
      branchId: branch.id,
    };

    await Promise.all([
      this.notificationService.notifyRole(
        ROLES.CCU_OFFICER,
        branch.id,
        payload,
      ),
      this.notificationService.notifyRole(
        ROLES.CCU_MANAGER,
        branch.id,
        payload,
      ),
      this.notificationService.notifyRole(ROLES.ADMIN, undefined, payload),
      this.notificationService.notifyRole(
        ROLES.SUPER_ADMIN,
        undefined,
        payload,
      ),
    ]);

    return enquiry;
  }

  async listEnquiries(params: {
    page: number;
    limit: number;
    branchId?: string;
    status?: string;
    search?: string;
    dateFrom?: string;
    dateTo?: string;
  }) {
    const skip = (params.page - 1) * params.limit;
    const { enquiries, total } = await this.enquiryRepo.list({
      skip,
      take: params.limit,
      ...params,
    });
    return {
      enquiries,
      meta: {
        total,
        page: params.page,
        limit: params.limit,
        totalPages: Math.ceil(total / params.limit),
      },
    };
  }

  async getEnquiry(id: string) {
    const enquiry = await this.enquiryRepo.findById(id);
    if (!enquiry) throw new NotFoundError("Enquiry not found");
    return enquiry;
  }

  async reviewEnquiry(
    id: string,
    reviewedById: string,
    data: {
      action: "approve" | "reject";
      reviewNotes?: string;
      customerId?: string;
      customerDetails?: BookingCreate["customerDetails"];
      customerDetailsBranchId?: string | null;
      vehicleId?: string;
      scheduledAt?: string;
      serviceId?: string;
      durationMins?: number;
      notes?: string;
    },
  ) {
    const enquiry = await this.enquiryRepo.findById(id);
    if (!enquiry) throw new NotFoundError("Enquiry not found");
    if (enquiry.status !== "Pending") {
      throw new ConflictError(
        `Enquiry is already ${enquiry.status}. Only Pending enquiries can be reviewed.`,
      );
    }

    if (data.action === "reject") {
      const updated = await this.enquiryRepo.update(id, {
        status: "Rejected",
        reviewedBy: { connect: { id: reviewedById } },
        reviewNotes: data.reviewNotes,
        reviewedAt: new Date(),
      });

      await this.notificationService.notifyRole(
        ROLES.CCU_OFFICER,
        enquiry.branch.id,
        {
          type: "APPOINTMENT_REJECTED",
          title: "Enquiry rejected",
          message: `The enquiry from ${enquiry.firstName} ${enquiry.lastName} has been rejected.`,
          link: `/enquiries/${id}`,
          branchId: enquiry.branch.id,
        },
      );

      return { enquiry: updated, appointment: null };
    }

    // ── Approve: validate linked records, create ServiceAppointment ──────────
    const customer = await prisma.customer.findUnique({
      where: { id: data.customerId },
    });
    if (!customer)
      throw new NotFoundError(
        "Customer not found. Create the customer record first.",
      );

    const vehicle = await prisma.vehicle.findUnique({
      where: { id: data.vehicleId },
    });
    if (!vehicle)
      throw new NotFoundError(
        "Vehicle not found. Create the vehicle record first.",
      );

    if (vehicle.customerId !== customer.id) {
      throw new BadRequestError(
        "The selected vehicle does not belong to the selected customer.",
      );
    }

    // Check no active appointment exists for this customer/vehicle pair
    const activeAppt = await prisma.serviceAppointment.findFirst({
      where: {
        customerId: customer.id,
        vehicleId: vehicle.id,
        bookingStatus: "BOOKED",
        status: { notIn: ["Closed", "Cancelled", "Completed", "No Show"] },
      },
    });
    if (activeAppt) {
      throw new ConflictError(
        `This customer's vehicle already has an active appointment (${activeAppt.status}).`,
      );
    }

    // The booking and the enquiry's approval are saved together, so neither exists without the other.
    // The customer's own words become the booking's customer request, which every booking needs.
    const { appointment, updatedEnquiry } = await prisma.$transaction(
      async (tx) => {
        const appointment = await createBooking(
          {
            customerId: customer.id,
            vehicleId: vehicle.id,
            branchId: enquiry.branch.id,
            serviceId: data.serviceId,
            createdById: reviewedById,
            scheduledAt: new Date(data.scheduledAt!),
            durationMins: data.durationMins,
            notes: data.notes ?? enquiry.serviceDescription,
            status: "Pending",
            source: "OnlineBooking",
            requests: [
              { description: enquiryRequestText(enquiry.serviceDescription) },
            ],
            // What the reviewer completed for the customer (email, address, postal code...).
            customerDetails: data.customerDetails,
            customerDetailsBranchId: data.customerDetailsBranchId,
          },
          tx,
        );
        const updatedEnquiry = await this.enquiryRepo.update(
          id,
          {
            status: "Approved",
            reviewedBy: { connect: { id: reviewedById } },
            reviewNotes: data.reviewNotes,
            reviewedAt: new Date(),
            appointment: { connect: { id: appointment.id } },
          },
          tx,
        );
        return { appointment, updatedEnquiry };
      },
      { timeout: 10000 },
    );

    const approvedPayload = {
      type: "APPOINTMENT_APPROVED",
      title: "Enquiry approved & appointment created",
      message: `${enquiry.firstName} ${enquiry.lastName}'s enquiry has been approved. Appointment scheduled for ${LAGOS_DATE_TIME.format(new Date(appointment.scheduledAt))}.`,
      link: `/enquiries/${id}`,
      branchId: enquiry.branch.id,
    };

    await Promise.all([
      this.notificationService.notifyRole(
        ROLES.CCU_OFFICER,
        enquiry.branch.id,
        approvedPayload,
      ),
      this.notificationService.notifyRole(
        ROLES.CCU_MANAGER,
        enquiry.branch.id,
        approvedPayload,
      ),
      this.notificationService.notifyRole(
        ROLES.WORKSHOP_MANAGER,
        enquiry.branch.id,
        approvedPayload,
      ),
      this.notificationService.notifyRole(
        ROLES.SERVICE_ADVISOR,
        enquiry.branch.id,
        approvedPayload,
      ),
    ]);

    return { enquiry: updatedEnquiry, appointment };
  }

  /**
   * Returns pre-filled appointment form data derived from an enquiry.
   * Used by `GET /api/enquiries/:id/prefill`.
   * If the enquiry has already been Approved or Rejected, the linked appointmentId
   * (if any) is included so the frontend can redirect to the existing appointment.
   */
  async getPrefillData(id: string) {
    const enquiry = await this.enquiryRepo.findById(id);
    if (!enquiry) throw new NotFoundError("Enquiry not found");

    const prefill: Record<string, unknown> = {
      customerName: `${enquiry.firstName} ${enquiry.lastName}`,
      email: enquiry.email ?? null,
      phoneNumber: enquiry.phoneNumber,
      vehicleMake: enquiry.vehicleMake ?? null,
      vehicleModel: enquiry.vehicleModel ?? null,
      vehicleYear: enquiry.vehicleYear ?? null,
      vehicleRegNumber: enquiry.vehicleRegNumber ?? null,
      vin: enquiry.vin ?? null,
      serviceDescription: enquiry.serviceDescription,
      preferredDate: enquiry.preferredDate ?? null,
      branchId: enquiry.branch.id,
      branchName: enquiry.branch.name,
    };

    // If the enquiry is already reviewed, surface the linked appointment ID
    // so the frontend can redirect rather than creating a duplicate.
    if (enquiry.status === "Approved" || enquiry.status === "Rejected") {
      prefill.linkedAppointmentId = enquiry.appointmentId ?? null;
    }

    return prefill;
  }

  async deleteEnquiry(id: string) {
    const enquiry = await this.enquiryRepo.findById(id);
    if (!enquiry) throw new NotFoundError("Enquiry not found");
    if (enquiry.status === "Approved") {
      throw new ConflictError(
        "Cannot delete an approved enquiry. Reject it first.",
      );
    }
    await this.enquiryRepo.delete(id);
  }
}

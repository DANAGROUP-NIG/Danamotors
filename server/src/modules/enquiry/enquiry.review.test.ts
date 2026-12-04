jest.mock("../service/booking.persistence", () => ({ createBooking: jest.fn(async () => ({ id: "booking" })) }));
jest.mock("../notification/notification.service", () => ({ NotificationService: class { notifyRole = jest.fn(); notifyUser = jest.fn(); } }));
jest.mock("./enquiry.repository", () => ({
  EnquiryRepository: class {
    findById = jest.fn(async () => ({ id: "enquiry", status: "Pending", firstName: "Ada", lastName: "Obi", serviceDescription: "Engine knocks when idling", branch: { id: "branch", name: "Main Branch" } }));
    update = jest.fn(async () => ({ id: "enquiry", status: "Approved" }));
  },
}));
jest.mock("../../prisma/client", () => ({
  __esModule: true,
  default: {
    customer: { findUnique: jest.fn(async () => ({ id: "customer" })) },
    vehicle: { findUnique: jest.fn(async () => ({ id: "vehicle", customerId: "customer" })) },
    serviceAppointment: { findFirst: jest.fn(async () => null) },
    user: { findMany: jest.fn(async () => []) },
    notification: { createMany: jest.fn() },
    $transaction: jest.fn(async (callback: (tx: unknown) => unknown) => callback({})),
  },
}));

import { createBooking } from "../service/booking.persistence";
import { EnquiryService } from "./enquiry.service";

it("approval passes the customer details the reviewer completed to the booking", async () => {
  await new EnquiryService()
    .reviewEnquiry("enquiry", "ccu", {
      action: "approve",
      customerId: "customer",
      vehicleId: "vehicle",
      scheduledAt: "2026-12-03T09:00:00.000Z",
      customerDetails: { email: "ada@example.test", address: "Synthetic address" },
      customerDetailsBranchId: "branch",
    })
    .catch(() => undefined);
  expect(createBooking).toHaveBeenCalledWith(
    expect.objectContaining({ customerDetails: { email: "ada@example.test", address: "Synthetic address" }, customerDetailsBranchId: "branch" }),
    expect.anything(),
  );
});

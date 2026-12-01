/**
 * Client dry run (2026-11-29): what the dry run needs at the main branch, next to the other demo data.
 *
 *   npm run prisma:seed:demo -- --dry-run-only
 *
 * - Its own copy of the staged job card scenarios (DR-S01 onward), on vehicles whose plates end in DR,
 *   so the dry run never depends on jobs that testers have already moved on.
 * - Enquiries and walk-in bookings for the live flows (enquiry or booking, job card, all 8 steps).
 * - Warranty set-up: claimable parts with their warranty rate, warranty repair labour, extra complaint
 *   and defect codes, the recall on the recall vehicle, and stock for every part the flows use.
 *
 * Safe to run again. Settings, parts and jobs are created only when missing. An enquiry or booking is
 * created again only when the earlier one was used and the vehicle has no open job, so running it on
 * the morning of the dry run gives bookings for that day.
 */
import prisma from "../../../src/prisma/client";
import { CampaignService } from "../../../src/modules/campaign/campaign.service";
import { EnquiryService } from "../../../src/modules/enquiry/enquiry.service";
import { InventoryService } from "../../../src/modules/inventory/inventory.service";
import { createBooking } from "../../../src/modules/service/booking.persistence";
import type { DemoContext, Reference } from "./context";
import { CAMPAIGNS, DEMO_TAG, PARTS, STAGE_JOBS, VEHICLES, jobKey, type JobFixture, type PartKey, type VehicleFixture, type VehicleKey } from "./fixtures";
import type { JobResult } from "./jobs";
import type { Parties } from "./parties";
import { HISTORY } from "./warranty-check";

/** One job per step the dry run shows, copied from the staged job card scenarios. */
const DRY_RUN_STEPS = [
  "JC-S01", // Check-in, walk-around
  "JC-S11", // Check-in, customer consent
  "JC-S02", // Diagnosis, assign a technician
  "JC-S13", // Diagnosis, engineer review with a possible warranty item
  "JC-S16", // Warranty check, one missed service
  "JC-S17", // Warranty check, regular history and the open recall
  "JC-S19", // Estimate, prepare (warranty already decided)
  "JC-S21", // Estimate, presented: the customer declines
  "JC-S23", // Repair, work in progress
  "JC-S24", // Repair, new finding for a supplementary estimate
  "JC-S26", // Quality check
  "JC-S29", // Billing, mark ready
  "JC-S30", // Billing, ready with storage due
  "JC-S31", // Billing, invoiced and unpaid
  "JC-S32", // Billing, delivery on credit
  "JC-S33", // Delivery, paid
  "JC-S35", // Delivery, collected by someone else
] as const;

/** LSR-512ST becomes LSR-512DR. */
function dryRunPlate(plate: string) {
  return `${plate.slice(0, -2)}DR`;
}

/** The demo VINs carry DM at positions 8 and 9; the dry run copies carry DR. */
function dryRunVin(vin: string) {
  if (vin.slice(7, 9) !== "DM") throw new Error(`Unexpected demo VIN ${vin}`);
  return `${vin.slice(0, 7)}DR${vin.slice(9)}`;
}

/**
 * The dry run copies of the stage jobs. Registers each copy's vehicle (and the service history of
 * the warranty check vehicles), so call it before the customers and vehicles are created.
 */
export function dryRunStageJobs(): JobFixture[] {
  const vehicles = VEHICLES as Record<string, VehicleFixture>;
  const history = HISTORY as Record<string, [number, number][]>;
  return DRY_RUN_STEPS.map((id) => {
    const job = STAGE_JOBS.find((row) => row.id === id);
    if (!job) throw new Error(`Stage job ${id} is missing from the fixtures`);
    const source = vehicles[job.vehicle];
    const key = `dr${job.vehicle.charAt(0).toUpperCase()}${job.vehicle.slice(1)}`;
    vehicles[key] ??= { ...source, vin: dryRunVin(source.vin), registrationNumber: dryRunPlate(source.registrationNumber) };
    if (history[job.vehicle] && !history[key]) history[key] = history[job.vehicle];
    return { ...job, id: id.replace("JC-S", "DR-S"), vehicle: key as VehicleKey };
  });
}

/** Stock at the main branch for every part the live flows use (the vehicle is fixed while the client watches). */
const STOCK: Partial<Record<PartKey, number>> = {
  sparkPlug: 24,
  engineOil: 20,
  brakePads: 12,
  acCompressor: 4,
  acRefrigerant: 12,
  wiperBlade: 8,
  airFilter: 8,
  alternator: 3,
  starterMotor: 2,
  waterPump: 4,
  fanMotor: 3,
  windowRegulator: 3,
};

const COMPLAINT_CODES: [string, string][] = [
  ["C230", "Battery not charging, charging warning light on"],
  ["C240", "Engine overheating"],
  ["C415", "Power window not working"],
  ["C330", "Noise from the suspension"],
];

const DEFECT_CODES: [string, string][] = [
  ["D50", "Seized"],
  ["D55", "Open circuit"],
];

/** Warranty codes and the recall. Creates only what is missing; an administrator's changes stay. */
export async function prepareDryRun(): Promise<string[]> {
  const notes: string[] = [];
  for (const [code, description] of COMPLAINT_CODES)
    if (!(await prisma.warrantyComplaintCode.findUnique({ where: { code } }))) {
      await prisma.warrantyComplaintCode.create({ data: { code, description } });
      notes.push(`complaint code ${code} added`);
    }
  for (const [code, description] of DEFECT_CODES)
    if (!(await prisma.warrantyDefectCode.findUnique({ where: { code } }))) {
      await prisma.warrantyDefectCode.create({ data: { code, description } });
      notes.push(`defect code ${code} added`);
    }

  // The recall vehicle and the copy of the recall scenario join the open recall before their jobs open.
  const recall = await prisma.campaign.findUnique({ where: { code: CAMPAIGNS.recall.code }, select: { id: true, status: true } });
  const vehicles = VEHICLES as Record<string, VehicleFixture>;
  const recallVins = [vehicles.dryRecall.vin, vehicles.drStgWtyRegular?.vin].filter((vin): vin is string => !!vin);
  if (recall?.status === "ACTIVE") {
    const missing: string[] = [];
    for (const vin of recallVins)
      if (!(await prisma.campaignVehicle.findUnique({ where: { campaignId_vin: { campaignId: recall.id, vin } } }))) missing.push(vin);
    if (missing.length) {
      await new CampaignService().addVehicles(recall.id, { vins: missing });
      notes.push(`${missing.length} vehicle(s) added to recall ${CAMPAIGNS.recall.code}`);
    }
  } else notes.push(`recall ${CAMPAIGNS.recall.code} is not active: the recall vehicle shows no recall`);
  return notes;
}

/** Stock at the main branch for the live flows, after the seeded jobs have used theirs. */
export async function topUpDryRunStock(ctx: DemoContext, ref: Reference): Promise<string[]> {
  const notes: string[] = [];
  const inventory = new InventoryService();
  const branchId = ctx.branches.main.id;
  for (const [key, target] of Object.entries(STOCK) as [PartKey, number][]) {
    const partId = ref.parts[key];
    const row = await prisma.inventoryStock.findUnique({ where: { branchId_partId: { branchId, partId } }, select: { quantity: true } });
    const quantity = row?.quantity ?? 0;
    if (quantity >= target) continue;
    await inventory.adjustStock({
      branchId,
      partId,
      quantity: target - quantity,
      type: "STOCKED",
      notes: `${DEMO_TAG} dry run stock`,
      recordedById: ctx.staff.main.store.id,
    });
    notes.push(`${PARTS[key].partNumber} topped up from ${quantity} to ${target}`);
  }
  return notes;
}

/** A vehicle is free for a new booking or enquiry when it has no open booking and no open job card. */
async function vehicleIsFree(vehicleId: string) {
  const booking = await prisma.serviceAppointment.findFirst({ where: { vehicleId, bookingStatus: "BOOKED" }, select: { id: true } });
  if (booking) return false;
  const job = await prisma.jobCard.findFirst({ where: { vehicleId, stage: { notIn: ["CLOSED", "CANCELLED"] } }, select: { id: true } });
  return !job;
}

/**
 * The next slot in working hours (08:00 to 16:00 in Lagos, UTC+1): later today, or from 09:00 tomorrow.
 * `index` spaces the bookings an hour apart.
 */
function nextSlot(index: number, now = new Date()) {
  const lagosHour = (now.getUTCHours() + 1) % 24;
  const slot = new Date(now.getTime() + (index + 1) * 3_600_000);
  slot.setUTCMinutes(0, 0, 0);
  const slotHour = (slot.getUTCHours() + 1) % 24;
  if (lagosHour >= 8 && slotHour < 16 && slot.getUTCDate() === now.getUTCDate()) return slot;
  const tomorrow = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + (lagosHour < 8 ? 0 : 1), 8 + index, 0, 0));
  return tomorrow;
}

const BOOKINGS: { vehicle: VehicleKey; mileage: number; lastMileage: number; requests: string[] }[] = [
  {
    vehicle: "dryOutOfWarranty",
    mileage: 61_800,
    lastMileage: 55_200,
    requests: ["60,000 km periodic service", "Squealing from the front brakes when stopping"],
  },
  {
    vehicle: "dryRecall",
    mileage: 18_200,
    lastMileage: 13_800,
    requests: ["20,000 km periodic service", "Rattle from the dashboard on rough roads"],
  },
];

/** Walk-in bookings at the main branch, ready to open as job cards. */
export async function seedDryRunBookings(ctx: DemoContext, ref: Reference, parties: Parties): Promise<string[]> {
  const notes: string[] = [];
  for (const [index, booking] of BOOKINGS.entries()) {
    const vehicle = parties.vehicles[booking.vehicle];
    if (!(await vehicleIsFree(vehicle.id))) {
      notes.push(`${VEHICLES[booking.vehicle].registrationNumber}: already booked or in the workshop, left as it is`);
      continue;
    }
    await prisma.vehicle.updateMany({
      where: { id: vehicle.id, lastRecordedMileage: null },
      data: { lastRecordedMileage: booking.lastMileage, lastMileageAt: new Date(Date.now() - 90 * 86_400_000) },
    });
    await createBooking({
      customerId: vehicle.customerId,
      vehicleId: vehicle.id,
      branchId: ctx.branches.main.id,
      serviceTypeId: ref.serviceTypes.RG,
      mileage: booking.mileage,
      scheduledAt: nextSlot(index),
      requests: booking.requests.map((description) => ({ description })),
      createdById: ctx.staff.main.advisor.id,
    });
    notes.push(`${VEHICLES[booking.vehicle].registrationNumber}: booking created`);
  }
  return notes;
}

interface EnquiryFixture {
  firstName: string;
  lastName: string;
  email: string;
  phoneNumber: string;
  vehicleMake: string;
  vehicleModel: string;
  vehicleYear: number;
  vehicleRegNumber: string;
  serviceDescription: string;
  /** A vehicle already on record; without one the customer and vehicle are new. */
  vehicle?: VehicleKey;
}

const ENQUIRIES: EnquiryFixture[] = [
  {
    firstName: "Ifeoma", lastName: "Nnadi", email: "ifeoma.nnadi@demo.danamotors.test", phoneNumber: "+2348099900171",
    vehicleMake: "Kia", vehicleModel: "Sportage", vehicleYear: 2026, vehicleRegNumber: "KJA-611DR", vehicle: "dryWarranty",
    serviceDescription: "The AC blows warm air even on the coldest setting. The car is also due for its 10,000 km service.",
  },
  {
    firstName: "Uchenna", lastName: "Ibekwe", email: "uchenna.ibekwe@demo.danamotors.test", phoneNumber: "+2348099900174",
    vehicleMake: "Kia", vehicleModel: "Rio", vehicleYear: 2025, vehicleRegNumber: "LSR-614DR", vehicle: "dryMissed",
    serviceDescription: "The check engine light came on yesterday and the car hesitates when I accelerate.",
  },
  {
    firstName: "Kayode", lastName: "Bamidele", email: "kayode.bamidele@demo.danamotors.test", phoneNumber: "+2348099900175",
    vehicleMake: "Kia", vehicleModel: "Sportage", vehicleYear: 2026, vehicleRegNumber: "LSR-615DR",
    serviceDescription: "First free service for my new Sportage, bought from Dana Motors last month.",
  },
  {
    firstName: "Femi", lastName: "Adebayo", email: "femi.adebayo@demo.danamotors.test", phoneNumber: "+2348099900176",
    vehicleMake: "Kia", vehicleModel: "Picanto", vehicleYear: 2019, vehicleRegNumber: "KTU-616DR",
    serviceDescription: "Please send me your price list for tyres and batteries. I do not need a workshop visit.",
  },
];

/** Online enquiries at the main branch, waiting for review. */
export async function seedDryRunEnquiries(ctx: DemoContext, parties: Parties): Promise<string[]> {
  const notes: string[] = [];
  const service = new EnquiryService();
  for (const [index, enquiry] of ENQUIRIES.entries()) {
    const { vehicle, ...data } = enquiry;
    const pending = await prisma.enquiry.findFirst({ where: { email: data.email, status: "Pending" }, select: { id: true } });
    if (pending) {
      notes.push(`${data.firstName} ${data.lastName}: enquiry already waiting`);
      continue;
    }
    if (vehicle && !(await vehicleIsFree(parties.vehicles[vehicle].id))) {
      notes.push(`${data.firstName} ${data.lastName}: vehicle already booked or in the workshop, no new enquiry`);
      continue;
    }
    const preferred = new Date(Date.now() + (index + 1) * 86_400_000);
    preferred.setUTCHours(9, 0, 0, 0);
    await service.createEnquiry({ ...data, preferredDate: preferred, branchId: ctx.branches.main.id });
    notes.push(`${data.firstName} ${data.lastName}: enquiry created`);
  }
  return notes;
}

/** What the presenter needs: who signs in, which enquiry, booking and job to open. */
export async function printDryRun(ctx: DemoContext, jobs: Map<string, JobResult>, notes: string[]) {
  const lagos = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Lagos", dateStyle: "medium", timeStyle: "short" });
  console.log(`\n${DEMO_TAG}: client dry run at ${ctx.branches.main.name}`);
  for (const note of notes) console.log(`  ${note}`);

  const roles = ["ServiceAdviser", "WorkshopManager", "Technician", "Engineer", "WarrantyOfficer", "BillingOfficer", "ServiceManager", "GeneralStoreManager", "Admin"];
  const users = await prisma.user.findMany({
    where: { isActive: true, branchId: ctx.branches.main.id, role: { name: { in: roles } } },
    select: { firstName: true, lastName: true, email: true, role: { select: { name: true } } },
    orderBy: { email: "asc" },
  });
  console.log("\nSign in as (main branch; passwords are not printed):");
  for (const role of roles) {
    const people = users.filter((user) => user.role.name === role);
    console.log(`  ${role}: ${people.length ? people.map((user) => `${user.firstName} ${user.lastName} <${user.email}>`).join(", ") : "none at this branch"}`);
  }
  console.log(`  WarrantyOfficer (any branch): ${ctx.warrantyOfficer.email}`);

  const enquiries = await prisma.enquiry.findMany({
    where: { email: { in: ENQUIRIES.map((row) => row.email) }, status: "Pending" },
    select: { firstName: true, lastName: true, vehicleRegNumber: true, preferredDate: true },
  });
  console.log("\nEnquiries waiting for review (Appointments > Enquiries):");
  for (const row of enquiries) console.log(`  ${row.firstName} ${row.lastName}, ${row.vehicleRegNumber}, preferred ${row.preferredDate ? lagos.format(row.preferredDate) : "not given"}`);

  const plates = BOOKINGS.map((row) => VEHICLES[row.vehicle].registrationNumber);
  const bookings = await prisma.serviceAppointment.findMany({
    where: { bookingStatus: "BOOKED", vehicle: { registrationNumber: { in: plates } } },
    select: { bookingNumber: true, scheduledAt: true, vehicle: { select: { registrationNumber: true } } },
  });
  console.log("\nBookings ready to open as job cards (Appointments > Service appointments):");
  for (const row of bookings) console.log(`  ${row.bookingNumber?.split("/").pop() ?? "Not numbered"}, ${row.vehicle.registrationNumber}, ${lagos.format(row.scheduledAt)}`);

  console.log("\nJob cards at each step (Job cards, search the plate or job number):");
  for (const id of DRY_RUN_STEPS) {
    const dryId = id.replace("JC-S", "DR-S");
    const result = jobs.get(dryId);
    const job = await prisma.jobCard.findFirst({
      where: { customField1: jobKey(dryId) },
      select: { jobNumber: true, stage: true, vehicle: { select: { registrationNumber: true } } },
    });
    console.log(`  ${dryId}: job ${job?.jobNumber ?? result?.jobNumber ?? "not created"}, ${job?.vehicle?.registrationNumber ?? ""}, now at ${job?.stage ?? "unknown"}`);
  }
}

import test from "node:test";

import assert from "node:assert/strict";

import fs from "node:fs";

import path from "node:path";

import vm from "node:vm";

import { createRequire } from "node:module";

import { fileURLToPath } from "node:url";

import ts from "typescript";

const require = createRequire(import.meta.url);

const root = fileURLToPath(new URL("../", import.meta.url));

function load(relative) {
  const file = path.join(root, relative);

  const module = { exports: {} };

  vm.runInNewContext(
    ts.transpileModule(fs.readFileSync(file, "utf8"), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2020,
        esModuleInterop: true,
      },
    }).outputText,
    {
      require: (spec) => (spec.startsWith("@/") ? load(`${spec.slice(2)}.ts`) : require(spec)),
      module,
      exports: module.exports,
      Intl,
      Date,
    },
    { filename: file },
  );

  return module.exports;
}

const logic = load("features/service-transactions/transaction.logic.ts");

test("booking date entry and output use Lagos independently of the browser timezone", () => {
  assert.equal(logic.lagosIso("2026-10-21T10:30"), "2026-10-21T09:30:00.000Z");

  assert.equal(
    logic.lagosIso("2026-10-21T09:30:00Z"),
    "2026-10-21T09:30:00.000Z",
  );

  assert.equal(logic.lagosInput("2026-10-21T23:30:00Z"), "2026-10-22T00:30");
});

test("booking catalogue service remains optional", () => {
  const schema = load(
    "features/appointments/schemas/appointment.schema.ts",
  ).createAppointmentSchema;

  assert.equal(
    schema.safeParse({
      customerId: "customer",
      vehicleId: "vehicle",
      branchName: "branch",
      scheduledAt: "2026-10-21T10:30",
    }).success,
    true,
  );
});

test("returns count only active previous returns and never expose a negative allowance", () => {
  assert.equal(
    logic.remainingReturn({
      quantityIssued: 5,
      returns: [
        { quantity: 2, status: "Completed" },
        { quantity: 3, status: "Cancelled" },
      ],
    }),
    3,
  );

  assert.equal(
    logic.remainingReturn({
      quantityIssued: 1,
      returns: [{ quantity: 2, status: "Completed" }],
    }),
    0,
  );
});

const booking = load("features/service-transactions/booking.logic.ts");
test("converted, linked and terminal legacy bookings cannot be edited", () => {
  for (const bookingStatus of ["CONVERTED", "CANCELLED", "NO_SHOW"])
    assert.equal(
      logic.canEditBooking({ status: "Pending", bookingStatus }),
      false,
    );
  assert.equal(logic.canEditBooking({ status: "Completed" }), false);
  assert.equal(
    logic.canEditBooking({ status: "Pending", jobCards: [{}] }),
    false,
  );
  assert.equal(
    logic.canEditBooking({ status: "Pending", bookingStatus: "BOOKED" }),
    true,
  );
});

test("job opening uses the conversion endpoint only for a linked booking", async () => {
  const requests = [];
  const module = { exports: {} };
  const source = fs.readFileSync(
    path.join(root, "features/job-cards/api/job-card.api.ts"),
    "utf8",
  );
  vm.runInNewContext(
    ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2020,
      },
    }).outputText,
    {
      module,
      exports: module.exports,
      URLSearchParams,
      require: (name) =>
        name.endsWith("apiClient")
          ? {
              apiPost: async (url, body) => {
                requests.push({ url, body });
                return { jobCard: { id: "created-job" } };
              },
            }
          : {
              API_ROUTES: {
                service: { jobCards: { base: "/service/job-cards" } },
              },
            },
    },
  );
  assert.equal(
    (
      await module.exports.createJobCardRequest({
        appointmentId: "saved-booking",
        vehicleId: "vehicle",
        serviceId: "",
      })
    ).id,
    "created-job",
  );
  await module.exports.createJobCardRequest({
    appointmentId: "",
    vehicleId: "vehicle",
  });
  assert.equal(requests[0].url, "/service/appointments/saved-booking/convert");
  assert.equal(requests[0].body.serviceId, undefined);
  assert.equal(requests[1].url, "/service/job-cards");
});

test("legacy terminal booking spellings stay read-only", () => {
  for (const status of [
    "CANCELLED",
    "canceled",
    " cancelled ",
    "COMPLETED",
    "closed",
    "NO_SHOW",
    "no-show",
  ]) {
    assert.equal(
      logic.canEditBooking({ status, bookingStatus: "BOOKED" }),
      false,
    );
  }
  assert.equal(
    logic.canEditBooking({ status: "Checked In", bookingStatus: "BOOKED" }),
    true,
  );
});

test("detailed booking edits preserve saved codes, decimal amounts and request identity", () => {
  const appointment = {
    id: "booking",
    requests: [
      {
        id: "stored",
        complaintCodeId: "code",
        defectCode: "DEFECT",
        description: "Inspect brakes",
        estimatedParts: "0.10",
        estimatedOil: "0.20",
        estimatedLabour: "12.35",
      },
    ],
  };
  const extra = booking.bookingExtras(appointment);
  assert.ok(Array.isArray(extra.requests));
  const payload = booking.bookingRequestPayload(extra.requests);
  assert.equal(payload[0].spare, 0.1);
  assert.equal(payload[0].oil, 0.2);
  assert.equal(payload[0].labour, 12.35);
  assert.equal(payload[0].complaintCodeId, "code");
  assert.equal(payload[0].defectCode, "DEFECT");
  assert.equal(Object.hasOwn(payload[0], "id"), false);
  assert.equal(
    booking.bookingRequestsEqual(
      extra.requests,
      booking.bookingExtras(appointment).requests,
    ),
    true,
  );
  const edited = extra.requests.map((row) => ({
    ...row,
    description: "Updated request",
  }));
  assert.equal(booking.bookingRequestsEqual(edited, extra.requests), false);
  assert.equal(booking.bookingRequestPayload(edited)[0].labour, 12.35);
  assert.equal(booking.bookingRequestsValid(edited), true);
  assert.equal(booking.bookingRequestsValid([]), false);
  assert.equal(booking.bookingRequestsValid("  "), false);
  assert.equal(booking.bookingRequestsValid("Inspect brakes"), true);
  assert.equal(
    booking.bookingRequestsEqual("Inspect brakes", [
      {
        description: "Inspect brakes",
        complaintCodeId: "",
        spare: 0,
        oil: 0,
        labour: 0,
      },
    ]),
    true,
  );
});

test("slip totals print with labels in a fixed order and money flagged", () => {
  const rows = logic.slipTotals({ totalAmount: 250.5, numberOfItems: 2, netQuantityIssued: 3, internalCode: 7 });
  assert.deepEqual(
    JSON.parse(JSON.stringify(rows.map((row) => [row.label, row.value, row.money]))),
    [
      ["Number of items", 2, false],
      ["Net quantity issued", 3, false],
      ["Total amount", 250.5, true],
    ],
  );
  assert.equal(logic.slipTotals(undefined).length, 0);
  assert.equal(logic.serviceDocumentLabel(null), "Not provided");
  assert.equal(logic.serviceDocumentLabel("goodwill"), "Goodwill");
});

// Values built inside the vm sandbox have their own Array prototype.
const plain = (value) => JSON.parse(JSON.stringify(value));

test("checking a booked vehicle in opens its job card from the booking without consent or promised delivery", () => {
  const appointment = {
    id: "booking",
    customerId: "customer",
    vehicleId: "vehicle",
    serviceTypeId: "type",
    serviceId: null,
    branch: { id: "branch", name: "Main Branch" },
    requests: [
      { id: "r1", description: "Engine knocking", defectCode: "DM-EN01", complaintCodeId: "code", estimatedParts: "10.50", estimatedOil: "0", estimatedLabour: "2" },
      { id: "r2", description: "Service", defectCode: null, complaintCodeId: null, estimatedParts: 0, estimatedOil: 0, estimatedLabour: 0 },
    ],
  };
  const arrival = { mileage: 5200, serviceAdvisorId: "advisor", warrantyAcknowledged: true, acknowledgedCampaignIds: ["c1"] };
  const payload = JSON.parse(JSON.stringify(booking.bookingCheckInPayload(appointment, arrival)));
  assert.deepEqual(payload, {
    appointmentId: "booking",
    customerId: "customer",
    vehicleId: "vehicle",
    branchName: "Main Branch",
    serviceTypeId: "type",
    serviceAdvisorId: "advisor",
    mileage: 5200,
    warrantyAcknowledged: true,
    acknowledgedCampaignIds: ["c1"],
    complaints: [
      { description: "Engine knocking", defectCode: "DM-EN01", complaintCodeId: "code", spare: 10.5, oil: 0, labour: 2 },
      { description: "Service", spare: 0, oil: 0, labour: 0 },
    ],
    description: "Engine knocking; Service",
  });
  assert.equal("promisedAt" in payload, false);
  assert.equal("openingConsent" in payload, false);
  assert.deepEqual(plain(booking.bookingCheckInGaps(appointment, arrival)), []);
});

test("check-in asks only for what the booking is missing, and an odometer replacement needs a reason", () => {
  const bare = { id: "b", customerId: "c", vehicleId: "v", serviceTypeId: null, requests: [] };
  assert.deepEqual(plain(booking.bookingCheckInGaps(bare, {})), [
    "Choose the workshop service type",
    "Enter the customer request",
    "Choose the service advisor receiving the vehicle",
    "Enter the current mileage",
  ]);
  const arrival = { mileage: 90, serviceAdvisorId: "a", serviceTypeId: "t", request: " Brake noise ", odometerReplaced: true, odometerReplacedReason: " " };
  assert.deepEqual(plain(booking.bookingCheckInGaps(bare, arrival)), ["Enter the reason for the odometer replacement"]);
  const payload = booking.bookingCheckInPayload(bare, { ...arrival, odometerReplacedReason: " Cluster changed ", warrantyAcknowledged: false, acknowledgedCampaignIds: [] });
  assert.equal(payload.serviceTypeId, "t");
  assert.equal(payload.odometerReplacedReason, "Cluster changed");
  assert.deepEqual(JSON.parse(JSON.stringify(payload.complaints)), [{ description: "Brake noise" }]);
  assert.equal(payload.description, "Brake noise");
});

test("one booking address opens the booking on the list, and only an open booking without a job can be checked in", () => {
  const actions = load("features/appointments/lib/booking-actions.ts");
  assert.equal(actions.bookingHref("a b"), "/appointments?booking=a%20b");
  const all = () => true;
  const open = { bookingStatus: "BOOKED", status: "Pending", jobCards: [] };
  assert.equal(actions.canCheckInBooking(open, all), true);
  assert.equal(actions.canCheckInBooking({ ...open, bookingStatus: undefined }, all), true);
  assert.equal(actions.canCheckInBooking({ ...open, jobCards: [{ id: "job" }] }, all), false);
  for (const bookingStatus of ["CONVERTED", "CANCELLED", "NO_SHOW"]) assert.equal(actions.canCheckInBooking({ ...open, bookingStatus }, all), false);
  for (const status of ["Completed", "Cancelled"]) assert.equal(actions.canCheckInBooking({ ...open, status }, all), false);
  assert.equal(actions.canCheckInBooking(open, (permission) => permission !== "jobcard:create"), false);
  assert.equal(actions.canCheckInBooking(open, (permission) => permission !== "appointment:update"), false);
});

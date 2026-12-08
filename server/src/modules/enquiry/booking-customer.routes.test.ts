import express from "express";
import { randomUUID } from "crypto";
import type { Server } from "http";
import type { AddressInfo } from "net";
import prisma from "../../prisma/client";
import router from "./booking-customer.routes";

jest.mock("../../prisma/client", () => ({
  __esModule: true,
  default: { customer: { findFirst: jest.fn() } },
}));

const id = randomUUID();
const findCustomer = jest.mocked(prisma.customer.findFirst);
const email = "booking@example.test";
const customerId = "A000001";
const contact = {
  firstName: "Synthetic",
  lastName: "Customer",
  email,
  phoneNumber: "08012345678",
};
const match = {
  id,
  customerId,
  firstName: contact.firstName,
  lastName: contact.lastName,
};
const eligible = {
  mergedIntoId: null,
  partyStatus: "CUSTOMER",
  OR: [{ account: null }, { account: { isActive: true } }],
  code: { equals: customerId, mode: "insensitive" },
  email,
};
let server: Server;
let base: string;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use("/api/enquiries", router);
  server = await new Promise<Server>((resolve) => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/enquiries/booking-customers`;
});

afterAll(
  () =>
    new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    ),
);
beforeEach(() => jest.resetAllMocks());

const request = (path: string, body: unknown = { customerId, email }) =>
  fetch(base + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

it("returns one exact match to a guest and keeps contact details out of the result", async () => {
  findCustomer.mockResolvedValue({
    ...contact,
    id,
    code: customerId,
  } as Awaited<ReturnType<typeof findCustomer>>);
  const response = await request("/search", {
    customerId: " a000001 ",
    email: " BOOKING@example.test ",
  });
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual({
    status: "success",
    statusCode: 200,
    data: [match],
  });
  expect(findCustomer).toHaveBeenCalledWith({
    where: eligible,
    select: { id: true, code: true, firstName: true, lastName: true },
  });
});

it("returns the same empty list for an unmatched code or email and rejects invalid input", async () => {
  findCustomer.mockResolvedValue(null);
  expect(
    await (await request("/search", { customerId: "A000", email })).json(),
  ).toMatchObject({ data: [] });
  expect(
    await (
      await request("/search", { customerId, email: "other@example.test" })
    ).json(),
  ).toMatchObject({ data: [] });
  for (const invalid of [
    { customerId },
    { customerId: "A", email },
    { customerId: "A%B", email },
    { customerId, email: "invalid" },
  ]) {
    expect((await request("/search", invalid)).status).toBe(400);
  }
  expect(findCustomer).toHaveBeenCalledTimes(2);
});

it("only returns booking contact and linked vehicle details when the exact code and email still match", async () => {
  const vehicle = {
    registrationNumber: "ABC 123 DE",
    make: null,
    model: null,
    year: null,
    vin: "KN123456789012345",
    customMake: "Kia",
    customModel: "Rio",
    manufactureYear: 2020,
  };
  findCustomer
    .mockResolvedValueOnce({
      ...contact,
      vehicles: [vehicle, { ...vehicle, registrationNumber: " " }],
    } as unknown as Awaited<ReturnType<typeof findCustomer>>)
    .mockResolvedValueOnce(null);
  expect(await (await request(`/${id}`)).json()).toEqual({
    status: "success",
    statusCode: 200,
    data: {
      ...contact,
      vehicles: [
        {
          registrationNumber: "ABC 123 DE",
          make: "Kia",
          model: "Rio",
          year: 2020,
          vin: vehicle.vin,
        },
      ],
    },
  });
  expect(findCustomer).toHaveBeenCalledWith({
    where: { id, ...eligible },
    select: {
      firstName: true,
      lastName: true,
      email: true,
      phoneNumber: true,
      vehicles: {
        where: { registrationNumber: { not: null, notIn: [""] } },
        orderBy: { registrationNumber: "asc" },
        select: {
          registrationNumber: true,
          make: true,
          model: true,
          year: true,
          vin: true,
          customMake: true,
          customModel: true,
          manufactureYear: true,
        },
      },
    },
  });
  expect(await (await request(`/${randomUUID()}`)).json()).toMatchObject({
    data: null,
  });
});

it("limits repeated guest requests from the same IP", async () => {
  findCustomer.mockResolvedValue(null);
  let limited: Response | undefined;
  for (let attempt = 0; attempt <= 20; attempt++) {
    const response = await request("/search");
    if (response.status === 429) {
      limited = response;
      break;
    }
  }
  expect(limited?.status).toBe(429);
  expect(limited?.headers.get("retry-after")).toBeTruthy();
});

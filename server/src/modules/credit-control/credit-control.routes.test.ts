import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";
import { ROLE_PERMISSIONS, ROLES } from "../../shared/constants/roles";
import creditControlRouter from "./credit-control.routes";

jest.mock("../../middleware/authMiddleware", () => ({
  authMiddleware(req: express.Request, _res: express.Response, next: express.NextFunction) {
    const role = req.get("x-test-role") as keyof typeof ROLE_PERMISSIONS;
    req.user = { userId: "staff", email: "staff@example.test", branchId: "branch", role, permissions: ROLE_PERMISSIONS[role] };
    next();
  },
}));

jest.mock("../../prisma/client", () => ({
  __esModule: true,
  default: { $queryRaw: jest.fn().mockResolvedValue([]) },
}));

const id = "00000000-0000-4000-8000-000000000001";
let server: Server;
let base: string;

beforeAll(async () => {
  const app = express();
  app.use(express.json(), creditControlRouter);
  app.use((error: { statusCode?: number }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.sendStatus(error.statusCode ?? 500);
  });
  server = await new Promise<Server>(resolve => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => new Promise<void>((resolve, reject) => {
  server.close(error => error ? reject(error) : resolve());
}));

it("allows Credit Officer to open all Credit Control views", async () => {
  for (const path of ["/checks", "/customers", "/requests", "/customers/export"]) {
    expect((await fetch(base + path, { headers: { "x-test-role": ROLES.CREDIT_CONTROL } })).status).toBe(200);
  }
});

it.each(["/checks", "/customers", "/requests"])("denies an Admin to view %s", async path => {
  const result = await fetch(base + path, { headers: { "x-test-role": ROLES.ADMIN } });
  expect(result.status).toBe(403);
});

it.each([
  ["/customers/export", undefined],
  ["/requests", { kind: "SIGNED_MOU", customerId: id, amount: 100, reason: "Terms" }],
  [`/requests/${id}/decision`, { status: "APPROVED", comment: "Approve" }],
])("denies an Admin access to %s", async (path, body) => {
  const result = await fetch(base + path, {
    method: body ? "POST" : "GET",
    headers: { "x-test-role": ROLES.ADMIN, "content-type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  expect(result.status).toBe(403);
});

it.each([ROLES.VP, ROLES.ACCOUNTANT, ROLES.SERVICE_ADVISOR])("denies %s access to the customer list", async role => {
  expect((await fetch(base + "/customers", { headers: { "x-test-role": role } })).status).toBe(403);
});

it.each([ROLES.ADMIN, ROLES.SUPER_ADMIN, ROLES.VP, ROLES.CCU_OFFICER])("denies %s access to ageing and uploads", async role => {
  const headers = { "x-test-role": role, "content-type": "application/json" };
  expect((await fetch(base + "/ageing?asOf=2026-10-31", { headers })).status).toBe(403);
  const body = JSON.stringify({ customerId: id, type: "MOU", mimeType: "application/pdf", fileName: "terms.pdf", contentBase64: "JVBERi0=" });
  expect((await fetch(base + "/documents", { method: "POST", headers, body })).status).toBe(403);
});

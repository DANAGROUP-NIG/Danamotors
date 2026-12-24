import { Prisma } from "@prisma/client";
import { ROLES, ROLE_PERMISSIONS, PERMISSIONS } from "../../shared/constants/roles";
import { ageBills } from "./ageing";
import { validateFile } from "./document-storage";
import { creditSplit } from "./credit-policy";
import { decideCreditRequest } from "./credit-requests.service";

it("keeps final authority with VP and requires a remark on either outcome", async () => {
  expect(Object.entries(ROLE_PERMISSIONS).filter(([, permissions]) => permissions.includes(PERMISSIONS.CREDIT_CONTROL_REQUEST_APPROVE)).map(([role]) => role)).toEqual(["VP"]);
  for (const target of ["APPROVED", "DECLINED"] as const) {
    await expect(decideCreditRequest("id", target, "ok", { userId: "a", role: ROLES.ADMIN })).rejects.toMatchObject({ statusCode: 403 });
    await expect(decideCreditRequest("id", target, " ", { userId: "v", role: ROLES.VP })).rejects.toMatchObject({ statusCode: 400 });
  }
});

it("splits precisely without drawing more than available", () => {
  const split = creditSplit("190.35", "20.20");
  expect(split.cashPortion.toFixed(2)).toBe("170.15");
  expect(split.creditPortion.toFixed(2)).toBe("20.20");
  expect(creditSplit(90, 100).cashPortion.isZero()).toBe(true);
});

it("validates the decoded size and signature of each file", () => {
  const file = { type: "MOU", fileName: "terms.pdf", mimeType: "application/pdf", contentBase64: "" };
  const bytes = Buffer.alloc(2097152);
  bytes.write("%PDF-");
  file.contentBase64 = bytes.toString("base64");
  expect(validateFile(file)).toBe(bytes.length);
  expect(() => validateFile({ ...file, mimeType: "image/png" })).toThrow();
  expect(() => validateFile({ ...file, contentBase64: Buffer.concat([bytes, Buffer.alloc(1)]).toString("base64") })).toThrow();
});

it("ages each bill independently and excludes future and settled bills", () => {
  const report = ageBills([-1, 0, 30, 31, 61, 91, 121, 181, 241, 366].map(age => ({
    customerId: "1", companyName: "Test", age, remaining: new Prisma.Decimal("1.11"), oneTime: age === 31,
  })));
  expect(report.rows[0].values).toEqual([9.99, 2.22, ...Array(7).fill(1.11)]);
  expect(report.rows[0].oneTime).toBe(true);
  expect(report.totals).toEqual(report.rows[0].values);
});

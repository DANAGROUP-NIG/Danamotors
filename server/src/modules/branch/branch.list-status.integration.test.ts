/**
 * Branch list status against a real database: dropdowns get active branches only (the default), the Branches page
 * can ask for inactive or all branches to manage them. Skipped unless TEST_DATABASE_URL points at a migrated database.
 */
import type { PrismaClient } from "@prisma/client";
import type { BranchService as ServiceType } from "./branch.service";

const TEST_DB = process.env.TEST_DATABASE_URL;
const describeDb = TEST_DB ? describe : describe.skip;

jest.setTimeout(60_000);

describeDb("Branch list: active, inactive, all (database)", () => {
  let prisma: PrismaClient;
  let branches: ServiceType;
  const run = `${Date.now()}${Math.floor(Math.random() * 1000)}`.slice(-9);

  beforeAll(() => {
    process.env.DATABASE_URL = TEST_DB;
    prisma = require("../../prisma/client").default;
    branches = new (require("./branch.service").BranchService)();
  });

  afterAll(async () => {
    await prisma?.branch.deleteMany({ where: { name: { startsWith: `ls-${run}` } } });
    await prisma?.$disconnect();
  });

  it("shows only active branches unless asked for inactive or all", async () => {
    await prisma.branch.create({ data: { name: `ls-${run}-open`, isActive: true } });
    await prisma.branch.create({ data: { name: `ls-${run}-closed`, isActive: false } });
    const names = async (status?: "active" | "inactive" | "all") =>
      (await branches.listBranches({ page: 1, limit: 100, search: `ls-${run}`, status })).branches.map((b) => b.name).sort();

    expect(await names()).toEqual([`ls-${run}-open`]);
    expect(await names("active")).toEqual([`ls-${run}-open`]);
    expect(await names("inactive")).toEqual([`ls-${run}-closed`]);
    expect(await names("all")).toEqual([`ls-${run}-closed`, `ls-${run}-open`]);
  });
});

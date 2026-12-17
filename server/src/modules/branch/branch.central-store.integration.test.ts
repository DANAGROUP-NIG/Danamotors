/**
 * The central store (CPD) flag against a real database: one branch can be ticked, a second is refused
 * by the service and by the partial unique index, and unticking frees the flag for another branch.
 * Skipped unless TEST_DATABASE_URL points at a separate, migrated database.
 *
 *   TEST_DATABASE_URL=postgresql://postgres:postgres@localhost:5432/danamotors_test npx jest branch.central-store
 */
import type { PrismaClient } from "@prisma/client";
import type { BranchService as ServiceType } from "./branch.service";

const TEST_DB = process.env.TEST_DATABASE_URL;
const describeDb = TEST_DB ? describe : describe.skip;

jest.setTimeout(60_000);

describeDb("Branch central store flag (database)", () => {
  let prisma: PrismaClient;
  let branches: ServiceType;
  const run = `${Date.now()}${Math.floor(Math.random() * 1000)}`.slice(-9);
  let cpd: { id: string };
  let kp: { id: string };
  // The test database may already have a central store; it is unticked for the test and restored after.
  let previous: { id: string } | null = null;

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB;
    prisma = require("../../prisma/client").default;
    branches = new (require("./branch.service").BranchService)();

    previous = await prisma.branch.findFirst({ where: { isCentralStore: true }, select: { id: true } });
    if (previous) await prisma.branch.update({ where: { id: previous.id }, data: { isCentralStore: false } });
    cpd = await prisma.branch.create({ data: { name: `CPD CS ${run}` } });
    kp = await prisma.branch.create({ data: { name: `Kia Plaza CS ${run}` } });
  });

  afterAll(async () => {
    await prisma.branch.deleteMany({ where: { id: { in: [cpd.id, kp.id] } } });
    if (previous) await prisma.branch.update({ where: { id: previous.id }, data: { isCentralStore: true } });
    await prisma.$disconnect();
  });

  it("ticks one branch as the central store and shows it on the branch", async () => {
    const updated = await branches.updateBranch(cpd.id, { isCentralStore: true });
    expect(updated.isCentralStore).toBe(true);
    expect((await branches.getBranch(cpd.id)).isCentralStore).toBe(true);
    // Saving the central store again (e.g. another field edited) is not a clash with itself.
    await expect(branches.updateBranch(cpd.id, { isCentralStore: true, city: "Lagos" })).resolves.toMatchObject({ isCentralStore: true });
  });

  it("refuses a second central store, naming the current one", async () => {
    await expect(branches.updateBranch(kp.id, { isCentralStore: true })).rejects.toThrow(`CPD CS ${run} is already the central store`);
    // The database index holds even if the service check is bypassed.
    await expect(prisma.branch.update({ where: { id: kp.id }, data: { isCentralStore: true } })).rejects.toThrow();
  });

  it("lets another branch take the flag once the current one is unticked", async () => {
    await branches.updateBranch(cpd.id, { isCentralStore: false });
    await expect(branches.updateBranch(kp.id, { isCentralStore: true })).resolves.toMatchObject({ isCentralStore: true });
    await branches.updateBranch(kp.id, { isCentralStore: false });
  });
});

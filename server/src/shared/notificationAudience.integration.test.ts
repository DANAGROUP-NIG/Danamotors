/**
 * Who notifications go to, against a real database. Skipped unless TEST_DATABASE_URL is set.
 */
import type { PrismaClient } from "@prisma/client";

const TEST_DB = process.env.TEST_DATABASE_URL;
const describeDb = TEST_DB ? describe : describe.skip;

jest.setTimeout(60_000);

describeDb("notification audience (database)", () => {
  let prisma: PrismaClient;
  let audience: typeof import("./notificationAudience");
  const run = `${Date.now()}${Math.floor(Math.random() * 1000)}`.slice(-9);
  const u: Record<string, string> = {};
  let branchA: string;
  let branchB: string;

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB;
    prisma = require("../prisma/client").default;
    audience = require("./notificationAudience");

    const permission = (name: string) => prisma.permission.upsert({ where: { name }, update: {}, create: { name } });
    const role = async (name: string, permissions: string[]) => {
      const r = await prisma.role.upsert({ where: { name }, update: {}, create: { name } });
      for (const name of permissions) {
        const p = await permission(name);
        await prisma.rolePermission.upsert({
          where: { roleId_permissionId: { roleId: r.id, permissionId: p.id } },
          update: {},
          create: { roleId: r.id, permissionId: p.id },
        });
      }
      return r.id;
    };
    // Custom roles so the test does not depend on what other tests gave the built-in ones.
    const dispatcher = await role(`Dispatcher${run}`, ["transfer:dispatch"]);
    const clerk = await role(`Clerk${run}`, ["transfer:read"]);
    const general = await role(`GeneralDispatcher${run}`, ["transfer:dispatch", "inventory:cross-branch"]);
    const superAdmin = await role("SuperAdmin", []);
    const storeOfficer = await role("StoreOfficer", []);
    const gsm = await role("GeneralStoreManager", []);
    const admin = await role("Admin", []);

    branchA = (await prisma.branch.create({ data: { name: `Audience A ${run}` } })).id;
    branchB = (await prisma.branch.create({ data: { name: `Audience B ${run}` } })).id;
    const user = async (label: string, roleId: string, branchId: string | null, isActive = true) =>
      (u[label] = (
        await prisma.user.create({
          data: { email: `${label}.${run}@aud.test`, passwordHash: "x", firstName: label, lastName: "T", roleId, branchId, isActive },
        })
      ).id);
    await user("dispatcherA", dispatcher, branchA);
    await user("dispatcherB", dispatcher, branchB);
    await user("deniedA", dispatcher, branchA);
    await user("inactiveA", dispatcher, branchA, false);
    await user("clerkA", clerk, branchA);
    await user("grantedClerkA", clerk, branchA);
    await user("general", general, branchB);
    await user("superAdmin", superAdmin, branchA);
    await user("storeOfficerA", storeOfficer, branchA);
    await user("storeOfficerB", storeOfficer, branchB);
    await user("gsm", gsm, null);
    await user("adminA", admin, branchA);

    const dispatch = await permission("transfer:dispatch");
    await prisma.userPermission.createMany({
      data: [
        { userId: u.deniedA, permissionId: dispatch.id, effect: "DENY" },
        { userId: u.grantedClerkA, permissionId: dispatch.id, effect: "GRANT" },
      ],
    });
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  // This test's users, less the general store manager, whose built-in role other tests may have given rights.
  const mine = (ids: string[]) => ids.filter((id) => Object.values(u).includes(id) && id !== u.gsm).sort();
  const named = (...labels: string[]) => labels.map((l) => u[l]).sort();

  it("tells the branch's permission holders, honouring per-user grants and denials", async () => {
    const ids = await audience.usersForAudiences([{ permission: "transfer:dispatch", branchId: branchA }]);
    expect(mine(ids)).toEqual(named("dispatcherA", "grantedClerkA"));
  });

  it("adds cross-branch holders only when asked, and never super admins", async () => {
    const ids = await audience.usersForAudiences([{ permission: "transfer:dispatch", branchId: branchA, crossBranch: true }]);
    expect(mine(ids)).toEqual(named("dispatcherA", "grantedClerkA", "general"));
    const onlyGeneral = await audience.usersForAudiences([{ permission: "transfer:dispatch", crossBranch: true }]);
    expect(mine(onlyGeneral)).toEqual(named("general"));
  });

  it("sends minimum-stock alerts to store staff only", async () => {
    const ids = await audience.storeStaffIds(branchA);
    expect(ids).toContain(u.gsm);
    expect(mine(ids)).toEqual(named("storeOfficerA"));
  });
});

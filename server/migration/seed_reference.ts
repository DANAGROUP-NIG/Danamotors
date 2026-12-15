/**
 * Reference data the live server is seeded with (no demo branches, staff, customers or stock):
 * roles and permissions, workshop masters
 * and the Kia vehicle catalogue. The warranty seed is left out: it also creates a demo vehicle and campaign.
 */
import { PrismaClient } from "@prisma/client";
import seedPermissionsAndRoles from "../prisma/seed/roles";
import seedWorkshop from "../prisma/seed/workshop";
import { seedKiaCatalog } from "../prisma/seed/vehicle-catalog";
import { migrationTarget } from "./target";

migrationTarget(); // the simulation database, or a target confirmed in MIGRATION_CONFIRM_TARGET
const prisma = new PrismaClient();
(async () => {
  await seedPermissionsAndRoles(prisma);
  await seedWorkshop(prisma);
  await seedKiaCatalog(prisma);

  console.log("Reference seed done");
})().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => prisma.$disconnect());

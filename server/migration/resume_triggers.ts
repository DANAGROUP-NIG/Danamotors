/**
 * Switches the audit-log and job-card notification triggers back on (target.ts). load.ts does this itself when it
 * ends; run.ps1 runs this afterwards as well, so they are back on even if the load was killed part-way.
 */
import { PrismaClient } from "@prisma/client";
import { migrationTarget, resumeSideEffectTriggers } from "./target";

migrationTarget();
const prisma = new PrismaClient();
resumeSideEffectTriggers(prisma)
  .then(() => console.log("Audit-log and notification triggers are on"))
  .catch((e) => { console.error(e); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());

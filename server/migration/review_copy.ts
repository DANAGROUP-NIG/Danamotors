/**
 * Copies a finished simulation (danamotors_migration_sim) to danamotors_migration_review, the database people review
 * in the app. Test runs rebuild the simulation; the review copy changes only when run.ps1 finishes a full run.
 *
 * The copy is made under a new name first and swapped in at the end, so a failed copy leaves the old review copy as
 * it was. Postgres copies a database only while nothing is connected to it, so connections to the simulation are
 * closed first (and again if something reconnects, e.g. an API pointed at it).
 *
 * DATABASE_URL must point at the server's "postgres" maintenance database (run.ps1 sets it).
 */
import { PrismaClient } from "@prisma/client";
import { SIM_DB } from "./target";

export const REVIEW_DB = "danamotors_migration_review";
const NEXT = `${REVIEW_DB}_next`;

const prisma = new PrismaClient();
const closeConnections = (db: string) =>
  prisma.$executeRawUnsafe(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${db}' AND pid <> pg_backend_pid()`);

(async () => {
  await prisma.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${NEXT} WITH (FORCE)`);
  for (let attempt = 1; ; attempt++) {
    await closeConnections(SIM_DB);
    try {
      await prisma.$executeRawUnsafe(`CREATE DATABASE ${NEXT} TEMPLATE ${SIM_DB}`);
      break;
    } catch (e) {
      if (attempt >= 10 || !/being accessed by other users/i.test(String(e))) throw e;
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  // Swap: whoever is connected to the old review copy (an API, a SQL client) is disconnected here.
  await prisma.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${REVIEW_DB} WITH (FORCE)`);
  await prisma.$executeRawUnsafe(`ALTER DATABASE ${NEXT} RENAME TO ${REVIEW_DB}`);
  console.log(`Review copy ready: ${REVIEW_DB}`);
})()
  .catch((e) => { console.error(e); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());

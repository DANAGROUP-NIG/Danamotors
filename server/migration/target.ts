/**
 * Which database the migration may write to (load.ts and seed_reference.ts check it before writing anything).
 *
 * - The simulation database (danamotors_migration_sim) and test copies named danamotors_migration_sim_<name>
 *   (e.g. _kp for a Kia Plaza-only run) are always allowed: run.ps1 drops and rebuilds them each run.
 * - The review copy (danamotors_migration_review) is never a target: only review_copy.ts writes it.
 * - Any other database (the go-live target) must be named a second time in MIGRATION_CONFIRM_TARGET, so a
 *   mistyped or leftover DATABASE_URL cannot load into it. load.ts also refuses a database that already holds data.
 *
 * Errors name only the database and host, never the whole URL: it carries the password.
 */
import { PrismaClient } from "@prisma/client";

export const SIM_DB = "danamotors_migration_sim";
/** Start of the database comment run.ps1 writes on the simulation once a load succeeds; review_copy.ts copies only that. */
export const FINISHED_MARK = "Migration run finished";
/** The simulation database or a test copy of it (danamotors_migration_sim_kp ...): rebuilt freely. */
export const isSimulationDb = (name: string) => name === SIM_DB || /^danamotors_migration_sim_[a-z0-9_]+$/.test(name);

export function migrationTarget(databaseUrl = process.env.DATABASE_URL ?? "") {
  let host: string, name: string;
  try {
    const url = new URL(databaseUrl);
    host = url.hostname;
    name = decodeURIComponent(url.pathname.replace(/^\//, ""));
  } catch {
    throw new Error("DATABASE_URL is missing or is not a postgresql:// URL");
  }
  if (!name) throw new Error(`DATABASE_URL names no database (host ${host})`);
  const simulation = isSimulationDb(name);
  if (!simulation && process.env.MIGRATION_CONFIRM_TARGET !== name)
    throw new Error(
      `Refusing to write to database "${name}" on ${host}. Only ${SIM_DB} (or a test copy ${SIM_DB}_<name>) is allowed without confirmation; ` +
        `to load into "${name}", set MIGRATION_CONFIRM_TARGET=${name} (run.ps1 -Target ... -ConfirmTarget ${name}).`,
    );
  return { host, name, simulation };
}

/** The migration loads into an empty database only: no branches, parts, customers, vehicles, staff or job cards. */
export async function assertEmptyTarget(prisma: PrismaClient, name: string) {
  const held = {
    branches: await prisma.branch.count(),
    parts: await prisma.sparePart.count(),
    customers: await prisma.customer.count(),
    vehicles: await prisma.vehicle.count(),
    employees: await prisma.employee.count(),
    "job cards": await prisma.jobCard.count(),
  };
  const found = Object.entries(held).filter(([, n]) => n > 0);
  if (found.length)
    throw new Error(
      `Database "${name}" already holds data (${found.map(([k, n]) => `${n} ${k}`).join(", ")}): the migration loads into an empty database only. ` +
        (isSimulationDb(name) ? "Use run.ps1, which rebuilds it." : "Check you have the right target; never load twice."),
    );
}

/**
 * Triggers that record app activity rather than enforce a rule: the audit log (ChangeLog) and the job-card
 * notification queue. A load is not app activity: left on, they wrote a ChangeLog row for every migrated master
 * record and queued a notification for every migrated job card, which the API would then deliver. The load
 * switches them off for its own duration and back on at the end. Business-rule triggers stay on.
 */
export const SIDE_EFFECT_TRIGGER_FUNCTIONS = ["change_log_capture", "change_log_role_permission", "change_log_user_permission", "capture_jobcard_notification"];

type TriggerRef = { tbl: string; name: string };

async function sideEffectTriggers(prisma: PrismaClient): Promise<TriggerRef[]> {
  return prisma.$queryRawUnsafe<TriggerRef[]>(
    `SELECT t.tgrelid::regclass::text AS tbl, t.tgname AS name
       FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
      WHERE NOT t.tgisinternal AND p.proname = ANY($1::text[])
      ORDER BY 1, 2`,
    SIDE_EFFECT_TRIGGER_FUNCTIONS,
  );
}

async function setTriggers(prisma: PrismaClient, list: TriggerRef[], enabled: boolean) {
  for (const t of list)
    await prisma.$executeRawUnsafe(`ALTER TABLE ${t.tbl} ${enabled ? "ENABLE" : "DISABLE"} TRIGGER "${t.name.replace(/"/g, '""')}"`);
}

/** Switches the side-effect triggers off; returns them, to switch back on with resumeSideEffectTriggers. */
export async function pauseSideEffectTriggers(prisma: PrismaClient) {
  const list = await sideEffectTriggers(prisma);
  await setTriggers(prisma, list, false);
  return list;
}

/** Switches the side-effect triggers back on (all of them, whatever state they were left in). */
export async function resumeSideEffectTriggers(prisma: PrismaClient) {
  await setTriggers(prisma, await sideEffectTriggers(prisma), true);
}

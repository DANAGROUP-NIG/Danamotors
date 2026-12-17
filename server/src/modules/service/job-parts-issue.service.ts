/**
 * The store's queue of parts to issue (client dry run, 2026-11-29). An approved estimate asks the
 * store for its parts (`JobPartsRequest`); the store issues them through the existing part issue
 * (`POST /inventory/issuances`), which checks the approved estimate, moves the stock and tells the
 * technician the parts are ready to collect. This lists what is still to issue at one branch.
 */
import prisma from "../../prisma/client";
import { outstandingParts, type OutstandingPart } from "./job-repair.logic";
import { loadParts } from "./job-repair.service";
import { workNotStarted } from "./job-stage.logic";

/** How many jobs the queue shows; the oldest requests come first. */
const QUEUE_LIMIT = 100;

export interface PartToIssue extends OutstandingPart {
  partNumber: string | null;
  /** On hand at the branch and not reserved for another document. */
  available: number;
  rack: string | null;
}

export interface JobPartsToIssue {
  id: string;
  jobNumber: string;
  stage: string;
  plate: string | null;
  vehicle: string | null;
  technician: string | null;
  /** The technician can collect now; false before release or while waiting for the supervisor's go-ahead. */
  workStarted: boolean;
  requestedAt: Date | null;
  parts: PartToIssue[];
}

/** The same queue for one job, for the store's issue panel on the job card. Null when nothing is left to issue. */
export async function jobPartsToIssue(jobCardId: string): Promise<{ job: JobPartsToIssue | null }> {
  const job = await prisma.jobCard.findUniqueOrThrow({ where: { id: jobCardId }, select: { branchId: true } });
  const { jobs } = await partsToIssue(job.branchId, jobCardId);
  return { job: jobs[0] ?? null };
}

export async function partsToIssue(branchId: string, jobCardId?: string): Promise<{ jobs: JobPartsToIssue[] }> {
  const jobs = await prisma.jobCard.findMany({
    where: { branchId, ...(jobCardId ? { id: jobCardId } : {}), stage: { notIn: ["CLOSED", "CANCELLED"] }, partsRequests: { some: { status: "SENT" } } },
    orderBy: { createdAt: "asc" },
    take: QUEUE_LIMIT,
    select: {
      id: true,
      jobNumber: true,
      stage: true,
      status: true,
      vehicle: { select: { registrationNumber: true, model: true, year: true } },
      technician: { select: { firstName: true, lastName: true } },
    },
  });

  const waiting: (Omit<JobPartsToIssue, "parts"> & { parts: OutstandingPart[] })[] = [];
  for (const job of jobs) {
    const { rows } = await loadParts(prisma, job.id);
    const parts = outstandingParts(rows);
    if (!parts.length) continue;
    const requested = rows.flatMap((row) => (row.requestedAt ? [row.requestedAt] : []));
    waiting.push({
      id: job.id,
      jobNumber: job.jobNumber,
      stage: job.stage,
      plate: job.vehicle?.registrationNumber ?? null,
      vehicle: job.vehicle ? [job.vehicle.model, job.vehicle.year].filter(Boolean).join(" ") || null : null,
      technician: job.technician ? `${job.technician.firstName} ${job.technician.lastName}`.trim() : null,
      workStarted: !workNotStarted(job.stage, job.status),
      requestedAt: requested.length ? new Date(Math.min(...requested.map((date) => date.getTime()))) : null,
      parts,
    });
  }

  const partIds = [...new Set(waiting.flatMap((job) => job.parts.map((part) => part.sparePartId)))];
  const [stock, catalogue] = partIds.length
    ? await Promise.all([
        prisma.inventoryStock.findMany({ where: { branchId, partId: { in: partIds } }, select: { partId: true, quantity: true, reservedQuantity: true, rackLocation: true } }),
        prisma.sparePart.findMany({ where: { id: { in: partIds } }, select: { id: true, partNumber: true, partFlag: true } }),
      ])
    : [[], []];
  const stockOf = new Map(stock.map((row) => [row.partId, row]));
  const numberOf = new Map(catalogue.map((row) => [row.id, row.partNumber]));
  // Source records share their main part's number; the flag (internal) tells them apart on screen.
  const flagOf = new Map(catalogue.map((row) => [row.id, row.partFlag]));

  return {
    jobs: waiting.map((job) => ({
      ...job,
      parts: job.parts.map((part) => {
        const row = stockOf.get(part.sparePartId);
        return {
          ...part,
          partNumber: numberOf.get(part.sparePartId) ?? null,
          partFlag: flagOf.get(part.sparePartId) ?? null,
          available: Math.max(0, (row?.quantity ?? 0) - (row?.reservedQuantity ?? 0)),
          rack: row?.rackLocation ?? null,
        };
      }),
    })),
  };
}

import { Prisma } from '@prisma/client';
import prisma from '../../prisma/client';
import { BadRequestError, NotFoundError } from '../../shared/errors/appError';
import { PartsReportService } from '../parts-report/partsReport.service';
import { reportColumns } from '../finance/party-report.controller';
import { PartyReportService } from '../finance/party-report.service';
import type { PartyReportInput } from '../finance/party-report.validation';
import { getBooksClosed } from './books-closed.service';

/**
 * Year-end snapshot (doc/books-closed.md). Legacy Year End froze the closing stock and party balances as next
 * year's openings (PARTBAL.opnstock/opnamt, PartyBalance). Here balances are always computed from
 * transactions, but auditors want the figures as they stood when the year was closed, so closing the books
 * is followed by a snapshot: Current Stock Balance at dealer rate and on FIFO, and Party Outstanding, all as
 * on the closed date. Only a closed date can be snapshotted, so the figures are final; a trigger refuses any
 * change or deletion of a snapshot.
 */

export interface SnapshotColumn { key: string; label: string }
export interface SnapshotSection {
  key: 'stock-dealer' | 'stock-fifo' | 'party-outstanding';
  title: string;
  columns: SnapshotColumn[];
  rows: Record<string, unknown>[];
  totals: Record<string, number>;
  truncated: boolean;
}

const parts = new PartsReportService();
const party = new PartyReportService();

/** Current Stock Balance as on the date, with a Branch column when it covers every branch. */
async function stockSection(date: string, branchId: string | undefined, basis: 'DEALER' | 'FIFO'): Promise<SnapshotSection> {
  const report = await parts.run('current-stock', { from: date, to: date, branchId, option: basis, full: true });
  const columns = report.columns.map((c) => ({ key: c.key, label: c.label }));
  return {
    key: basis === 'DEALER' ? 'stock-dealer' : 'stock-fifo',
    title: `Closing stock at ${basis === 'DEALER' ? 'dealer rate' : 'FIFO'}`,
    columns: branchId ? columns : [{ key: 'group', label: 'Branch' }, ...columns],
    rows: report.rows,
    totals: report.totals,
    truncated: report.truncated,
  };
}

/** Party Outstanding as on the date: every party's outstanding debits and unadjusted credits. */
async function partySection(date: string, branchId: string | undefined): Promise<SnapshotSection> {
  const input: PartyReportInput = {
    kind: 'outstanding', asOn: date, branchId, showCredit: 'true', order: 'name', partyStatus: 'ALL', side: 'DEBTORS', page: 1, pageSize: 25,
  };
  const rows: Record<string, unknown>[] = [];
  await party.stream(input, async (chunk) => {
    rows.push(...chunk);
  });
  const sum = (key: string) => rows.reduce((s, r) => s.plus(new Prisma.Decimal((r[key] as Prisma.Decimal.Value) ?? 0)), new Prisma.Decimal(0)).toNumber();
  return {
    key: 'party-outstanding',
    title: 'Party outstanding',
    columns: reportColumns(input).map(([key, label]) => ({ key, label })),
    rows,
    totals: { debits: sum('debits'), credits: sum('credits'), net: sum('net') },
    truncated: false,
  };
}

/**
 * Takes a snapshot as on `date` for every branch (no branchId) or one branch. The date must already be
 * closed for that scope, so nothing can change the figures afterwards.
 */
export async function takeSnapshot(actor: { userId: string }, date: string, branchId?: string) {
  const books = await getBooksClosed();
  const branch = branchId ? books.branches.find((b) => b.branchId === branchId) : undefined;
  if (branchId && !branch) throw new NotFoundError('Branch not found');
  const closed = branch ? branch.effective : books.closedUpTo;
  if (!closed || date > closed)
    throw new BadRequestError(`Close the books up to ${date} first: a year-end snapshot is only taken of a closed period`);

  const [dealer, fifo, outstanding, user] = await Promise.all([
    stockSection(date, branchId, 'DEALER'),
    stockSection(date, branchId, 'FIFO'),
    partySection(date, branchId),
    prisma.user.findUnique({ where: { id: actor.userId }, select: { firstName: true, lastName: true, email: true } }),
  ]);
  const sections: SnapshotSection[] = [dealer, fifo, outstanding];
  const takenByName = [user?.firstName, user?.lastName].filter(Boolean).join(' ') || user?.email || 'Unknown user';
  const snapshot = await prisma.$transaction(async (tx) => {
    const created = await tx.yearEndSnapshot.create({
      data: {
        closedUpTo: new Date(`${date}T00:00:00Z`),
        branchId: branch?.branchId ?? null,
        branchName: branch?.name ?? null,
        sections: JSON.parse(JSON.stringify(sections)) as Prisma.InputJsonValue,
        takenById: actor.userId,
        takenByName,
      },
      select: { id: true },
    });
    await tx.auditLog.create({
      data: {
        userId: actor.userId,
        action: 'YEAR_END_SNAPSHOT_TAKEN',
        details: JSON.stringify({ snapshotId: created.id, closedUpTo: date, scope: branch ? 'BRANCH' : 'COMPANY', branch: branch?.name ?? null }),
      },
    });
    return created;
  });
  return (await listSnapshots()).find((s) => s.id === snapshot.id)!;
}

type SnapshotSummary = {
  id: string;
  closedUpTo: string;
  branchId: string | null;
  branchName: string | null;
  takenByName: string;
  takenAt: Date;
  sections: { key: string; title: string; rowCount: number; totals: Record<string, number>; truncated: boolean }[];
};

/** Every snapshot, newest first, with each section's row count and totals (not its rows). */
export async function listSnapshots(): Promise<SnapshotSummary[]> {
  const rows = await prisma.$queryRaw<(Omit<SnapshotSummary, 'closedUpTo'> & { closedUpTo: Date })[]>`
    SELECT s.id, s."closedUpTo", s."branchId", s."branchName", s."takenByName", s."takenAt",
      (SELECT COALESCE(jsonb_agg(jsonb_build_object('key', e->'key', 'title', e->'title', 'rowCount', jsonb_array_length(e->'rows'),
              'totals', e->'totals', 'truncated', e->'truncated')), '[]'::jsonb) FROM jsonb_array_elements(s.sections) e) AS sections
    FROM "YearEndSnapshot" s ORDER BY s."closedUpTo" DESC, s."takenAt" DESC`;
  return rows.map((r) => ({ ...r, closedUpTo: r.closedUpTo.toISOString().slice(0, 10) }));
}

/** One snapshot with every row, for the download. */
export async function getSnapshot(id: string) {
  const s = await prisma.yearEndSnapshot.findUnique({ where: { id } });
  if (!s) throw new NotFoundError('Year-end snapshot not found');
  return { ...s, closedUpTo: s.closedUpTo.toISOString().slice(0, 10), sections: s.sections as unknown as SnapshotSection[] };
}

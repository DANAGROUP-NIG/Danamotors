import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import prisma from "../../prisma/client";
import { assertBranchOwnership, requireJobPartIssuer, requirePermission } from "../../middleware/authorize";
import { validateRequest } from "../../middleware/requestValidator";
import { PERMISSIONS } from "../../shared/constants/roles";
import { NotFoundError } from "../../shared/errors/appError";
import { jobPartsToIssue } from "./job-parts-issue.service";
import { answerQueryBody, applyOptionBody, askQueryBody, partAnswerBody, withdrawQueryBody } from "./job-parts-check.logic";
import { JobPartsCheckService } from "./job-parts-check.service";

/**
 * @openapi
 * /service/job-cards/{id}/parts-check:
 *   get:
 *     tags: [Job cards]
 *     summary: The store's parts check for one job
 *     description: Requires jobcard:read. Every part the technician asked for, with branch stock, alternates and other sources, the store's answers and who can act. Store staff answer with PUT /items/{itemId}; the workshop supervisor confirms with the stage actions.
 * /service/job-cards/{id}/parts-check/items/{itemId}:
 *   put:
 *     tags: [Job cards]
 *     summary: The store answers one part
 *     description: Requires partissuance:create, a store role and the job at the parts check. Body answer (IN_STOCK, PARTLY_IN_STOCK, ORDER_REQUIRED, NOT_AVAILABLE), expectedOn, note (required for NOT_AVAILABLE), quantity, replacement { sparePartId, reason ALTERNATE or PART_NUMBER } or restoreRequested.
 * /service/job-cards/{id}/parts-check/queries:
 *   get:
 *     tags: [Job cards]
 *     summary: Parts queries on the current estimate
 *     description: Requires jobcard:read. The advisor asks the store for other (cheaper) parts before the customer answers; the store offers parts; the advisor uses one on the estimate.
 *   post:
 *     tags: [Job cards]
 *     summary: Ask the store about parts on the estimate
 *     description: Requires jobcard:update. Body estimateId, lineIds, note, requestId. The store holds the job until it answers.
 */
const service = new JobPartsCheckService();
const actor = (req: Request) => ({ id: req.user!.userId, role: req.user!.role, permissions: req.user!.permissions });
const jobParams = z.object({ id: z.string().uuid("Open a job card from the list") });
const itemParams = jobParams.extend({ itemId: z.string().uuid("Reload the page and try again") });
const lineParams = jobParams.extend({ lineId: z.string().uuid("Reload the page and try again") });
const searchQuery = z.object({ q: z.string().trim().max(80, "Use at most 80 characters to search").default("") });

async function jobBranchAccess(req: Request, _res: Response, next: NextFunction) {
  try {
    jobParams.parse(req.params);
    const job = await prisma.jobCard.findUnique({ where: { id: req.params.id }, select: { branchId: true } });
    if (!job) throw new NotFoundError("Job card not found");
    assertBranchOwnership(req, job.branchId);
    next();
  } catch (error) {
    next(error);
  }
}

const handle =
  (run: (req: Request) => Promise<unknown>, message?: string) => async (req: Request, res: Response, next: NextFunction) => {
    try {
      res.json({ status: "success", statusCode: 200, ...(message && { message }), data: await run(req) });
    } catch (error) {
      next(error);
    }
  };

export const jobPartsCheckRoutes = Router({ mergeParams: true });
jobPartsCheckRoutes.use(requirePermission(PERMISSIONS.JOBCARD_READ), jobBranchAccess);

jobPartsCheckRoutes.get("/", validateRequest(z.object({ params: jobParams })), handle((req) => service.view(req.params.id, actor(req))));
jobPartsCheckRoutes.get(
  "/parts",
  requirePermission(PERMISSIONS.PARTISSUANCE_CREATE),
  validateRequest(z.object({ params: jobParams, query: searchQuery })),
  handle((req) => service.searchParts(req.params.id, searchQuery.parse(req.query).q)),
);
jobPartsCheckRoutes.put(
  "/items/:itemId",
  requirePermission(PERMISSIONS.PARTISSUANCE_CREATE),
  validateRequest(z.object({ params: itemParams, body: partAnswerBody })),
  handle((req) => service.answerItem(req.params.id, req.params.itemId, partAnswerBody.parse(req.body), actor(req)), "Part answer saved"),
);
// The store's issue panel on the job card: approved parts still to issue for this job.
jobPartsCheckRoutes.get(
  "/to-issue",
  requireJobPartIssuer,
  requirePermission(PERMISSIONS.PARTISSUANCE_CREATE),
  validateRequest(z.object({ params: jobParams })),
  handle((req) => jobPartsToIssue(req.params.id)),
);
jobPartsCheckRoutes.get("/queries", validateRequest(z.object({ params: jobParams })), handle((req) => service.queries(req.params.id, actor(req))));
jobPartsCheckRoutes.get(
  "/queries/lines/:lineId/suggestions",
  requirePermission(PERMISSIONS.PARTISSUANCE_CREATE),
  validateRequest(z.object({ params: lineParams })),
  handle((req) => service.querySuggestions(req.params.id, req.params.lineId)),
);
jobPartsCheckRoutes.post(
  "/queries",
  requirePermission(PERMISSIONS.JOBCARD_UPDATE),
  validateRequest(z.object({ params: jobParams, body: askQueryBody })),
  handle((req) => service.ask(req.params.id, askQueryBody.parse(req.body), actor(req)), "Parts query sent to the store"),
);
jobPartsCheckRoutes.post(
  "/queries/withdraw",
  requirePermission(PERMISSIONS.JOBCARD_UPDATE),
  validateRequest(z.object({ params: jobParams, body: withdrawQueryBody })),
  handle((req) => service.withdraw(req.params.id, withdrawQueryBody.parse(req.body), actor(req)), "Parts query withdrawn"),
);
jobPartsCheckRoutes.post(
  "/queries/answer",
  requirePermission(PERMISSIONS.PARTISSUANCE_CREATE),
  validateRequest(z.object({ params: jobParams, body: answerQueryBody })),
  handle((req) => service.answer(req.params.id, answerQueryBody.parse(req.body), actor(req)), "Answer sent to the service advisor"),
);
jobPartsCheckRoutes.post(
  "/queries/apply",
  requirePermission(PERMISSIONS.JOBCARD_UPDATE),
  validateRequest(z.object({ params: jobParams, body: applyOptionBody })),
  handle((req) => service.applyOption(req.params.id, applyOptionBody.parse(req.body), actor(req)), "Estimate updated with the store's part"),
);

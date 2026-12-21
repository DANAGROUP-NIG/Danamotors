import { ageing } from "./ageing";
import { creditDocuments } from "./document-storage";
import { creditControlBranch, listEstimateCreditChecks } from "./credit-check.service";
import prisma from "../../prisma/client";
import { BadRequestError } from "../../shared/errors/appError";
import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { authMiddleware } from "../../middleware/authMiddleware";
import { requireAnyPermission, requirePermission } from "../../middleware/authorize";
import { validateRequest } from "../../middleware/requestValidator";
import { PERMISSIONS } from "../../shared/constants/roles";

import { submitDraft, decideCreditRequest, getCreditDocument, listCreditRequests, raiseCreditRequest, requiredCreditDocuments } from "./credit-requests.service";
import { listCreditCustomers } from "./credit-customers.service";

const router = Router();
const decisionSchema = z.object({
  params: z.object({ id: z.string().uuid() }),
  query: z.object({}),
  body: z.object({ approve: z.boolean(), comment: z.string().trim().min(1).max(2000) }).strict(),
});

const checkListSchema = z.object({
  query: z.object({
    page: z.coerce.number().int().min(1).max(10000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(25),
  }),
  params: z.object({}),
});

router.get(
  "/checks",
  authMiddleware,
  requirePermission(PERMISSIONS.CREDIT_CONTROL_ONBOARD),
  validateRequest(checkListSchema),
  async (req, res, next) => {
    try {
      const { query } = checkListSchema.parse(req);
      const data = await listEstimateCreditChecks(req.user!, query.page, query.limit);
      res.json({ success: true, data });
    } catch (error) {
      next(error);
    }
  },
);

const creditCustomerListSchema = checkListSchema.extend({
  query: checkListSchema.shape.query.extend({
    creditType: z.enum(["SIGNED_MOU", "ONE_TIME_APPROVED"]).optional(),
  }),
});

const listCustomers: RequestHandler = async (req, res, next) => {
  try {
    const { query } = creditCustomerListSchema.parse(req);
    const data = await listCreditCustomers(req.user!, query);
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
};

router.get("/customers", authMiddleware, requirePermission(PERMISSIONS.CREDIT_CONTROL_VIEW),
  validateRequest(creditCustomerListSchema), listCustomers);
router.get("/customers/export", authMiddleware, requirePermission(PERMISSIONS.CREDIT_CONTROL_VIEW, PERMISSIONS.CREDIT_CONTROL_EXPORT),
  validateRequest(creditCustomerListSchema), listCustomers);

const upload = z.object({
  customerId: z.string().uuid(), type: z.string().trim().min(1).max(100),
  fileName: z.string().trim().min(1).max(200).regex(/^[^\\/\r\n]+$/),
  mimeType: z.enum(["application/pdf", "image/png", "image/jpeg"]), contentBase64: z.string().min(1),
}).strict();
router.post("/documents", authMiddleware, requirePermission(PERMISSIONS.CREDIT_DOCUMENT_UPLOAD),
  validateRequest(z.object({ body: upload })), async (req, res, next) => {
    try {
      const branchId = creditControlBranch(req.user!);
      const { customerId, ...file } = upload.parse(req.body);
      const customer = await prisma.customer.findFirst({ where: { id: customerId, branchId, mergedIntoId: null }, select: { type: true } });
      if (customer?.type !== "CORPORATE") throw new BadRequestError("Choose a corporate customer in your branch.");
      const id = await creditDocuments.save(prisma, customerId, req.user!.userId, file);
      res.status(201).json({ success: true, data: { id } });
    } catch (error) { next(error); }
  });

const reportSchema = z.object({ query: z.object({ asOf: z.string().date() }) });
router.get("/ageing", authMiddleware, requirePermission(PERMISSIONS.CREDIT_AGEING), validateRequest(reportSchema),
  async (req, res, next) => {
    try {
      const { query } = reportSchema.parse(req);
      res.json({ success: true, data: await ageing(req.user!, query.asOf) });
    } catch (error) { next(error); }
  });

router.post("/requests/:id/submit", authMiddleware, requirePermission(PERMISSIONS.CREDIT_CONTROL_ONBOARD),
  async (req, res, next) => {
    try {
      res.json({ success: true, data: await submitDraft(String(req.params.id), req.user!) });
    } catch (error) { next(error); }
  });

const baseRequest = z.object({
  customerId: z.string().uuid(),
  amount: z.number().positive().max(1e12),
  reason: z.string().trim().min(1).max(2000),
});
const newCreditRequest = z.object({
  params: z.object({}),
  query: z.object({}),
  body: z.discriminatedUnion("kind", [
    baseRequest.extend({
      kind: z.literal("ONE_TIME"),
      creditDays: z.number().int().min(10).max(15),
      jobCardId: z.string().uuid().optional(),
      estimateId: z.string().uuid().optional(),
    }).strict(),
    baseRequest.extend({
      kind: z.literal("SIGNED_MOU"),
      creditDays: z.number().int().min(0).max(3650).default(30),
      draft: z.boolean().optional(),
    }).strict(),
  ]),
});

router.get("/requests", authMiddleware, requireAnyPermission(PERMISSIONS.CREDIT_CONTROL_VIEW, PERMISSIONS.CREDIT_CONTROL_REQUEST_APPROVE), validateRequest(checkListSchema), async (req, res, next) => {
  try {
    const { query } = checkListSchema.parse(req);
    const data = await listCreditRequests(req.user!, query.page, query.limit);
    res.json({ success: true, data: { ...data, requiredCreditDocuments } });
  } catch (error) {
    next(error);
  }
});

router.post("/requests", authMiddleware, requireAnyPermission(PERMISSIONS.CREDIT_CONTROL_ONBOARD, PERMISSIONS.CREDIT_CONTROL_REQUEST_RAISE), validateRequest(newCreditRequest), async (req, res, next) => {
  try {
    const { body } = newCreditRequest.parse(req);
    requirePermission(body.kind === "SIGNED_MOU"
      ? PERMISSIONS.CREDIT_CONTROL_ONBOARD
      : PERMISSIONS.CREDIT_CONTROL_REQUEST_RAISE)(req, res, () => undefined);
    const data = await raiseCreditRequest(body, req.user!);
    res.status(201).json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

const requestDecisionSchema = decisionSchema.extend({
  body: z.object({
    status: z.enum(["UNDER_REVIEW", "RECOMMENDED", "NOT_RECOMMENDED", "APPROVED", "DECLINED"]),
    comment: z.string().trim().min(1).max(2000),
  }).strict(),
});

router.post(
  "/requests/:id/decision",
  authMiddleware,
  requireAnyPermission(PERMISSIONS.CREDIT_CONTROL_RECOMMEND, PERMISSIONS.CREDIT_CONTROL_REQUEST_APPROVE),
  validateRequest(requestDecisionSchema),
  async (req, res, next) => {
    try {
      const { params, body } = requestDecisionSchema.parse(req);
      requirePermission(body.status === "APPROVED" || body.status === "DECLINED"
        ? PERMISSIONS.CREDIT_CONTROL_REQUEST_APPROVE
        : PERMISSIONS.CREDIT_CONTROL_RECOMMEND)(req, res, () => undefined);
      const data = await decideCreditRequest(params.id, body.status, body.comment, req.user!);
      res.json({ success: true, data });
    } catch (error) {
      next(error);
    }
  },
);

router.get("/documents/:id", authMiddleware,
  requireAnyPermission(PERMISSIONS.CREDIT_CONTROL_VIEW, PERMISSIONS.CREDIT_CONTROL_REQUEST_APPROVE),
  async (req, res, next) => {
    try {
      const id = z.string().uuid().safeParse(req.params.id);
      if (!id.success) {
        res.sendStatus(404);
        return;
      }
      const file = await getCreditDocument(id.data, req.user!);
      res.attachment(file.fileName).type(file.mimeType)
        .set("Cache-Control", "private, no-store").set("X-Content-Type-Options", "nosniff").send(file.bytes);
    } catch (error) {
      next(error);
    }
  },
);

export default router;

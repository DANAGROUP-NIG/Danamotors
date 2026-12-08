import { NextFunction, Request, Response, Router } from "express";
import { authMiddleware } from "../../middleware/authMiddleware";
import { requireAnyPermission, requirePermission } from "../../middleware/authorize";
import { validateRequest } from "../../middleware/requestValidator";
import { PERMISSIONS } from "../../shared/constants/roles";
import { BankMasterService, createBankSchema, listBanksQuerySchema, updateBankSchema } from "./bank-master.service";

/**
 * @openapi
 * /finance/banks:
 *   get:
 *     tags: [Finance]
 *     summary: Receiving banks for receipts (active only) or, with includeInactive=true, every bank for the Receipt Register filter
 *     parameters:
 *       - { in: query, name: includeInactive, schema: { type: string, enum: ["true", "false"] } }
 *     responses:
 *       200: { description: Receiving banks }
 *   post:
 *     tags: [Finance]
 *     summary: Add a bank (legacy Bank Master). The code is generated from the first letter, e.g. Z0001
 *     description: >
 *       409 BANK_DUPLICATE when the same bank and account is already listed; 409 BANK_SIMILAR when the name
 *       matches an existing bank (send confirmSimilar=true to add a second account at that bank).
 *     responses:
 *       201: { description: Bank added }
 * /finance/banks/master:
 *   get:
 *     tags: [Finance]
 *     summary: Every bank with its receipt count and last use (Finance → Banks)
 *     responses:
 *       200: { description: Banks with usage }
 * /finance/banks/{id}:
 *   put:
 *     tags: [Finance]
 *     summary: Rename, change the account number, deactivate or reactivate a bank (banks are never deleted)
 *     responses:
 *       200: { description: Bank updated }
 */
const router = Router();
const service = new BankMasterService();
router.use(authMiddleware);

const wrap =
  (handler: (req: Request) => Promise<unknown>, status = 200) =>
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      res.status(status).json({ status: "success", statusCode: status, data: await handler(req) });
    } catch (error) {
      next(error);
    }
  };

const manage = requirePermission(PERMISSIONS.BANK_MANAGE);

router.get(
  "/",
  // Receiving banks: for receipts, and the Receipt Register's bank filter.
  requireAnyPermission(PERMISSIONS.RECEIPT_READ, PERMISSIONS.RECEIPT_REGISTER_READ, PERMISSIONS.FINANCE_REPORT_READ, PERMISSIONS.BANK_MANAGE),
  validateRequest(listBanksQuerySchema),
  wrap(async (req) => ({ banks: await service.list(req.query.includeInactive === "true") })),
);
router.get("/master", manage, wrap(async () => ({ banks: await service.listWithUsage() })));
router.post("/", manage, validateRequest(createBankSchema), wrap(async (req) => ({ bank: await service.create(req.body) }), 201));
router.put("/:id", manage, validateRequest(updateBankSchema), wrap(async (req) => ({ bank: await service.update(req.params.id, req.body) })));

export default router;

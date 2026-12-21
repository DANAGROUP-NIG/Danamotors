import {
  accountantCustomerReadScope,
  customerBranchScope,
} from "./customer-read-scope";
import {
  duplicateGroups,
  duplicateGroupsQuery,
  mergeBatchSchema,
  mergeHistory,
  mergeKeepSchema,
} from "./customer-merge-extras";
import { listCustomerSchema } from "./customer.validation";
import { z } from "zod";
import { CustomerService } from "./customer.service";
import { ownBranchScope, requireRole } from "../../middleware/authorize";
import { ROLES } from "../../shared/constants/roles";
import { Router } from "express";
import { CustomerController } from "./customer.controller";
import { validateRequest } from "../../middleware/requestValidator";
import { authMiddleware } from "../../middleware/authMiddleware";
import { requirePermission } from "../../middleware/authorize";
import { PERMISSIONS } from "../../shared/constants/roles";
import {
  createCustomerSchema,
  updateCustomerSchema,
  createServiceHistorySchema,
  customerIdParamSchema,
  customerAccountSchema,
  customerTallyLedgerSchema,
} from "./customer.validation";

const router = Router();
const controller = new CustomerController();

router.use(authMiddleware);
router.use(accountantCustomerReadScope);
router.use(customerBranchScope);
router.get(
  "/duplicates",
  requirePermission(PERMISSIONS.CUSTOMER_READ),
  validateRequest(
    z.object({
      query: z.object({
        phoneNumber: z.string().optional(),
        firstName: z.string().optional(),
        lastName: z.string().optional(),
        companyName: z.string().optional(),
      }),
    }),
  ),
  async (req, res, next) => {
    try {
      res.json({
        status: "success",
        data: {
          customers: await new CustomerService().findDuplicates(
            req.query,
            ownBranchScope(req.user),
          ),
        },
      });
    } catch (error) {
      next(error);
    }
  },
);
router.post(
  "/:id/merge",
  requireRole(ROLES.ADMIN, ROLES.SUPER_ADMIN),
  validateRequest(
    z.object({
      params: z.object({ id: z.string().uuid() }),
      body: z
        .object({
          targetId: z.string().uuid(),
          keep: mergeKeepSchema.optional(),
        })
        .strict(),
    }),
  ),
  async (req, res, next) => {
    try {
      res.json({
        status: "success",
        data: {
          customer: await new CustomerService().merge(
            req.params.id,
            req.body.targetId,
            req.user!.userId,
            req.body.keep,
          ),
        },
      });
    } catch (error) {
      next(error);
    }
  },
);
/** Likely duplicates grouped by phone, name or company (Customers → Duplicates). */
router.get(
  "/duplicate-groups",
  requirePermission(PERMISSIONS.CUSTOMER_READ),
  validateRequest(z.object({ query: duplicateGroupsQuery })),
  async (req, res, next) => {
    try {
      const query = duplicateGroupsQuery.parse(req.query);
      res.json({
        status: "success",
        data: await duplicateGroups({
          ...query,
          branchId: ownBranchScope(req.user) ?? query.branchId,
        }),
      });
    } catch (error) {
      next(error);
    }
  },
);
/** Many merges in one go; each pair is its own transaction and reports its own result. */
router.post(
  "/merge-batch",
  requireRole(ROLES.ADMIN, ROLES.SUPER_ADMIN),
  validateRequest(z.object({ body: mergeBatchSchema })),
  async (req, res, next) => {
    try {
      const service = new CustomerService();
      const results = [];
      for (const pair of mergeBatchSchema.parse(req.body).merges) {
        try {
          await service.merge(
            pair.sourceId,
            pair.targetId,
            req.user!.userId,
            pair.keep,
          );
          results.push({ ...pair, ok: true });
        } catch (error) {
          results.push({ ...pair, ok: false, error: (error as Error).message });
        }
      }
      res.json({
        status: "success",
        data: {
          merged: results.filter((r) => r.ok).length,
          failed: results.filter((r) => !r.ok).length,
          results,
        },
      });
    } catch (error) {
      next(error);
    }
  },
);
router.get(
  "/:id/merge-history",
  requirePermission(PERMISSIONS.CUSTOMER_READ),
  validateRequest(z.object({ params: z.object({ id: z.string().uuid() }) })),
  async (req, res, next) => {
    try {
      res.json({
        status: "success",
        data: { history: await mergeHistory(req.params.id) },
      });
    } catch (error) {
      next(error);
    }
  },
);

/**
 * @openapi
 * /customers:
 *   get:
 *     tags:
 *       - Customers
 *     summary: List all customers
 *     description: Requires customer read permission. A category filter selects customer categories and excludes Vendor parties.
 *     security:
 *       - BearerAuth: []
 *     parameters:
 *       - in: query
 *         name: category
 *         schema: { type: string, enum: [INDIVIDUAL, CORPORATE, GOVERNMENT, IN_HOUSE, OTHERS] }
 *       - in: query
 *         name: page
 *         schema: { type: integer, default: 1 }
 *       - in: query
 *         name: limit
 *         schema: { type: integer, default: 20 }
 *       - in: query
 *         name: search
 *         schema: { type: string }
 *         description: Search by name, email, or phone
 *     responses:
 *       200:
 *         description: Paginated customer list
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/StandardResponse'
 *                 - type: object
 *                   properties:
 *                     data:
 *                       type: object
 *                       properties:
 *                         customers:
 *                           type: array
 *                           items:
 *                             $ref: '#/components/schemas/CustomerDTO'
 *                         meta:
 *                           $ref: '#/components/schemas/PaginationMeta'
 *   post:
 *     tags:
 *       - Customers
 *     summary: Create a new customer
 *     security:
 *       - BearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [firstName, lastName]
 *             properties:
 *               firstName: { type: string, example: Adaeze }
 *               lastName: { type: string, example: Okafor }
 *               email: { type: string, format: email }
 *               phoneNumber: { type: string, example: "+2348012345678" }
 *               address: { type: string }
 *               branchId: { type: string }
 *     responses:
 *       201:
 *         description: Customer created
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/StandardResponse'
 *                 - type: object
 *                   properties:
 *                     data:
 *                       $ref: '#/components/schemas/CustomerDTO'
 *       400:
 *         description: Validation error
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ValidationErrorResponse'
 *
 * /customers/{id}:
 *   get:
 *     tags:
 *       - Customers
 *     summary: Get customer by ID
 *     security:
 *       - BearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Customer details
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/StandardResponse'
 *                 - type: object
 *                   properties:
 *                     data:
 *                       $ref: '#/components/schemas/CustomerDTO'
 *       404:
 *         description: Customer not found
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *   put:
 *     tags:
 *       - Customers
 *     summary: Update customer
 *     security:
 *       - BearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               firstName: { type: string }
 *               lastName: { type: string }
 *               email: { type: string, format: email }
 *               phoneNumber: { type: string }
 *               address: { type: string }
 *     responses:
 *       200:
 *         description: Customer updated
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/StandardResponse'
 *                 - type: object
 *                   properties:
 *                     data:
 *                       $ref: '#/components/schemas/CustomerDTO'
 *
 * /customers/{id}/documents:
 *   post:
 *     tags:
 *       - Customers
 *     summary: Upload a customer document
 *     security:
 *       - BearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [documentType, url]
 *             properties:
 *               documentType: { type: string, example: NATIONAL_ID }
 *               url: { type: string, format: uri }
 *     responses:
 *       201:
 *         description: Document added
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/StandardResponse'
 *   get:
 *     tags:
 *       - Customers
 *     summary: List customer documents
 *     security:
 *       - BearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Customer documents list
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/StandardResponse'
 *
 * /customers/{id}/service-history:
 *   post:
 *     tags:
 *       - Customers
 *     summary: Add a service history record
 *     security:
 *       - BearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [description]
 *             properties:
 *               description: { type: string }
 *               date: { type: string, format: date }
 *     responses:
 *       201:
 *         description: History record added
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/StandardResponse'
 *   get:
 *     tags:
 *       - Customers
 *     summary: Get customer service history
 *     security:
 *       - BearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Service history records
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/StandardResponse'
 *
 * /customers/{id}/account:
 *   post:
 *     tags:
 *       - Customers
 *     summary: Manage customer account (activate/deactivate portal access)
 *     security:
 *       - BearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [action]
 *             properties:
 *               action: { type: string, enum: [ACTIVATE, DEACTIVATE] }
 *     responses:
 *       200:
 *         description: Account status updated
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/StandardResponse'
 */
router.get(
  "/",
  requirePermission(PERMISSIONS.CUSTOMER_READ),
  validateRequest(listCustomerSchema),
  controller.getCustomers,
);
router.get(
  "/:id",
  requirePermission(PERMISSIONS.CUSTOMER_READ),
  validateRequest(customerIdParamSchema),
  controller.getCustomer,
);
router.post(
  "/",
  requirePermission(PERMISSIONS.CUSTOMER_CREATE),
  validateRequest(createCustomerSchema),
  controller.createCustomer,
);
router.put(
  "/:id",
  requirePermission(PERMISSIONS.CUSTOMER_UPDATE),
  validateRequest(updateCustomerSchema),
  controller.updateCustomer,
);
/**
 * @openapi
 * /customers/{id}/tally-ledger:
 *   put:
 *     tags: [Customers]
 *     summary: Link a customer to an imported Tally ledger
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           example: { tallyLedgerCode: 'LEDGER-001' }
 *     responses:
 *       200: { description: Customer ledger mapping saved }
 */
router.put(
  "/:id/tally-ledger",
  requirePermission(PERMISSIONS.CUSTOMER_TALLY_MAPPING),
  validateRequest(customerTallyLedgerSchema),
  controller.updateCustomerTallyLedger,
);

router.post(
  "/:id/documents",
  requireRole(ROLES.CREDIT_CONTROL),
  requirePermission(PERMISSIONS.CREDIT_DOCUMENT_UPLOAD),
  (_req, res) => { res.status(410).json({ message: "Upload a PDF, JPG or PNG from Credit Control." }); },
);
router.get(
  "/:id/documents",
  requirePermission(PERMISSIONS.CUSTOMER_READ),
  validateRequest(customerIdParamSchema),
  controller.getCustomerDocuments,
);

router.post(
  "/:id/service-history",
  requirePermission(PERMISSIONS.CUSTOMER_HISTORY_CREATE),
  validateRequest(createServiceHistorySchema),
  controller.addServiceHistory,
);
router.get(
  "/:id/service-history",
  requirePermission(PERMISSIONS.CUSTOMER_READ),
  validateRequest(customerIdParamSchema),
  controller.getServiceHistory,
);

router.post(
  "/:id/account",
  requirePermission(PERMISSIONS.CUSTOMER_ACCOUNT_MANAGE),
  validateRequest(customerAccountSchema),
  controller.manageCustomerAccount,
);

export default router;

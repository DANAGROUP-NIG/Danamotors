import { Router } from "express";
import { ignoreCostInput } from "../../middleware/costVisibility";
import partCategoryRoutes from "./part-category.routes";
import { InventoryController } from "./inventory.controller";
import { validateRequest } from "../../middleware/requestValidator";
import { authMiddleware } from "../../middleware/authMiddleware";
import {
  requireJobPartIssuer,
  requirePermission,
} from "../../middleware/authorize";
import { PERMISSIONS } from "../../shared/constants/roles";
import {
  createAlternatePartSchema,
  createPartMasterSchema,
  updatePartMasterSchema,
  partMasterIdParamSchema,
  partSourcesQuerySchema,
  createSourceRecordSchema,
  listPartsQueryWithFiltersSchema,
  // listPartsQuerySchema,
  createPurchaseRequestSchema,
  purchaseRequestIdParamSchema,
  updatePurchaseRequestStatusSchema,
  createPartIssuanceSchema,
  partIssuanceIdParamSchema,
  createPartReturnSchema,
  partReturnIdParamSchema,
  adjustStockSchema,
  createTransferSchema,
  updateTransferStatusSchema,
  transferIdParamSchema,
  branchIdParamSchema,
  branchPartParamSchema,
  stockQuerySchema,
  partQueryQuerySchema,
  similarPartsQuerySchema,
  importPriceListSchema,
  createPartFromCatalogueSchema,
  updateStockLocationSchema,
} from "./inventory.validation";

const router = Router();
const controller = new InventoryController();

router.use(authMiddleware);
// Users who cannot see dealer rates cannot set them either.
router.use(ignoreCostInput);

/**
 * @openapi
 * /inventory/parts:
 *   get:
 *     tags:
 *       - Inventory & Parts
 *     summary: List all parts
 *     description: Retrieve a paginated list of Part Master records with optional filters.
 *     security:
 *       - BearerAuth: []
 *     parameters:
 *       - in: query
 *         name: page
 *         description: Page number, starting at 1.
 *         schema: { type: integer, minimum: 1, default: 1, example: 1 }
 *       - in: query
 *         name: limit
 *         description: Maximum records returned per page.
 *         schema: { type: integer, minimum: 1, maximum: 100, default: 20, example: 20 }
 *       - in: query
 *         name: partCode
 *         schema: { type: string }
 *         description: Filter by part code (case-insensitive partial match)
 *       - in: query
 *         name: partNumber
 *         schema: { type: string }
 *         description: Filter by part number (case-insensitive partial match)
 *       - in: query
 *         name: name
 *         schema: { type: string }
 *         description: Filter by part name (case-insensitive partial match)
 *       - in: query
 *         name: partStatus
 *         schema: { type: string, enum: [ACTIVE, BLOCKED] }
 *         description: Filter by part status
 *     responses:
 *       200:
 *         description: Paginated parts list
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
 *                         parts:
 *                           type: array
 *                           items:
 *                             $ref: '#/components/schemas/PartMasterDTO'
 *                         meta:
 *                           $ref: '#/components/schemas/PaginationMeta'
 *       400:
 *         description: One or more query parameters is invalid.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ValidationErrorResponse'
 *   post:
 *     tags:
 *       - Inventory & Parts
 *     summary: Create a Part Master record
 *     security:
 *       - BearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/CreatePartMasterInput'
 *           example:
 *             partNumber: ENG-OIL-5W30
 *             name: Toyota 5W-30 Engine Oil (4L)
 *             uom: Litre
 *             unitRate: 4500
 *             taxCategory: VAT
 *             taxForm: Form C
 *             minLevel: 10
 *             maxLevel: 100
 *             reorderQty: 50
 *             partStatus: ACTIVE
 *     responses:
 *       201:
 *         description: Part created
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
 *                         part:
 *                           $ref: '#/components/schemas/PartMasterDTO'
 *
 * /inventory/parts/{id}:
 *   get:
 *     tags:
 *       - Inventory & Parts
 *     summary: Get Part Master record by ID
 *     security:
 *       - BearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string, format: uuid }
 *         description: Generated ID of the existing main part to which this alternate belongs.
 *     responses:
 *       200:
 *         description: Part details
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
 *                         part:
 *                           $ref: '#/components/schemas/PartMasterDTO'
 *   put:
 *     tags:
 *       - Inventory & Parts
 *     summary: Update a Part Master record
 *     security:
 *       - BearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string, format: uuid }
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/UpdatePartMasterInput'
 *           example:
 *             name: Toyota 5W-30 Engine Oil (4L) - Updated
 *             unitRate: 4600
 *             partStatus: ACTIVE
 *     responses:
 *       200:
 *         description: Part updated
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
 *                         part:
 *                           $ref: '#/components/schemas/PartMasterDTO'
 *   delete:
 *     tags:
 *       - Inventory & Parts
 *     summary: Delete a Part Master record
 *     security:
 *       - BearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string, format: uuid }
 *     responses:
 *       200:
 *         description: Part deleted
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/StandardResponse'
 *
 * /inventory/parts/{id}/alternates:
 *   post:
 *     tags:
 *       - Inventory & Parts
 *     summary: Add an alternate part mapping
 *     security:
 *       - BearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string, format: uuid }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [partNumber, name]
 *             properties:
 *               partNumber: { type: string, example: ENG-OIL-5W30-ALT }
 *               name: { type: string, example: Toyota 5W-30 Engine Oil Alternative (4L) }
 *     responses:
 *       201:
 *         description: Alternate part created. The response contains its generated `id` and the `mainPartId` from the path.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/StandardResponse'
 *   get:
 *     tags:
 *       - Inventory & Parts
 *     summary: List alternate parts for a Part Master record
 *     security:
 *       - BearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string, format: uuid }
 *     responses:
 *       200:
 *         description: Alternate parts list
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/StandardResponse'
 *
 * /inventory/parts/{id}/replacement-options:
 *   get:
 *     tags:
 *       - Inventory & Parts
 *     summary: Get replacement options for a part
 *     description: Returns alternate parts, including their branch stock levels, that can substitute the given part.
 *     security:
 *       - BearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string, format: uuid }
 *     responses:
 *       200:
 *         description: Replacement options list
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/StandardResponse'
 *
 * /inventory/stock:
 *   get:
 *     tags:
 *       - Inventory & Parts
 *     summary: List inventory stock
 *     description: Branch-scoped users are restricted to their assigned branch. Cross-branch results require the inventory:cross-branch permission.
 *     security:
 *       - BearerAuth: []
 *     parameters:
 *       - in: query
 *         name: branchId
 *         schema: { type: string, format: uuid }
 *         description: Filter by branch. Ignored for branch-scoped users, who are always restricted to their assigned branch.
 *       - in: query
 *         name: partId
 *         schema: { type: string, format: uuid }
 *       - in: query
 *         name: search
 *         schema: { type: string }
 *         description: Search by part number or part name.
 *     responses:
 *       200:
 *         description: Stock overview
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
 *                         stockItems:
 *                           type: array
 *                           items:
 *                             $ref: '#/components/schemas/InventoryStockDTO'
 *       403:
 *         description: Insufficient permission or unauthorized branch access
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *
 * /inventory/stock/adjust:
 *   post:
 *     tags:
 *       - Inventory & Parts
 *     summary: Adjust stock quantity
 *     description: The branchId must be the authenticated user's branch unless the user has inventory:cross-branch permission.
 *     security:
 *       - BearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [branchId, partId, quantity, type]
 *             properties:
 *               branchId: { type: string, format: uuid }
 *               partId: { type: string, format: uuid }
 *               quantity: { type: integer, description: Positive to add, negative to deduct }
 *               type: { type: string, example: ADJUSTMENT }
 *               notes: { type: string, example: Physical count correction }
 *     responses:
 *       200:
 *         description: Stock adjusted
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
 *                         stock:
 *                           $ref: '#/components/schemas/InventoryStockDTO'
 *       403:
 *         description: Unauthorized branch access
 *
 * /inventory/stock/{branchId}:
 *   get:
 *     tags:
 *       - Inventory & Parts
 *     summary: List stock for a specific branch
 *     description: Branch-scoped users may only request their assigned branch. Cross-branch access requires inventory:cross-branch permission.
 *     security:
 *       - BearerAuth: []
 *     parameters:
 *       - in: path
 *         name: branchId
 *         required: true
 *         schema: { type: string, format: uuid }
 *     responses:
 *       200:
 *         description: Branch stock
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
 *                         stockItems:
 *                           type: array
 *                           items:
 *                             $ref: '#/components/schemas/InventoryStockDTO'
 *       403:
 *         description: Unauthorized branch access
 *
 * /inventory/stock/{branchId}/{partId}:
 *   get:
 *     tags:
 *       - Inventory & Parts
 *     summary: Get stock details for a part at a branch
 *     description: Branch-scoped users may only request stock from their assigned branch. Cross-branch access requires inventory:cross-branch permission.
 *     security:
 *       - BearerAuth: []
 *     parameters:
 *       - in: path
 *         name: branchId
 *         required: true
 *         schema: { type: string, format: uuid }
 *       - in: path
 *         name: partId
 *         required: true
 *         schema: { type: string, format: uuid }
 *     responses:
 *       200:
 *         description: Stock details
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
 *                         stock:
 *                           $ref: '#/components/schemas/InventoryStockDTO'
 *       403:
 *         description: Unauthorized branch access
 *
 * /inventory/transactions:
 *   get:
 *     tags:
 *       - Inventory & Parts
 *     summary: List stock transactions
 *     description: Branch-scoped users are restricted to their assigned branch. Cross-branch filtering requires inventory:cross-branch permission.
 *     security:
 *       - BearerAuth: []
 *     parameters:
 *       - in: query
 *         name: branchId
 *         schema: { type: string, format: uuid }
 *       - in: query
 *         name: partId
 *         schema: { type: string, format: uuid }
 *     responses:
 *       200:
 *         description: Stock transactions
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/StandardResponse'
 *
 * /inventory/purchase-requests:
 *   post:
 *     tags:
 *       - Inventory & Parts
 *     summary: Create a purchase request
 *     security:
 *       - BearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [items]
 *             properties:
 *               items:
 *                 type: array
 *                 items:
 *                   type: object
 *                   properties:
 *                     partId: { type: string }
 *                     quantity: { type: integer }
 *                     unitPrice: { type: number }
 *               notes: { type: string }
 *     responses:
 *       201:
 *         description: Purchase request created
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/StandardResponse'
 *   get:
 *     tags:
 *       - Inventory & Parts
 *     summary: List purchase requests
 *     security:
 *       - BearerAuth: []
 *     responses:
 *       200:
 *         description: Purchase request list
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/StandardResponse'
 *
 * /inventory/purchase-requests/{id}:
 *   get:
 *     tags:
 *       - Inventory & Parts
 *     summary: Get purchase request by ID
 *     security:
 *       - BearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string, format: uuid }
 *     responses:
 *       200:
 *         description: Purchase request details
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/StandardResponse'
 *
 * /inventory/purchase-requests/{id}/status:
 *   patch:
 *     tags:
 *       - Inventory & Parts
 *     summary: Update purchase request status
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
 *             required: [status]
 *             properties:
 *               status: { type: string, enum: [APPROVED, REJECTED, ORDERED, RECEIVED] }
 *     responses:
 *       200:
 *         description: Status updated
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/StandardResponse'
 *
 * /inventory/issuances:
 *   post:
 *     tags:
 *       - Inventory & Parts
 *     summary: Issue parts for a job card
 *     description: Requires partissuance:create and branch access. An estimate approval blocker returns 400 with code PARTS_ISSUE_ESTIMATE_APPROVAL_REQUIRED.
 *     security:
 *       - BearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [jobCardId, partId, quantity]
 *             properties:
 *               jobCardId: { type: string }
 *               partId: { type: string }
 *               quantity: { type: integer }
 *     responses:
 *       201:
 *         description: Parts issued
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/StandardResponse'
 *   get:
 *     tags:
 *       - Inventory & Parts
 *     summary: List part issuances
 *     security:
 *       - BearerAuth: []
 *     responses:
 *       200:
 *         description: Issuance list
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/StandardResponse'
 *
 * /inventory/issuances/{id}:
 *   get:
 *     tags:
 *       - Inventory & Parts
 *     summary: Get part issuance by ID
 *     security:
 *       - BearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string, format: uuid }
 *     responses:
 *       200:
 *         description: Issuance details
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/StandardResponse'
 *
 * /inventory/returns:
 *   post:
 *     tags:
 *       - Inventory & Parts
 *     summary: Create a part return
 *     security:
 *       - BearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [issuanceId, partId, quantity]
 *             properties:
 *               issuanceId: { type: string, format: uuid }
 *               partId: { type: string, format: uuid }
 *               quantity: { type: integer }
 *               reason: { type: string }
 *     responses:
 *       201:
 *         description: Part return created
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/StandardResponse'
 *   get:
 *     tags:
 *       - Inventory & Parts
 *     summary: List part returns
 *     security:
 *       - BearerAuth: []
 *     responses:
 *       200:
 *         description: Part return list
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/StandardResponse'
 *
 * /inventory/returns/{id}:
 *   get:
 *     tags:
 *       - Inventory & Parts
 *     summary: Get part return by ID
 *     security:
 *       - BearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string, format: uuid }
 *     responses:
 *       200:
 *         description: Part return details
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/StandardResponse'
 *
 * /inventory/transfers:
 *   post:
 *     tags:
 *       - Inventory & Parts
 *     summary: Create inter-branch stock transfer
 *     security:
 *       - BearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [sourceBranchId, destinationBranchId, items]
 *             properties:
 *               sourceBranchId: { type: string }
 *               destinationBranchId: { type: string }
 *               items:
 *                 type: array
 *                 items:
 *                   type: object
 *                   properties:
 *                     partId: { type: string }
 *                     quantity: { type: integer }
 *               notes: { type: string }
 *     responses:
 *       201:
 *         description: Transfer created
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/StandardResponse'
 *   get:
 *     tags:
 *       - Inventory & Parts
 *     summary: List stock transfers
 *     security:
 *       - BearerAuth: []
 *     responses:
 *       200:
 *         description: Transfer list
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/StandardResponse'
 *
 * /inventory/transfers/{id}:
 *   get:
 *     tags:
 *       - Inventory & Parts
 *     summary: Get stock transfer by ID
 *     security:
 *       - BearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string, format: uuid }
 *     responses:
 *       200:
 *         description: Transfer details
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/StandardResponse'
 *
 * /inventory/transfers/{id}/approve:
 *   patch:
 *     tags:
 *       - Inventory & Parts
 *     summary: Approve a stock transfer
 *     security:
 *       - BearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Transfer approved
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/StandardResponse'
 *
 * /inventory/transfers/{id}/dispatch:
 *   patch:
 *     tags:
 *       - Inventory & Parts
 *     summary: Mark transfer as dispatched
 *     security:
 *       - BearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Transfer dispatched
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/StandardResponse'
 *
 * /inventory/transfers/{id}/receive:
 *   patch:
 *     tags:
 *       - Inventory & Parts
 *     summary: Confirm transfer receipt
 *     security:
 *       - BearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Transfer received — stock updated
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/StandardResponse'
 *
 * /inventory/transfers/{id}/reject:
 *   patch:
 *     tags:
 *       - Inventory & Parts
 *     summary: Reject a stock transfer
 *     security:
 *       - BearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Transfer rejected
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/StandardResponse'
 *
 * /inventory/transfers/{id}/cancel:
 *   patch:
 *     tags:
 *       - Inventory & Parts
 *     summary: Cancel a stock transfer
 *     security:
 *       - BearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Transfer cancelled
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/StandardResponse'
 */
// Spare Parts / Part Master
// router.get('/parts', requirePermission(PERMISSIONS.SPAREPART_READ), validateRequest(listPartsQuerySchema), controller.listParts);
/**
 * @openapi
 * /inventory/parts/query:
 *   get:
 *     tags:
 *       - Inventory & Parts
 *     summary: Part Query (legacy Master > Part Query and Part Enquiry)
 *     description: |
 *       Looks up a part by part number (or part code) and returns three grids:
 *       stock at every store location of the home premises (a branch plus its sub-locations),
 *       the same for each alternate part, and stock at the other branches. Each row carries part flag,
 *       tax status, current stock, location, bin card, dealer rate, retail rate and quantity blocked.
 *       `source` is `PART_MASTER`. A part missing from Part Master but in the Mobis catalogue returns
 *       `source: CATALOGUE` with the catalogue row instead (legacy Part Enquiry), so it can be created.
 *       On a miss, `similar` lists Part Master parts whose number differs only by spacing, hyphens or case;
 *       when only those match, `source` is `SIMILAR`.
 *     security:
 *       - BearerAuth: []
 *     parameters:
 *       - { in: query, name: partNumber, required: true, schema: { type: string, example: "2630035505" } }
 *       - { in: query, name: branchId, description: Home branch for cross-branch users, schema: { type: string, format: uuid } }
 *     responses:
 *       200:
 *         description: Part Query result
 *         content:
 *           application/json:
 *             example:
 *               status: success
 *               data:
 *                 part: { partNumber: "2630035505", name: "FILTER ASSY-ENGINE OIL", partFlag: "O", taxable: true, dealerRate: 9056.34, retailRate: 18746.62 }
 *                 locations:
 *                   - { branchName: "Kia Plaza", partFlag: "O", taxable: true, currentStock: 5, location: "N-QSB", binCard: "AUTO", dealerRate: 9056.34, retailRate: 18746.62, qtyBlocked: 0 }
 *                   - { branchName: "Quick Service Bay", currentStock: 0, location: null, binCard: null }
 *                 alternates:
 *                   - { partNumber: "2630035503", description: "FILTER", branchName: "Kia Plaza", currentStock: 0, location: "M2-BOX", dealerRate: 6947.10, retailRate: 14380.50, qtyBlocked: 0 }
 *                 otherBranches:
 *                   - { branchName: "Utako Branch", currentStock: 12, location: "AUTO", binCard: "AUTO" }
 *                   - { branchName: "Victoria Island", currentStock: 52, location: "QSB" }
 *       404:
 *         description: Part in neither Part Master nor the Mobis catalogue
 */
/**
 * @openapi
 * /inventory/part-catalogue:
 *   get:
 *     tags:
 *       - Inventory & Parts
 *     summary: Mobis catalogue size and last update (legacy FullpartList)
 *     security:
 *       - BearerAuth: []
 *     responses:
 *       200: { description: "{ count, lastUpdatedAt }" }
 * /inventory/part-catalogue/import:
 *   post:
 *     tags:
 *       - Inventory & Parts
 *     summary: Load one batch of the Mobis price list into the catalogue
 *     description: |
 *       The browser reads the price list file and sends it in batches of up to 2,000 rows. New part numbers
 *       are added; known ones take the new name and rates. Retail rate is the list's, else dealer rate x the
 *       part category multiplier. A batch with a repeated part number or an unknown or inactive part category
 *       is not saved. Part Master is not changed.
 *     security:
 *       - BearerAuth: []
 *     requestBody:
 *       content:
 *         application/json:
 *           example:
 *             rows:
 *               - { partNumber: "473004G350", name: "TRANSFER ASSY", partFlag: "O", priceCategoryCode: "E", dealerRate: 2731733.64 }
 *     responses:
 *       200: { description: "{ added, updated }" }
 *       400: { description: Invalid rows; nothing in the batch was saved }
 * /inventory/part-catalogue/{partNumber}/part:
 *   post:
 *     tags:
 *       - Inventory & Parts
 *     summary: Create a Part Master part from the Mobis catalogue (legacy Part Enquiry > Create Part)
 *     description: Copies the catalogue's name, flag, type, unit, tax status, part category and rates.
 *     security:
 *       - BearerAuth: []
 *     parameters:
 *       - { in: path, name: partNumber, required: true, schema: { type: string, example: "473004G350" } }
 *     responses:
 *       201: { description: Part created }
 *       404: { description: Not in the catalogue }
 *       409: { description: Already in Part Master }
 */
/**
 * @openapi
 * /inventory/part-categories:
 *   get:
 *     tags:
 *       - Inventory & Parts
 *     summary: List part categories (legacy Category master)
 *     description: Each category's multiplier derives a part's retail rate from its dealer rate, e.g. category A x 2.07.
 *     security:
 *       - BearerAuth: []
 *     responses:
 *       200:
 *         description: Categories
 *         content:
 *           application/json:
 *             example:
 *               status: success
 *               data: { categories: [{ code: "A", description: "Co-op parts", markupMultiplier: 2.07, isActive: true }] }
 */
router.get(
  "/part-categories",
  requirePermission(PERMISSIONS.SPAREPART_READ),
  controller.listPartCategories,
);
router.use("/part-categories", partCategoryRoutes);
/**
 * @openapi
 * /inventory/parts/similar:
 *   get:
 *     tags:
 *       - Inventory & Parts
 *     summary: Parts whose number differs only by spacing, hyphens, case or hidden characters
 *     description: |
 *       Used by the part forms to warn before a second form of a number is saved ("0K566 12121" beside
 *       "0K56612121"). Saving such a number is refused with 409 `SIMILAR_PART_NUMBER` (details.similar lists the
 *       parts) unless the body carries `confirmDifferentPart: true`.
 *     security:
 *       - BearerAuth: []
 *     parameters:
 *       - { in: query, name: partNumber, required: true, schema: { type: string, example: "0K56612121" } }
 *       - { in: query, name: excludeId, description: The part being edited, schema: { type: string, format: uuid } }
 *     responses:
 *       200:
 *         description: Up to 10 similar parts
 *         content:
 *           application/json:
 *             example:
 *               status: success
 *               data:
 *                 similar:
 *                   - { id: "6f1c…", partNumber: "0K566 12121", name: "FILTER-OIL", partFlag: "O" }
 */
router.get(
  "/parts/similar",
  requirePermission(PERMISSIONS.SPAREPART_READ),
  validateRequest(similarPartsQuerySchema),
  controller.similarParts,
);
router.get(
  "/parts/query",
  requirePermission(PERMISSIONS.SPAREPART_READ, PERMISSIONS.STOCK_READ),
  validateRequest(partQueryQuerySchema),
  controller.partQuery,
);
// Mobis catalogue: only the bulk upload of the Mobis price list is Admin and SuperAdmin only. Viewing it and
// Part Query's "Create part" from it are unchanged.
router.get(
  "/part-catalogue",
  requirePermission(PERMISSIONS.SPAREPART_READ),
  controller.catalogueSummary,
);
router.post(
  "/part-catalogue/import",
  requirePermission(PERMISSIONS.PART_CATALOGUE_MANAGE),
  validateRequest(importPriceListSchema),
  controller.importPriceList,
);
router.post(
  "/part-catalogue/:partNumber/part",
  requirePermission(PERMISSIONS.SPAREPART_CREATE),
  validateRequest(createPartFromCatalogueSchema),
  controller.createPartFromCatalogue,
);
router.get(
  "/parts/:id",
  requirePermission(PERMISSIONS.SPAREPART_READ),
  validateRequest(partMasterIdParamSchema),
  controller.getPart,
);

router.post(
  "/parts",
  requirePermission(PERMISSIONS.SPAREPART_CREATE),
  validateRequest(createPartMasterSchema),
  controller.createPart,
);
router.put(
  "/parts/:id",
  requirePermission(PERMISSIONS.SPAREPART_UPDATE),
  validateRequest(updatePartMasterSchema),
  controller.updatePart,
);
router.delete(
  "/parts/:id",
  requirePermission(PERMISSIONS.SPAREPART_DELETE),
  validateRequest(partMasterIdParamSchema),
  controller.deletePart,
);
// ----------Alt Part----------
router.get(
  "/parts",
  requirePermission(PERMISSIONS.SPAREPART_READ),
  validateRequest(listPartsQueryWithFiltersSchema),
  controller.listPartsWithFilters,
);
router.post(
  "/parts/:id/alternates",
  requirePermission(PERMISSIONS.SPAREPART_CREATE),
  validateRequest(createAlternatePartSchema),
  controller.createAlternatePart,
);
router.get(
  "/parts/:id/alternates",
  requirePermission(PERMISSIONS.SPAREPART_READ),
  validateRequest(partMasterIdParamSchema),
  controller.listAlternates,
);
router.get(
  "/parts/:id/replacement-options",
  requirePermission(PERMISSIONS.SPAREPART_READ),
  validateRequest(partMasterIdParamSchema),
  controller.getReplacementOptions,
);

/**
 * @swagger
 * /inventory/parts/{id}/sources:
 *   get:
 *     tags: [Inventory]
 *     summary: A part and its source records
 *     description: >
 *       Part sources share the part flag codes - O Mobis (original part), A authorised source, F FOC item,
 *       L local purchase, U second-hand/used, R repaired. A local, used or repaired version of a part is its own
 *       Part Master record (a source record) with its own part number, stock, dealer and retail rates, linked to
 *       its main part. Returns the main part first, then its source records, each with stock at the branch.
 *       Called with a source record's id, returns its main part and siblings. Internal only, never shown to customers.
 *     security:
 *       - BearerAuth: []
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *       - { in: query, name: branchId, description: Branch for stock; defaults to the user's branch, schema: { type: string, format: uuid } }
 *     responses:
 *       200:
 *         description: Main part and source records
 *         content:
 *           application/json:
 *             example:
 *               status: success
 *               data:
 *                 mainPartId: "uuid"
 *                 branchId: "uuid"
 *                 records:
 *                   - { id: "uuid", partNumber: "546512S000", partFlag: "O", sourceLabel: "Mobis (original part)", isMain: true, dealerRate: 20000, retailRate: 66600, stock: { quantity: 4, available: 4 } }
 *                   - { id: "uuid", partNumber: "546512S000-U", partFlag: "U", sourceLabel: "Second-hand / used", isMain: false, dealerRate: 8000, retailRate: 12000, stock: { quantity: 2, available: 2 } }
 *   post:
 *     tags: [Inventory]
 *     summary: Add a source record (local, used, repaired...) to a main part
 *     description: >
 *       Creates a Part Master record for the main part from another source, copying its name, UOM, tax and
 *       classification. The retail rate is the dealer rate x the part category multiplier; the category defaults
 *       to L (local consumable) for L, U and R records and to the main part's category otherwise. One record per
 *       source; source records cannot have source records, alternates or warranty. Suggested part number:
 *       main part number + "-" + source code.
 *     security:
 *       - BearerAuth: []
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           example: { source: "U", partNumber: "546512S000-U", dealerRate: 8000, priceCategoryCode: "L" }
 *     responses:
 *       201: { description: Source record created }
 *       400: { description: Same source as the main part, main part is itself a source record, or unknown category }
 *       409: { description: The main part already has a record from this source, or the part number is taken }
 */
router.get(
  "/parts/:id/sources",
  requirePermission(PERMISSIONS.SPAREPART_READ),
  validateRequest(partSourcesQuerySchema),
  controller.listPartSources,
);
router.post(
  "/parts/:id/sources",
  requirePermission(PERMISSIONS.SPAREPART_CREATE),
  validateRequest(createSourceRecordSchema),
  controller.createSourceRecord,
);

// Branch Stock
router.get(
  "/stock",
  requirePermission(PERMISSIONS.STOCK_READ),
  validateRequest(stockQuerySchema),
  controller.listAllStock,
);
router.get(
  "/stock/:branchId",
  requirePermission(PERMISSIONS.STOCK_READ),
  validateRequest(branchIdParamSchema),
  controller.listBranchStock,
);
router.get(
  "/stock/:branchId/:partId",
  requirePermission(PERMISSIONS.STOCK_READ),
  validateRequest(branchPartParamSchema),
  controller.getBranchStock,
);
/**
 * @openapi
 * /inventory/stock/{branchId}/{partId}:
 *   patch:
 *     tags:
 *       - Inventory & Parts
 *     summary: Update where a part is kept at a branch
 *     description: Sets rack location, bin card and branch stock levels. Creates a zero-quantity stock record if none exists. Does not change quantities.
 *     security:
 *       - BearerAuth: []
 *     parameters:
 *       - { in: path, name: branchId, required: true, schema: { type: string, format: uuid } }
 *       - { in: path, name: partId, required: true, schema: { type: string, format: uuid } }
 *     requestBody:
 *       content:
 *         application/json:
 *           example: { rackLocation: "N-QSB", binCard: "AUTO", minimumStock: 2, maximumStock: 20 }
 *     responses:
 *       200: { description: Stock location updated }
 */
router.patch(
  "/stock/:branchId/:partId",
  requirePermission(PERMISSIONS.STOCK_UPDATE),
  validateRequest(updateStockLocationSchema),
  controller.updateStockLocation,
);
router.post(
  "/stock/adjust",
  requirePermission(PERMISSIONS.STOCK_UPDATE),
  validateRequest(adjustStockSchema),
  controller.adjustStock,
);

// Stock Transactions
router.get(
  "/transactions",
  requirePermission(PERMISSIONS.STOCK_READ),
  controller.listStockTransactions,
);

// Purchase Requests
router.post(
  "/purchase-requests",
  requirePermission(PERMISSIONS.PURCHASEREQUEST_CREATE),
  validateRequest(createPurchaseRequestSchema),
  controller.createPurchaseRequest,
);
router.get(
  "/purchase-requests",
  requirePermission(PERMISSIONS.PURCHASEREQUEST_READ),
  controller.listPurchaseRequests,
);
router.get(
  "/purchase-requests/:id",
  requirePermission(PERMISSIONS.PURCHASEREQUEST_READ),
  validateRequest(purchaseRequestIdParamSchema),
  controller.getPurchaseRequest,
);
router.patch(
  "/purchase-requests/:id/status",
  requirePermission(PERMISSIONS.PURCHASEREQUEST_UPDATE),
  validateRequest(updatePurchaseRequestStatusSchema),
  controller.updatePurchaseRequestStatus,
);

// Part Issuances
router.post(
  "/issuances",
  requireJobPartIssuer,
  requirePermission(PERMISSIONS.PARTISSUANCE_CREATE),
  validateRequest(createPartIssuanceSchema),
  controller.createPartIssuance,
);
router.get(
  "/issuances",
  requirePermission(PERMISSIONS.PARTISSUANCE_READ),
  controller.listPartIssuances,
);
router.get(
  "/issuances/:id",
  requirePermission(PERMISSIONS.PARTISSUANCE_READ),
  validateRequest(partIssuanceIdParamSchema),
  controller.getPartIssuance,
);

// Part Returns
router.post(
  "/returns",
  requirePermission(PERMISSIONS.PARTRETURN_CREATE),
  validateRequest(createPartReturnSchema),
  controller.createPartReturn,
);
router.get(
  "/returns",
  requirePermission(PERMISSIONS.PARTRETURN_READ),
  controller.listPartReturns,
);
router.get(
  "/returns/:id",
  requirePermission(PERMISSIONS.PARTRETURN_READ),
  validateRequest(partReturnIdParamSchema),
  controller.getPartReturn,
);

// Inter-Branch Transfers
router.post(
  "/transfers",
  requirePermission(PERMISSIONS.TRANSFER_CREATE),
  validateRequest(createTransferSchema),
  controller.createTransfer,
);
router.get(
  "/transfers",
  requirePermission(PERMISSIONS.TRANSFER_READ),
  controller.listTransfers,
);
router.get(
  "/transfers/:id",
  requirePermission(PERMISSIONS.TRANSFER_READ),
  validateRequest(transferIdParamSchema),
  controller.getTransfer,
);
router.patch(
  "/transfers/:id/approve",
  requirePermission(PERMISSIONS.TRANSFER_APPROVE),
  validateRequest(transferIdParamSchema),
  controller.approveTransfer,
);
router.patch(
  "/transfers/:id/dispatch",
  requirePermission(PERMISSIONS.TRANSFER_DISPATCH),
  validateRequest(updateTransferStatusSchema),
  controller.dispatchTransfer,
);
router.patch(
  "/transfers/:id/receive",
  requirePermission(PERMISSIONS.TRANSFER_RECEIVE),
  validateRequest(updateTransferStatusSchema),
  controller.receiveTransfer,
);
router.patch(
  "/transfers/:id/reject",
  requirePermission(PERMISSIONS.TRANSFER_REJECT),
  validateRequest(updateTransferStatusSchema),
  controller.rejectTransfer,
);
router.patch(
  "/transfers/:id/cancel",
  requirePermission(PERMISSIONS.TRANSFER_CANCEL),
  validateRequest(transferIdParamSchema),
  controller.cancelTransfer,
);

export default router;

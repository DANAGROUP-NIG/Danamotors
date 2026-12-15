import { Request, Response, NextFunction } from "express";
import { InventoryService } from "./inventory.service";
import { assertInventoryBranchAccess } from "../../middleware/authorize";
import prisma from "../../prisma/client";
import { PERMISSIONS, ROLES } from "../../shared/constants/roles";
import { PartStatus } from "@prisma/client";
import { findSimilarParts } from "./partNumber";

export class InventoryController {
  private inventoryService: InventoryService;

  private isCrossBranchUser(req: Request): boolean {
    return (
      req.user?.role === ROLES.SUPER_ADMIN ||
      req.user?.permissions.includes(PERMISSIONS.INVENTORY_CROSS_BRANCH) ===
        true
    );
  }

  constructor() {
    this.inventoryService = new InventoryService();
  }

  listSpareParts = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const branchId = this.isCrossBranchUser(req)
        ? undefined
        : req.user?.branchId;
      assertInventoryBranchAccess(req, [branchId]);
      const result = await this.inventoryService.listSpareParts(
        branchId ?? undefined,
      );
      res.status(200).json({
        status: "success",
        statusCode: 200,
        data: { spareParts: result },
      });
    } catch (error) {
      next(error);
    }
  };

  getSparePart = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const { id } = req.params;
      const branchId = this.isCrossBranchUser(req)
        ? undefined
        : req.user?.branchId;
      assertInventoryBranchAccess(req, [branchId]);
      const result = await this.inventoryService.getSparePart(
        id,
        branchId ?? undefined,
      );
      res.status(200).json({
        status: "success",
        statusCode: 200,
        data: { sparePart: result },
      });
    } catch (error) {
      next(error);
    }
  };

  createSparePart = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const { branchStock, ...partData } = req.body;

      // Only cross-branch managers can stock multiple branches at once
      if (branchStock && branchStock.length > 0) {
        assertInventoryBranchAccess(
          req,
          branchStock.map((stock: { branchId: string }) => stock.branchId),
        );
      }

      const result = await this.inventoryService.createSparePart({
        ...partData,
        branchStock,
        recordedById: req.user?.userId,
      });
      res.status(201).json({
        status: "success",
        statusCode: 201,
        message: "Spare part created successfully",
        data: { sparePart: result },
      });
    } catch (error) {
      next(error);
    }
  };

  updateSparePart = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const { id } = req.params;
      const part = await prisma.sparePart.findUnique({
        where: { id },
        select: { inventoryStocks: { select: { branchId: true } } },
      });
      assertInventoryBranchAccess(
        req,
        part?.inventoryStocks.length
          ? part.inventoryStocks.map((stock) => stock.branchId)
          : [req.user?.branchId],
      );
      const result = await this.inventoryService.updateSparePart(id, req.body, req.user?.userId);
      res.status(200).json({
        status: "success",
        statusCode: 200,
        message: "Spare part updated successfully",
        data: { sparePart: result },
      });
    } catch (error) {
      next(error);
    }
  };

  deleteSparePart = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const { id } = req.params;
      const part = await prisma.sparePart.findUnique({
        where: { id },
        select: { inventoryStocks: { select: { branchId: true } } },
      });
      assertInventoryBranchAccess(
        req,
        part?.inventoryStocks.length
          ? part.inventoryStocks.map((stock) => stock.branchId)
          : [req.user?.branchId],
      );
      await this.inventoryService.deleteSparePart(id, req.user?.userId);
      res.status(200).json({
        status: "success",
        statusCode: 200,
        message: "Spare part deleted successfully",
      });
    } catch (error) {
      next(error);
    }
  };

  createAlternatePart = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const branchId = this.isCrossBranchUser(req)
        ? undefined
        : req.user?.branchId;
      assertInventoryBranchAccess(req, [branchId]);

      const result = await this.inventoryService.createAlternatePart(
        { ...req.body, mainPartId: req.params.id },
        req.user?.userId,
      );
      res.status(201).json({
        status: "success",
        statusCode: 201,
        message: "Alternate part created successfully",
        data: { alternatePart: result },
      });
    } catch (error) {
      next(error);
    }
  };

  listAlternates = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const { id } = req.params;
      const branchId = this.isCrossBranchUser(req)
        ? undefined
        : req.user?.branchId;
      assertInventoryBranchAccess(req, [branchId]);

      const result = await this.inventoryService.listAlternates(id, branchId);
      res.status(200).json({
        status: "success",
        statusCode: 200,
        data: { part: result },
      });
    } catch (error) {
      next(error);
    }
  };

  listPartSources = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      // Stock is shown for the branch asked for, or the user's own branch.
      const branchId = (req.query.branchId as string | undefined) ?? req.user?.branchId ?? undefined;
      if (branchId) assertInventoryBranchAccess(req, [branchId]);
      const result = await this.inventoryService.listPartSources(req.params.id, branchId);
      res.status(200).json({ status: "success", statusCode: 200, data: result });
    } catch (error) {
      next(error);
    }
  };

  createSourceRecord = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.inventoryService.createSourceRecord(req.params.id, req.body, req.user?.userId);
      res.status(201).json({
        status: "success",
        statusCode: 201,
        message: `Source record ${result.partNumber} created`,
        data: { part: result },
      });
    } catch (error) {
      next(error);
    }
  };

  listPartsWithFilters = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const branchId = this.isCrossBranchUser(req)
        ? undefined
        : req.user?.branchId;
      assertInventoryBranchAccess(req, [branchId]);
      const result = await this.inventoryService.listPartsWithFilters({
        ...req.query,
        branchId: branchId,
      });
      res.status(200).json({
        status: "success",
        statusCode: 200,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  };

  getReplacementOptions = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const { id } = req.params;
      const branchId = this.isCrossBranchUser(req)
        ? undefined
        : req.user?.branchId;
      assertInventoryBranchAccess(req, [branchId]);

      const result = await this.inventoryService.getReplacementOptions(
        id,
        branchId,
      );
      res.status(200).json({
        status: "success",
        statusCode: 200,
        data: { replacementOptions: result },
      });
    } catch (error) {
      next(error);
    }
  };

  // ── Part Master ────────────────────────────────────────────────────────

  listParts = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const { partCode, partNumber, name, partStatus, page, limit } =
        req.query as {
          partCode?: string;
          partNumber?: string;
          name?: string;
          partStatus?: string;
          page?: string;
          limit?: string;
        };
      const result = await this.inventoryService.getAllParts({
        partCode,
        partNumber,
        name,
        partStatus: partStatus as PartStatus | undefined,
        page: page ? Number(page) : undefined,
        limit: limit ? Number(limit) : undefined,
      });
      res.status(200).json({
        status: "success",
        statusCode: 200,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  };

  getPart = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const { id } = req.params;
      const result = await this.inventoryService.getPartById(id);
      res.status(200).json({
        status: "success",
        statusCode: 200,
        data: { part: result },
      });
    } catch (error) {
      next(error);
    }
  };

  createPart = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const result = await this.inventoryService.createPart(req.body, req.user?.userId);
      res.status(201).json({
        status: "success",
        statusCode: 201,
        message: "Part created successfully",
        data: { part: result },
      });
    } catch (error) {
      next(error);
    }
  };

  updatePart = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const { id } = req.params;
      const result = await this.inventoryService.updatePart(id, req.body, req.user?.userId);
      res.status(200).json({
        status: "success",
        statusCode: 200,
        message: "Part updated successfully",
        data: { part: result },
      });
    } catch (error) {
      next(error);
    }
  };

  deletePart = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const { id } = req.params;
      await this.inventoryService.deletePart(id, req.user?.userId);
      res.status(200).json({
        status: "success",
        statusCode: 200,
        message: "Part deleted successfully",
      });
    } catch (error) {
      next(error);
    }
  };

  listPartCategories = async (
    _req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const categories = await this.inventoryService.listPartCategories();
      res
        .status(200)
        .json({ status: "success", statusCode: 200, data: { categories } });
    } catch (error) {
      next(error);
    }
  };

  // ── Part Query (legacy Master > Part Query) ────────────────────────────

  /** Parts whose number differs from the one typed only by spaces, hyphens, case or hidden characters. */
  similarParts = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { partNumber, excludeId } = req.query as { partNumber: string; excludeId?: string };
      const similar = await findSimilarParts(prisma, partNumber, excludeId);
      res.status(200).json({ status: "success", statusCode: 200, data: { similar } });
    } catch (error) {
      next(error);
    }
  };

  partQuery = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const { partNumber, branchId, source } = req.query as {
        partNumber: string;
        branchId?: string;
        source?: string;
      };
      // Branch users always query from their own premises; cross-branch users may choose.
      const crossBranch = this.isCrossBranchUser(req);
      const homeBranchId = crossBranch
        ? (branchId ?? req.user?.branchId ?? null)
        : req.user?.branchId;
      if (!crossBranch) assertInventoryBranchAccess(req, [homeBranchId]);
      const result = await this.inventoryService.partQuery(
        partNumber,
        homeBranchId,
        source,
      );
      res
        .status(200)
        .json({ status: "success", statusCode: 200, data: result });
    } catch (error) {
      next(error);
    }
  };

  catalogueSummary = async (
    _req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const result = await this.inventoryService.catalogueSummary();
      res.status(200).json({ status: "success", statusCode: 200, data: result });
    } catch (error) {
      next(error);
    }
  };

  importPriceList = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const result = await this.inventoryService.importPriceList(req.body.rows);
      res.status(200).json({ status: "success", statusCode: 200, data: result });
    } catch (error) {
      next(error);
    }
  };

  createPartFromCatalogue = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const result = await this.inventoryService.createPartFromCatalogue(
        req.params.partNumber,
        req.user?.userId,
        req.body?.confirmDifferentPart === true,
      );
      res.status(201).json({
        status: "success",
        statusCode: 201,
        message: "Part created successfully",
        data: { part: result },
      });
    } catch (error) {
      next(error);
    }
  };

  updateStockLocation = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const { branchId, partId } = req.params;
      assertInventoryBranchAccess(req, [branchId]);
      const result = await this.inventoryService.updateStockLocation(
        branchId,
        partId,
        req.body,
        req.user?.userId,
      );
      res.status(200).json({
        status: "success",
        statusCode: 200,
        message: "Stock location updated",
        data: { stock: result },
      });
    } catch (error) {
      next(error);
    }
  };

  // ── Branch Stock ───────────────────────────────────────────────────────

  getBranchStock = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const { branchId, partId } = req.params;
      assertInventoryBranchAccess(req, [branchId]);
      const result = await this.inventoryService.getBranchStock(
        branchId,
        partId,
      );
      res
        .status(200)
        .json({ status: "success", statusCode: 200, data: { stock: result } });
    } catch (error) {
      next(error);
    }
  };

  listBranchStock = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const { branchId } = req.params;
      assertInventoryBranchAccess(req, [branchId]);
      const result = await this.inventoryService.listBranchStock(branchId);
      res.status(200).json({
        status: "success",
        statusCode: 200,
        data: { stockItems: result },
      });
    } catch (error) {
      next(error);
    }
  };

  listAllStock = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const { branchId, partId, search, limit } = req.query as {
        branchId?: string;
        partId?: string;
        search?: string;
        limit?: number;
      };
      const scopedBranchId = this.isCrossBranchUser(req)
        ? branchId
        : (req.user?.branchId ?? undefined);
      assertInventoryBranchAccess(req, [scopedBranchId]);
      const result = await this.inventoryService.listAllStock({
        branchId: scopedBranchId,
        partId,
        search,
        limit,
      });
      res.status(200).json({
        status: "success",
        statusCode: 200,
        data: { stockItems: result },
      });
    } catch (error) {
      next(error);
    }
  };

  adjustStock = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      assertInventoryBranchAccess(req, [req.body.branchId]);
      const result = await this.inventoryService.adjustStock({
        ...req.body,
        recordedById: req.user?.userId,
      });
      res.status(200).json({
        status: "success",
        statusCode: 200,
        message: "Stock adjusted successfully",
        data: { stock: result },
      });
    } catch (error) {
      next(error);
    }
  };

  listStockTransactions = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const { branchId, partId } = req.query as {
        branchId?: string;
        partId?: string;
      };
      const scopedBranchId = this.isCrossBranchUser(req)
        ? branchId
        : (branchId ?? req.user?.branchId);
      assertInventoryBranchAccess(req, [scopedBranchId]);
      const result = await this.inventoryService.listStockTransactions(
        scopedBranchId ?? undefined,
        partId,
      );
      res.status(200).json({
        status: "success",
        statusCode: 200,
        data: { transactions: result },
      });
    } catch (error) {
      next(error);
    }
  };

  // ── Purchase Requests ──────────────────────────────────────────────────

  createPurchaseRequest = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const result = await this.inventoryService.createPurchaseRequest({
        ...req.body,
        requestedById: req.user!.userId,
      });
      res.status(201).json({
        status: "success",
        statusCode: 201,
        message: "Purchase request created successfully",
        data: { purchaseRequest: result },
      });
    } catch (error) {
      next(error);
    }
  };

  listPurchaseRequests = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const branchId = this.isCrossBranchUser(req)
        ? undefined
        : req.user?.branchId;
      assertInventoryBranchAccess(req, [branchId]);
      const result = await this.inventoryService.listPurchaseRequests(
        branchId ?? undefined,
      );
      res.status(200).json({
        status: "success",
        statusCode: 200,
        data: { purchaseRequests: result },
      });
    } catch (error) {
      next(error);
    }
  };

  getPurchaseRequest = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const { id } = req.params;
      const request = await prisma.purchaseRequest.findUnique({
        where: { id },
        select: { requestedBy: { select: { branchId: true } } },
      });
      assertInventoryBranchAccess(req, [request?.requestedBy?.branchId]);
      const result = await this.inventoryService.getPurchaseRequest(id);
      res.status(200).json({
        status: "success",
        statusCode: 200,
        data: { purchaseRequest: result },
      });
    } catch (error) {
      next(error);
    }
  };

  updatePurchaseRequestStatus = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const { id } = req.params;
      const request = await prisma.purchaseRequest.findUnique({
        where: { id },
        select: { requestedBy: { select: { branchId: true } } },
      });
      assertInventoryBranchAccess(req, [request?.requestedBy?.branchId]);
      const result = await this.inventoryService.updatePurchaseRequestStatus(
        id,
        req.body,
      );
      res.status(200).json({
        status: "success",
        statusCode: 200,
        message: "Purchase request status updated successfully",
        data: { purchaseRequest: result },
      });
    } catch (error) {
      next(error);
    }
  };

  // ── Part Issuances ─────────────────────────────────────────────────────

  createPartIssuance = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      assertInventoryBranchAccess(req, [req.body.branchId]);
      const result = await this.inventoryService.createPartIssuance({
        ...req.body,
        issuedById: req.user!.userId,
      });
      res.status(201).json({
        status: "success",
        statusCode: 201,
        message: "Part issuance recorded successfully",
        data: { issuance: result },
      });
    } catch (error) {
      next(error);
    }
  };

  listPartIssuances = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const branchId = this.isCrossBranchUser(req)
        ? undefined
        : req.user?.branchId;
      assertInventoryBranchAccess(req, [branchId]);
      const result = await this.inventoryService.listPartIssuances(
        branchId ?? undefined,
      );
      res.status(200).json({
        status: "success",
        statusCode: 200,
        data: { issuances: result },
      });
    } catch (error) {
      next(error);
    }
  };

  getPartIssuance = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const { id } = req.params;
      const issuance = await prisma.partIssuance.findUnique({
        where: { id },
        select: { branchId: true },
      });
      assertInventoryBranchAccess(req, [issuance?.branchId]);
      const result = await this.inventoryService.getPartIssuance(id);
      res.status(200).json({
        status: "success",
        statusCode: 200,
        data: { issuance: result },
      });
    } catch (error) {
      next(error);
    }
  };

  // ── Part Returns ───────────────────────────────────────────────────────

  createPartReturn = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const issuance = await prisma.partIssuance.findUnique({
        where: { id: req.body.partIssuanceId },
        select: { branchId: true },
      });
      assertInventoryBranchAccess(req, [issuance?.branchId]);
      const result = await this.inventoryService.createPartReturn({
        ...req.body,
        returnedById: req.user!.userId,
        branchId: issuance?.branchId,
      });
      res.status(201).json({
        status: "success",
        statusCode: 201,
        message: "Part return recorded successfully",
        data: { partReturn: result },
      });
    } catch (error) {
      next(error);
    }
  };

  listPartReturns = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const branchId = this.isCrossBranchUser(req)
        ? undefined
        : req.user?.branchId;
      assertInventoryBranchAccess(req, [branchId]);
      const result = await this.inventoryService.listPartReturns(
        branchId ?? undefined,
      );
      res.status(200).json({
        status: "success",
        statusCode: 200,
        data: { returns: result },
      });
    } catch (error) {
      next(error);
    }
  };

  getPartReturn = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const { id } = req.params;
      const partReturn = await prisma.partReturn.findUnique({
        where: { id },
        select: {
          partIssuance: {
            select: { branchId: true },
          },
        },
      });
      assertInventoryBranchAccess(req, [partReturn?.partIssuance?.branchId]);
      const result = await this.inventoryService.getPartReturn(id);
      res.status(200).json({
        status: "success",
        statusCode: 200,
        data: { partReturn: result },
      });
    } catch (error) {
      next(error);
    }
  };

  // ── Inter-Branch Transfers ─────────────────────────────────────────────

  createTransfer = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      assertInventoryBranchAccess(req, [
        req.body.requestingBranchId,
        req.body.sourceBranchId,
      ]);
      const result = await this.inventoryService.createTransfer({
        ...req.body,
        requestedById: req.user!.userId,
      });
      res.status(201).json({
        status: "success",
        statusCode: 201,
        message: "Transfer created successfully",
        data: { transfer: result },
      });
    } catch (error) {
      next(error);
    }
  };

  getTransfer = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const { id } = req.params;
      const transfer = await prisma.interBranchTransfer.findUnique({
        where: { id },
        select: { requestingBranchId: true, sourceBranchId: true },
      });
      assertInventoryBranchAccess(req, [
        transfer?.requestingBranchId,
        transfer?.sourceBranchId,
      ]);
      const result = await this.inventoryService.getTransfer(id);
      res.status(200).json({
        status: "success",
        statusCode: 200,
        data: { transfer: result },
      });
    } catch (error) {
      next(error);
    }
  };

  listTransfers = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const { status, requestingBranchId, sourceBranchId } = req.query as {
        status?: string;
        requestingBranchId?: string;
        sourceBranchId?: string;
      };
      const scopedRequestingBranchId = this.isCrossBranchUser(req)
        ? requestingBranchId
        : req.user?.branchId;
      const scopedSourceBranchId = this.isCrossBranchUser(req)
        ? sourceBranchId
        : req.user?.branchId;
      assertInventoryBranchAccess(req, [req.user?.branchId]);
      const result = await this.inventoryService.listTransfers({
        status,
        requestingBranchId: scopedRequestingBranchId ?? undefined,
        sourceBranchId: scopedSourceBranchId ?? undefined,
        branchId: this.isCrossBranchUser(req)
          ? undefined
          : (req.user?.branchId ?? undefined),
      });
      res.status(200).json({
        status: "success",
        statusCode: 200,
        data: { transfers: result },
      });
    } catch (error) {
      next(error);
    }
  };

  approveTransfer = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const { id } = req.params;
      const transfer = await prisma.interBranchTransfer.findUnique({
        where: { id },
        select: { requestingBranchId: true, sourceBranchId: true },
      });
      assertInventoryBranchAccess(req, [
        transfer?.requestingBranchId,
        transfer?.sourceBranchId,
      ]);
      const result = await this.inventoryService.approveTransfer(
        id,
        req.user!.userId,
      );
      res.status(200).json({
        status: "success",
        statusCode: 200,
        message: "Transfer approved successfully",
        data: { transfer: result },
      });
    } catch (error) {
      next(error);
    }
  };

  dispatchTransfer = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const { id } = req.params;
      const transfer = await prisma.interBranchTransfer.findUnique({
        where: { id },
        select: { requestingBranchId: true, sourceBranchId: true },
      });
      assertInventoryBranchAccess(req, [
        transfer?.requestingBranchId,
        transfer?.sourceBranchId,
      ]);
      const result = await this.inventoryService.dispatchTransfer(
        id,
        req.user!.userId,
        req.body.items,
      );
      res.status(200).json({
        status: "success",
        statusCode: 200,
        message: "Transfer dispatched successfully",
        data: { transfer: result },
      });
    } catch (error) {
      next(error);
    }
  };

  receiveTransfer = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const { id } = req.params;
      const transfer = await prisma.interBranchTransfer.findUnique({
        where: { id },
        select: { requestingBranchId: true },
      });
      assertInventoryBranchAccess(req, [transfer?.requestingBranchId]);
      const result = await this.inventoryService.receiveTransfer(
        id,
        req.user!.userId,
        req.body.items,
      );
      res.status(200).json({
        status: "success",
        statusCode: 200,
        message: "Transfer received successfully",
        data: { transfer: result },
      });
    } catch (error) {
      next(error);
    }
  };

  rejectTransfer = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const { id } = req.params;
      const transfer = await prisma.interBranchTransfer.findUnique({
        where: { id },
        select: { requestingBranchId: true, sourceBranchId: true },
      });
      assertInventoryBranchAccess(req, [
        transfer?.requestingBranchId,
        transfer?.sourceBranchId,
      ]);
      const result = await this.inventoryService.rejectTransfer(
        id,
        req.user!.userId,
        req.body.notes,
      );
      res.status(200).json({
        status: "success",
        statusCode: 200,
        message: "Transfer rejected",
        data: { transfer: result },
      });
    } catch (error) {
      next(error);
    }
  };

  cancelTransfer = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const { id } = req.params;
      const transfer = await prisma.interBranchTransfer.findUnique({
        where: { id },
        select: { requestingBranchId: true, sourceBranchId: true },
      });
      assertInventoryBranchAccess(req, [
        transfer?.requestingBranchId,
        transfer?.sourceBranchId,
      ]);
      const result = await this.inventoryService.cancelTransfer(id);
      res.status(200).json({
        status: "success",
        statusCode: 200,
        message: "Transfer cancelled",
        data: { transfer: result },
      });
    } catch (error) {
      next(error);
    }
  };
}

export default InventoryController;

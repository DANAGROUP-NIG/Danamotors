import { customerCreditSummary, estimateCreditStatuses } from "../credit-control/credit-exposure";
import { scopeJobCard } from "./job-card-visibility";
import { Request, Response, NextFunction } from "express";
import { ServiceService } from "./service.service";
import {
  assertBranchOwnership,
  canAccessAllBranches,
  isGeneralDepartmentManager,
} from "../../middleware/authorize";
import { PERMISSIONS, ROLES } from "../../shared/constants/roles";
import prisma from "../../prisma/client";
import { ForbiddenError, NotFoundError } from "../../shared/errors/appError";
import { LabourService } from "./labour.service";
import { requestJobcardParts } from "./jobcard-parts-request.service";

export class ServiceController {
  private serviceService: ServiceService;
  private labourService: LabourService;

  constructor() {
    this.serviceService = new ServiceService();
    this.labourService = new LabourService();
  }

  listLabourItems = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const labourItems = await this.labourService.listItems(
        req.query.search as string | undefined,
        req.query.includeInactive === "true",
      );
      res
        .status(200)
        .json({ status: "success", statusCode: 200, data: { labourItems } });
    } catch (error) {
      next(error);
    }
  };

  createLabourItem = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const labourItem = await this.labourService.createItem(req.body);
      res
        .status(201)
        .json({ status: "success", statusCode: 201, data: { labourItem } });
    } catch (error) {
      next(error);
    }
  };

  updateLabourItem = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const labourItem = await this.labourService.updateItem(
        req.params.id,
        req.body,
      );
      res
        .status(200)
        .json({ status: "success", statusCode: 200, data: { labourItem } });
    } catch (error) {
      next(error);
    }
  };

  listJobCardLabour = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const jobCard = await prisma.jobCard.findUnique({
        where: { id: req.params.id },
        select: { branchId: true },
      });
      assertBranchOwnership(req, jobCard?.branchId);
      const labourLines = await this.labourService.listJobCardLines(
        req.params.id,
      );
      res.status(200).json({
        status: "success",
        statusCode: 200,
        data: scopeJobCard({ labourLines }, req.user?.permissions ?? []),
      });
    } catch (error) {
      next(error);
    }
  };

  addJobCardLabour = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const jobCard = await prisma.jobCard.findUnique({
        where: { id: req.params.id },
        select: { branchId: true },
      });
      assertBranchOwnership(req, jobCard?.branchId);
      if (
        req.body.rate !== undefined &&
        ![ROLES.ADMIN, ROLES.SUPER_ADMIN].includes(
          req.user?.role as typeof ROLES.ADMIN,
        )
      )
        throw new ForbiddenError("Only admins may override labour rates");
      const labourLine = await this.labourService.addJobCardLine(
        req.params.id,
        req.body,
        req.user?.userId,
      );
      res
        .status(201)
        .json({ status: "success", statusCode: 201, data: { labourLine } });
    } catch (error) {
      next(error);
    }
  };

  updateJobCardLabour = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const existing = await prisma.jobCardLabour.findUnique({
        where: { id: req.params.lineId },
        select: { jobCard: { select: { branchId: true } } },
      });
      assertBranchOwnership(req, existing?.jobCard.branchId);
      if (
        req.body.rate !== undefined &&
        ![ROLES.ADMIN, ROLES.SUPER_ADMIN].includes(
          req.user?.role as typeof ROLES.ADMIN,
        )
      )
        throw new ForbiddenError("Only admins may override labour rates");
      const labourLine = await this.labourService.updateJobCardLine(
        req.params.lineId,
        req.body,
        req.user?.userId,
      );
      res
        .status(200)
        .json({ status: "success", statusCode: 200, data: { labourLine } });
    } catch (error) {
      next(error);
    }
  };

  removeJobCardLabour = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const existing = await prisma.jobCardLabour.findUnique({
        where: { id: req.params.lineId },
        select: { jobCard: { select: { branchId: true } } },
      });
      assertBranchOwnership(req, existing?.jobCard.branchId);
      await this.labourService.removeJobCardLine(
        req.params.lineId,
        req.user?.userId,
      );
      res.status(200).json({
        status: "success",
        statusCode: 200,
        message: "Labour line removed",
      });
    } catch (error) {
      next(error);
    }
  };

  createAppointment = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const branch = await prisma.branch.findUnique({
        where: { name: req.body.branchName },
      });
      if (!branch) throw new NotFoundError("Branch not found");
      assertBranchOwnership(req, branch.id);

      const createdById = req.user?.userId;
      const result = await this.serviceService.createAppointment({
        ...req.body,
        createdById,
        customerDetailsBranchId: canAccessAllBranches(req.user) ? undefined : req.user?.branchId,
      });
      res.status(201).json({
        status: "success",
        statusCode: 201,
        message: "Appointment booked successfully",
        data: { appointment: result },
      });
    } catch (error) {
      next(error);
    }
  };

  listAppointments = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const page = zCoerceNumber(req.query.page, 1);
      const limit = zCoerceNumber(req.query.limit, 10);
      const search = req.query.search as string | undefined;
      const customerId = req.query.customerId as string | undefined;
      let branchId = req.query.branchId as string | undefined;
      const status = req.query.status as string | undefined;
      const dateFrom = req.query.dateFrom as string | undefined;
      const dateTo = req.query.dateTo as string | undefined;
      const source = req.query.source as string | undefined;
      let createdById: string | undefined;

      // All-branch access is explicit; other users are locked to their home branch.
      if (req.user && !canAccessAllBranches(req.user)) {
        if (!req.user.branchId)
          throw new ForbiddenError("Your account is not assigned to a branch");
        if (branchId && branchId !== req.user.branchId)
          throw new ForbiddenError("Cannot access another branch");
        branchId = req.user.branchId;
      }

      // Receptionists can only see their own bookings
      if (req.user && req.user.role === ROLES.CCU_OFFICER) {
        createdById = req.user.userId;
      }

      const result = await this.serviceService.listAppointments({
        page,
        limit,
        search,
        branchId,
        status,
        createdById,
        customerId,
        dateFrom,
        dateTo,
        source,
      });

      res
        .status(200)
        .json({ status: "success", statusCode: 200, data: result });
    } catch (error) {
      next(error);
    }
  };

  getAppointment = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const { id } = req.params;
      const result = await this.serviceService.getAppointment(id);
      assertBranchOwnership(req, result.branchId);
      res.status(200).json({
        status: "success",
        statusCode: 200,
        data: { appointment: result },
      });
    } catch (error) {
      next(error);
    }
  };

  updateAppointment = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const { id } = req.params;
      const appointment = await this.serviceService.getAppointment(id);
      assertBranchOwnership(req, appointment.branchId);
      const result = await this.serviceService.updateAppointment(id, {
        ...req.body,
        requestingUserRole: req.user?.role,
        actorId: req.user?.userId,
      });
      res.status(200).json({
        status: "success",
        statusCode: 200,
        message: "Appointment updated successfully",
        data: { appointment: result },
      });
    } catch (error) {
      next(error);
    }
  };

  convertAppointment = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const appointment = await this.serviceService.getAppointment(
        req.params.id,
      );
      assertBranchOwnership(req, appointment.branchId);
      const result = await this.serviceService.convertAppointment(
        req.params.id,
        req.body,
        req.user!.userId,
      );
      res.status(201).json({
        status: "success",
        statusCode: 201,
        data: { jobCard: result },
      });
    } catch (error) {
      next(error);
    }
  };

  deleteAppointment = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const { id } = req.params;
      const appointment = await this.serviceService.getAppointment(id);
      assertBranchOwnership(req, appointment.branchId);
      await this.serviceService.deleteAppointment(id);
      res.status(200).json({
        status: "success",
        statusCode: 200,
        message: "Appointment deleted successfully",
      });
    } catch (error) {
      next(error);
    }
  };

  createJobCard = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (
        req.user?.role === ROLES.CCU_OFFICER ||
        req.user?.role === ROLES.CCU_MANAGER
      ) {
        throw new ForbiddenError("Only workshop roles can create job cards");
      }
      const createdById = req.user?.userId;
      const branch = await prisma.branch.findUnique({
        where: { name: req.body.branchName },
        select: { id: true },
      });
      if (
        req.user?.role !== ROLES.SUPER_ADMIN &&
        !isGeneralDepartmentManager(req.user) &&
        !req.user?.branchId
      )
        throw new ForbiddenError("Your account is not assigned to a branch");
      assertBranchOwnership(req, branch?.id);
      const result = await this.serviceService.createJobCard({
        ...req.body,
        createdById,
      });
      res.status(201).json({
        status: "success",
        statusCode: 201,
        message: "Job card created successfully",
        data: { jobCard: result },
      });
    } catch (error) {
      next(error);
    }
  };

  listJobCards = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const page = Number(req.query.page) || 1;
      const limit = Number(req.query.limit) || 50;
      const customerId = req.query.customerId as string | undefined;
      const search = req.query.search as string | undefined;
      const status = req.query.status as string | undefined;
      const jobType = req.query.jobType as
        | "SERVICE"
        | "PDI"
        | "ALL"
        | "HISTORY"
        | undefined;
      const dateFrom = req.query.dateFrom as string | undefined;
      const dateTo = req.query.dateTo as string | undefined;
      let branchId = req.query.branchId as string | undefined;

      if (req.user && !canAccessAllBranches(req.user)) {
        if (!req.user.branchId)
          throw new ForbiddenError("Your account is not assigned to a branch");
        branchId = req.user.branchId;
      }

      const result = await this.serviceService.listJobCards({
        jobType,
        page,
        limit,
        branchId,
        customerId,
        search,
        status,
        unassignedTechnician: req.query.unassignedTechnician === "true",
        dateFrom,
        dateTo,
      });
      res
        .status(200)
        .json({ status: "success", statusCode: 200, data: result });
    } catch (error) {
      next(error);
    }
  };

  requestParts = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const card = await prisma.jobCard.findUnique({
        where: { id: req.params.id },
        select: { branchId: true },
      });
      if (!card) throw new NotFoundError("Job card not found");
      assertBranchOwnership(req, card.branchId);
      await requestJobcardParts(
        req.params.id,
        card.branchId,
        req.user!.userId,
        req.body.requestId,
      );
      res.status(200).json({
        status: "success",
        message: "Parts request queued for the Branch Store Manager",
        data: {},
      });
    } catch (error) {
      next(error);
    }
  };

  getJobCard = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const { id } = req.params;
      const result = await this.serviceService.getJobCard(
        id,
        req.user?.permissions ?? [],
        req.user?.role,
        req.user?.userId,
      );
      assertBranchOwnership(req, result.branchId);
      const latestEstimate = result.estimates?.[0];
      const creditControl = result.customerId && req.user?.permissions.includes(PERMISSIONS.ESTIMATE_READ)
        ? await customerCreditSummary(prisma, result.customerId, latestEstimate?.id,
          canAccessAllBranches(req.user) ? undefined : req.user.branchId ?? null)
        : null;
      const creditChecks = creditControl ? await estimateCreditStatuses(prisma, id) : undefined;
      res.status(200).json({
        status: "success",
        statusCode: 200,
        data: { jobCard: { ...result, creditControl, creditChecks } },
      });
    } catch (error) {
      next(error);
    }
  };

  updateJobCard = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (
        req.user?.role === ROLES.CCU_OFFICER ||
        req.user?.role === ROLES.CCU_MANAGER
      ) {
        throw new ForbiddenError("Only workshop roles can update job cards");
      }
      const { id } = req.params;
      const card = await prisma.jobCard.findUnique({
        where: { id },
        select: { branchId: true },
      });
      assertBranchOwnership(req, card?.branchId);
      const result = await this.serviceService.updateJobCard(
        id,
        req.body,
        req.user?.userId,
      );
      res.status(200).json({
        status: "success",
        statusCode: 200,
        message: "Job card updated successfully",
        data: { jobCard: result },
      });
    } catch (error) {
      next(error);
    }
  };

  addInspection = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (
        req.user?.role === ROLES.CCU_OFFICER ||
        req.user?.role === ROLES.CCU_MANAGER
      ) {
        throw new ForbiddenError("Only workshop roles can add inspections");
      }
      const { id } = req.params;
      const card = await prisma.jobCard.findUnique({
        where: { id },
        select: { branchId: true },
      });
      assertBranchOwnership(req, card?.branchId);
      const result = await this.serviceService.addInspection(id, req.body);
      res.status(201).json({
        status: "success",
        statusCode: 201,
        message: "Inspection added successfully",
        data: { inspection: result },
      });
    } catch (error) {
      next(error);
    }
  };

  addEstimate = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (
        req.user?.role === ROLES.CCU_OFFICER ||
        req.user?.role === ROLES.CCU_MANAGER
      ) {
        throw new ForbiddenError("Only workshop roles can add estimates");
      }
      const { id } = req.params;
      const card = await prisma.jobCard.findUnique({
        where: { id },
        select: { branchId: true },
      });
      assertBranchOwnership(req, card?.branchId);
      const result = await this.serviceService.addEstimate(
        id,
        req.body,
        req.user?.userId,
      );
      res.status(201).json({
        status: "success",
        statusCode: 201,
        message: "Estimate created successfully",
        data: { estimate: result },
      });
    } catch (error) {
      next(error);
    }
  };

  addApproval = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (
        req.user?.role === ROLES.CCU_OFFICER ||
        req.user?.role === ROLES.CCU_MANAGER
      ) {
        throw new ForbiddenError("Only workshop roles can record approvals");
      }
      const { id } = req.params;
      const estimate = await prisma.estimate.findUnique({
        where: { id },
        select: { branchId: true, jobCard: { select: { branchId: true } } },
      });
      assertBranchOwnership(
        req,
        estimate?.jobCard?.branchId ?? estimate?.branchId,
      );
      const result = await this.serviceService.addApproval(
        id,
        req.body,
        req.user?.userId,
        {
          deviceOrIp:
            `${req.ip ?? "unknown"} ${req.get("user-agent") ?? ""}`.slice(
              0,
              1000,
            ),
          allowOverride: [ROLES.ADMIN, ROLES.SUPER_ADMIN].includes(
            req.user!.role as "Admin" | "SuperAdmin",
          ),
        },
      );
      res.status(201).json({
        status: "success",
        statusCode: 201,
        message: "Customer approval recorded successfully",
        data: { approval: result },
      });
    } catch (error) {
      next(error);
    }
  };

  getApprovals = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const { id } = req.params;
      const estimate = await prisma.estimate.findUnique({
        where: { id },
        select: { branchId: true, jobCard: { select: { branchId: true } } },
      });
      assertBranchOwnership(
        req,
        estimate?.jobCard?.branchId ?? estimate?.branchId,
      );
      const result = await this.serviceService.getApprovals(id);
      res.status(200).json({
        status: "success",
        statusCode: 200,
        data: { approvals: result },
      });
    } catch (error) {
      next(error);
    }
  };

  listInspections = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const page = zCoerceNumber(req.query.page, 1);
      const limit = zCoerceNumber(req.query.limit, 10);
      const search = req.query.search as string | undefined;
      const status = req.query.status as string | undefined;
      let branchId = req.query.branchId as string | undefined;

      if (req.user && !canAccessAllBranches(req.user)) {
        if (!req.user.branchId)
          throw new ForbiddenError("Your account is not assigned to a branch");
        branchId = req.user.branchId;
      }

      const result = await this.serviceService.listInspections({
        page,
        limit,
        branchId,
        search,
        status,
      });
      res
        .status(200)
        .json({ status: "success", statusCode: 200, data: result });
    } catch (error) {
      next(error);
    }
  };

  listEstimates = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const page = zCoerceNumber(req.query.page, 1);
      const limit = zCoerceNumber(req.query.limit, 10);
      const search = req.query.search as string | undefined;
      const status = req.query.status as string | undefined;
      let branchId = req.query.branchId as string | undefined;

      if (req.user && !canAccessAllBranches(req.user)) {
        if (!req.user.branchId)
          throw new ForbiddenError("Your account is not assigned to a branch");
        branchId = req.user.branchId;
      }

      const result = await this.serviceService.listEstimates({
        page,
        limit,
        branchId,
        search,
        status,
      });
      res
        .status(200)
        .json({ status: "success", statusCode: 200, data: result });
    } catch (error) {
      next(error);
    }
  };
}

function zCoerceNumber(val: unknown, fallback: number): number {
  if (val === undefined || val === null) return fallback;
  const num = Number(val);
  return isNaN(num) ? fallback : num;
}

export default ServiceController;

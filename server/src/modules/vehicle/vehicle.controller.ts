import { Request, Response, NextFunction } from 'express';
import { VehicleService } from './vehicle.service';
import { directoryBranchFilter } from '../../middleware/authorize';

export class VehicleController {
  private vehicleService: VehicleService;

  constructor() {
    this.vehicleService = new VehicleService();
  }

  getVehicles = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const page = Number(req.query.page) || 1;
      const limit = Number(req.query.limit) || 10;
      const search = req.query.search as string | undefined;
      const customerId = req.query.customerId as string | undefined;
      const previousOwnerId = req.query.previousOwnerId as string | undefined;
      const result = await this.vehicleService.listVehicles({ page, limit, search, customerId, previousOwnerId, branchId: directoryBranchFilter(req) });

      res.status(200).json({
        status: 'success',
        statusCode: 200,
        data: {
          vehicles: result.vehicles,
          meta: result.meta,
        },
      });
    } catch (error) {
      next(error);
    }
  };

  getVehicle = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { id } = req.params;
      const result = await this.vehicleService.getVehicle(id);

      res.status(200).json({
        status: 'success',
        statusCode: 200,
        data: {
          vehicle: result,
        },
      });
    } catch (error) {
      next(error);
    }
  };

  createVehicle = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const createdById = req.user?.userId;
      const result = await this.vehicleService.createVehicle({ ...req.body, createdById });

      res.status(201).json({
        status: 'success',
        statusCode: 201,
        message: 'Vehicle registered successfully',
        data: {
          vehicle: result,
        },
      });
    } catch (error) {
      next(error);
    }
  };

  updateVehicle = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { id } = req.params;
      // Identity fields need vehicle:identity:update and a reason (vehicle-identity.ts).
      const result = await this.vehicleService.updateVehicle(id, req.body, req.user!);

      res.status(200).json({
        status: 'success',
        statusCode: 200,
        message: 'Vehicle updated successfully',
        data: {
          vehicle: result,
        },
      });
    } catch (error) {
      next(error);
    }
  };

  getIdentityHistory = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const history = await this.vehicleService.getIdentityHistory(req.params.id);
      res.status(200).json({ status: 'success', statusCode: 200, data: { history } });
    } catch (error) {
      next(error);
    }
  };

  deleteVehicle = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { id } = req.params;
      await this.vehicleService.deleteVehicle(id);

      res.status(200).json({
        status: 'success',
        statusCode: 200,
        message: 'Vehicle deleted successfully',
      });
    } catch (error) {
      next(error);
    }
  };

  addVehicleImage = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { id } = req.params;
      const result = await this.vehicleService.addVehicleImage(id, req.body);

      res.status(201).json({
        status: 'success',
        statusCode: 201,
        message: 'Vehicle image added successfully',
        data: {
          image: result,
        },
      });
    } catch (error) {
      next(error);
    }
  };

  getVehicleImages = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { id } = req.params;
      const result = await this.vehicleService.getVehicleImages(id);

      res.status(200).json({
        status: 'success',
        statusCode: 200,
        data: {
          images: result,
        },
      });
    } catch (error) {
      next(error);
    }
  };

  addVehicleOwnership = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { id } = req.params;
      const result = await this.vehicleService.addVehicleOwnership(id, req.body, req.user?.userId);

      res.status(201).json({
        status: 'success',
        statusCode: 201,
        message: 'Vehicle ownership record created successfully',
        data: {
          ownership: result,
        },
      });
    } catch (error) {
      next(error);
    }
  };

  getVehicleOwnerships = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { id } = req.params;
      const result = await this.vehicleService.getVehicleOwnerships(id);

      res.status(200).json({
        status: 'success',
        statusCode: 200,
        data: {
          ownerships: result,
        },
      });
    } catch (error) {
      next(error);
    }
  };
}

export default VehicleController;

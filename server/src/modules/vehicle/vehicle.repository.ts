import { serviceHistoryWhere } from '../pdi/pdi.logic';
import prisma from '../../prisma/client';
import { Prisma, Vehicle, VehicleImage, VehicleOwnership } from '@prisma/client';

export class VehicleRepository {
  async listVehicles(params: { skip: number; take: number; search?: string; branchId?: string; createdById?: string; customerId?: string; previousOwnerId?: string }) {
    const where: Record<string, any> = {};

    if (params.search) {
      where.OR = [
        { vin: { contains: params.search, mode: 'insensitive' } },
        { registrationNumber: { contains: params.search, mode: 'insensitive' } },
        { make: { contains: params.search, mode: 'insensitive' } },
        { model: { contains: params.search, mode: 'insensitive' } },
        { color: { contains: params.search, mode: 'insensitive' } },
      ];
    }

    if (params.customerId) {
      where.customerId = params.customerId;
    }

    // Vehicles the customer owned before (a Previous ownership) and no longer owns.
    if (params.previousOwnerId) {
      where.ownerships = { some: { customerId: params.previousOwnerId, status: 'Previous' } };
      where.AND = [{ OR: [{ customerId: null }, { customerId: { not: params.previousOwnerId } }] }];
    }

    if (params.branchId) {
      where.customer = { branchId: params.branchId };
    }

    const [vehicles, total] = await Promise.all([
      prisma.vehicle.findMany({
        where,
        skip: params.skip,
        take: params.take,
        include: {
          customer: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              companyName: true,
              email: true,
              branchId: true,
            },
          },
          createdBy: {
            select: { id: true, firstName: true, lastName: true },
          },
          images: true,
          ownerships: { include: { customer: { select: { id: true, firstName: true, lastName: true, companyName: true } } }, orderBy: { purchaseDate: 'desc' } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.vehicle.count({ where }),
    ]);

    return { vehicles, total };
  }

  /** includePdi: the "Include PDI in vehicle history" setting; PDI jobs are left out by default. */
  async findVehicleById(id: string, includePdi = false) {
    return prisma.vehicle.findUnique({
      where: { id },
      include: {
        vehicleModel: {
          select: { id: true, code: true, make: true, name: true, warrantyDays: true, warrantyKm: true, warrantyCovered: true },
        },
        customer: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            phoneNumber: true,
            branchId: true,
          },
        },
        jobCards: { where: serviceHistoryWhere(includePdi), select: { id: true, jobNumber: true, jobType: true, createdAt: true, mileage: true, status: true, description: true, workDone: true, isRepeat: true, repeatRecord: { select: { id: true, status: true, source: true } } }, orderBy: { createdAt: 'desc' } },
        catalogue: { include: { parent: true } },
        images: true,
        ownerships: { include: { customer: { select: { id: true, firstName: true, lastName: true, companyName: true } } }, orderBy: { purchaseDate: 'desc' } },
      },
    });
  }

  async createVehicle(data: {
    customerId: string;
    vin: string;
    registrationNumber?: string;
    make?: string;
    model?: string;
    year?: number;
    trim?: string;
    color?: string;
    vehicleModelId?: string;
    saleDate?: Date;
    ownershipStatus?: string;
    createdById?: string;
  }): Promise<Vehicle> {
    return prisma.vehicle.create({
      data: { ...data, customModel: data.model?.trim() || 'Unspecified (legacy)', customMake: data.make },
    });
  }

  async updateVehicle(id: string, data: Prisma.VehicleUncheckedUpdateInput): Promise<Vehicle> {
    return prisma.vehicle.update({
      where: { id },
      data,
    });
  }

  async deleteVehicle(id: string): Promise<void> {
    await prisma.vehicle.delete({ where: { id } });
  }

  async addImage(data: {
    vehicleId: string;
    url: string;
    type?: string;
    metadata?: Prisma.InputJsonValue | Prisma.NullableJsonNullValueInput;
  }): Promise<VehicleImage> {
    return prisma.vehicleImage.create({
      data,
    });
  }

  async listImages(vehicleId: string): Promise<VehicleImage[]> {
    return prisma.vehicleImage.findMany({
      where: { vehicleId },
      orderBy: { uploadedAt: 'desc' },
    });
  }

  async addOwnership(data: {
    vehicleId: string;
    customerId: string;
    ownershipType?: string;
    purchaseDate: Date;
    saleDate?: Date;
    status?: string;
  }): Promise<VehicleOwnership> {
    return prisma.vehicleOwnership.create({
      data,
    });
  }

  async listOwnerships(vehicleId: string): Promise<VehicleOwnership[]> {
    return prisma.vehicleOwnership.findMany({
      where: { vehicleId },
      orderBy: { purchaseDate: 'desc' },
    });
  }
}

import prisma from '../../prisma/client';
import { Customer, CustomerDocument, ServiceHistory, Prisma } from '@prisma/client';
import { LEGACY_PLACEHOLDER, NOT_LEGACY_PLACEHOLDER } from './customer-placeholder';

export class CustomerRepository {
  async listCustomers(params: { skip: number; take: number; search?: string; category?: string; branchId?: string; createdById?: string; deleted?: boolean }) {
    // Migration stand-ins for customers deleted in legacy: hidden unless asked for, then shown on their own.
    const where: Prisma.CustomerWhereInput = { mergedIntoId: null, AND: [params.deleted ? LEGACY_PLACEHOLDER : NOT_LEGACY_PLACEHOLDER] };
    if (params.branchId) where.branchId = params.branchId;
    if (params.category) {
      where.type = params.category;
      where.partyStatus = { not: 'VENDOR' };
    }

    if (params.search) {
      const nameParts = params.search.trim().split(/\s+/);
      where.OR = [
        ...(nameParts.length > 1 ? [{ firstName: { contains: nameParts[0], mode: 'insensitive' as const }, lastName: { contains: nameParts.slice(1).join(' '), mode: 'insensitive' as const } }] : []),
        { code: { contains: params.search, mode: 'insensitive' } },
        { companyName: { contains: params.search, mode: 'insensitive' } },
        { vehicles: { some: { OR: [{ vin: { contains: params.search, mode: 'insensitive' } }, { registrationNumber: { contains: params.search, mode: 'insensitive' } }] } } },
        { email: { contains: params.search, mode: 'insensitive' } },
        { firstName: { contains: params.search, mode: 'insensitive' } },
        { lastName: { contains: params.search, mode: 'insensitive' } },
        { phoneNumber: { contains: params.search, mode: 'insensitive' } },
      ];
    }

    const [customers, total] = await Promise.all([
      prisma.customer.findMany({
        where,
        skip: params.skip,
        take: params.take,
        orderBy: { createdAt: 'desc' },
        include: {
          createdBy: {
            select: { id: true, firstName: true, lastName: true },
          },
        },
      }),
      prisma.customer.count({ where }),
    ]);

    return { customers, total };
  }

  async findCustomerById(id: string) {
    return prisma.customer.findUnique({
      where: { id },
      include: {
        vehicles: true,
        documents: { omit: { contentBase64: true } },
        serviceHistory: true,
        account: {
          select: {
            id: true,
            isActive: true,
            lastLoginAt: true,
            createdAt: true,
          },
        },
        tallyLedger: true,
      },
    });
  }

  async createCustomerProfile(data: {
    firstName: string;
    lastName: string;
    email: string;
    phoneNumber?: string;
    dateOfBirth?: Date;
    driverLicenseNumber?: string;
    address?: string;
    city?: string;
    state?: string;
    country?: string;
    preferredContactMethod?: string;
    branchId: string;
    createdById?: string;
  }): Promise<Customer> {
    return prisma.customer.create({
      data,
    });
  }

  async updateCustomer(id: string, data: Partial<Customer>): Promise<Customer> {
    return prisma.customer.update({
      where: { id },
      data,
    });
  }

  async addDocument(data: {
    customerId: string;
    type: string;
    url: string;
    metadata?: Prisma.InputJsonValue | Prisma.NullableJsonNullValueInput;
  }): Promise<CustomerDocument> {
    return prisma.customerDocument.create({
      data,
    });
  }

  async listDocuments(customerId: string) {
    return prisma.customerDocument.findMany({
      omit: { contentBase64: true },
      where: { customerId },
      orderBy: { uploadedAt: 'desc' },
    });
  }

  async addServiceHistory(data: {
    customerId: string;
    serviceDate: Date;
    description: string;
    vehicleInfo?: string;
    status: string;
    amount?: number;
  }): Promise<ServiceHistory> {
    return prisma.serviceHistory.create({
      data,
    });
  }

  async listServiceHistory(customerId: string): Promise<ServiceHistory[]> {
    return prisma.serviceHistory.findMany({
      where: { customerId },
      orderBy: { serviceDate: 'desc' },
    });
  }
}

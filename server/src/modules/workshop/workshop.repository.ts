import prisma from "../../prisma/client";

export class WorkshopRepository {
  async findJobCardById(id: string) {
    return prisma.jobCard.findUnique({
      where: { id },
      select: { billedAt: true, status: true, branchId: true },
    });
  }

  async listTechnicians(params: {
    skip?: number;
    take?: number;
    branchId?: string;
    search?: string;
    activeOnly?: boolean;
  }) {
    const where: Record<string, unknown> = {
      role: { is: { name: "Technician" } },
      ...(params.activeOnly ? { isActive: true } : {}),
    };

    if (params.branchId) {
      where.branchId = params.branchId;
    }

    if (params.search) {
      where.OR = [
        { firstName: { contains: params.search, mode: "insensitive" } },
        { lastName: { contains: params.search, mode: "insensitive" } },
        { email: { contains: params.search, mode: "insensitive" } },
      ];
    }

    return prisma.user.findMany({
      where,
      skip: params.skip,
      take: params.take,
      select: {
        id: true,
        firstName: true,
        lastName: true,
        email: true,
        phoneNumber: true,
        isActive: true,
        branchId: true,
        branch: { select: { id: true, name: true } },
        createdAt: true,
        // The workshop team (legacy empgroup) shown as a tag on the diagnosis allocation list.
        employee: { select: { team: { select: { description: true } } } },
        _count: {
          select: {
            technicianAssignments: {
              where: {
                status: {
                  notIn: ["Completed", "Cancelled", "DELIVERED", "CANCELLED"],
                },
              },
            },
          },
        },
      },
      orderBy: { createdAt: "desc" },
    });
  }
}

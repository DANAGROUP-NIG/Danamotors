import { Prisma } from '@prisma/client';
import { z } from 'zod';
import prisma from '../../prisma/client';
import { BadRequestError, NotFoundError } from '../../shared/errors/appError';
import { FIXED_PARENT_KINDS, MASTER_PARENTS, MasterKind, parseAttributes, SERVICE_CATEGORIES } from './master-kinds';
import { defaultServiceCategory } from './service-type.defaults';
import { masterBody, listMasterSchema } from './workshop-master.validation';
import { assertLinksForKind, vehicleDataForModelChange, vehicleDataForVariantChange } from '../vehicle-catalog/vehicle-master.logic';
type MasterInput = z.infer<typeof masterBody>;
// A link change rewrites every vehicle of a model or variant (and the vehicle change-log trigger fires per row).
const LINK_TX_OPTIONS = { timeout: 60_000, maxWait: 10_000 };
type Links = { catalogModelId: string | null; warrantyModelId: string | null; catalogGenerationId: string | null; catalogEngineId: string | null };

// Service types carry one of the fixed MIS categories; other kinds (e.g. bay group) keep free text.
function assertServiceCategory(kind: string, category: string | null | undefined) {
  if (kind === 'SERVICE_TYPE' && category && !(SERVICE_CATEGORIES as readonly string[]).includes(category))
    throw new BadRequestError(`Service category must be one of ${SERVICE_CATEGORIES.join(', ')}`);
}

const parentSelect = {
  select: {
    id: true,
    kind: true,
    code: true,
    description: true,
    // A variant's generation is chosen within its model's catalogue model.
    catalogModelId: true,
  },
};

export async function requireMaster(tx: Prisma.TransactionClient, id: string, kind: string) {
  const master = await tx.workshopMaster.findFirst({
    where: {
      id,
      kind,
      active: true,
    },
  });

  if (!master)
    throw new BadRequestError(`Select an active ${kind.toLowerCase().replace('_', ' ')}`);

  return master;
}

export class WorkshopMasterService {
  async list(query: z.infer<typeof listMasterSchema>['query']) {
    const where: Prisma.WorkshopMasterWhereInput = {
      kind: query.kind,
      parentId: query.parentId,

      ...(query.includeInactive === 'true' ? {} : {
        active: true,
      }),

      ...(query.search ? {
        OR: ['code', 'description'].map(key => ({
          [key]: {
            contains: query.search,
            mode: 'insensitive',
          },
        })),
      } : {}),
    };

    const [items, total] = await Promise.all([prisma.workshopMaster.findMany({
      where,

      orderBy: [{
        kind: 'asc',
      }, {
        code: 'asc',
      }],

      skip: (query.page - 1) * query.limit,
      take: query.limit,
      include: {
        parent: parentSelect,
      },
    }), prisma.workshopMaster.count({
      where,
    })]);

    return {
      items,

      meta: {
        total,
        page: query.page,
        limit: query.limit,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  }

  private async validateParent(kind: MasterKind, parentId: string | null | undefined) {
    const rule = MASTER_PARENTS[kind];

    if (rule) {
      if (!parentId) {
        if (rule.required)
          throw new BadRequestError(`${kind} requires a ${rule.kind}`);
        return;
      }

      await requireMaster(prisma, parentId, rule.kind);
    } else if (parentId)
      throw new BadRequestError('This master cannot have a parent');
  }

  /** Checks a model's or variant's links against the Kia catalogue and the warranty policies. */
  private async validateLinks(db: Prisma.TransactionClient, kind: MasterKind, links: Links, parentId: string | null | undefined) {
    assertLinksForKind(kind, links);
    if (kind === 'MODEL') {
      if (links.catalogModelId && !(await db.vehicleCatalogModel.findUnique({ where: { id: links.catalogModelId }, select: { id: true } })))
        throw new BadRequestError('Choose a model from the Kia catalogue');
      if (links.warrantyModelId) {
        const policy = await db.vehicleModel.findUnique({ where: { id: links.warrantyModelId }, select: { isActive: true } });
        if (!policy?.isActive) throw new BadRequestError('Choose an active warranty model');
      }
    }
    if (kind === 'VARIANT' && links.catalogGenerationId) {
      const parent = parentId ? await db.workshopMaster.findUnique({ where: { id: parentId }, select: { catalogModelId: true } }) : null;
      if (!parent?.catalogModelId)
        throw new BadRequestError('Link this model to the Kia catalogue before choosing a generation for its variant');
      const generation = await db.vehicleCatalogGeneration.findUnique({ where: { id: links.catalogGenerationId }, select: { modelId: true } });
      if (generation?.modelId !== parent.catalogModelId)
        throw new BadRequestError('Choose a generation of the catalogue model linked to this model');
      if (links.catalogEngineId) {
        const engine = await db.vehicleCatalogEngine.findUnique({ where: { id: links.catalogEngineId }, select: { generationId: true } });
        if (engine?.generationId !== links.catalogGenerationId)
          throw new BadRequestError('Choose an engine of the selected generation');
      }
    }
  }

  async create(data: MasterInput) {
    if (data.kind !== 'SERVICE_TYPE' && (data.displayOrder !== undefined || data.preDelivery !== undefined || data.isPeriodicMaintenance !== undefined))
      throw new BadRequestError('Display order, pre-delivery and periodic maintenance apply only to service types');
    assertServiceCategory(data.kind, data.category);
    await this.validateParent(data.kind, data.parentId);
    await this.validateLinks(prisma, data.kind, {
      catalogModelId: data.catalogModelId ?? null, warrantyModelId: data.warrantyModelId ?? null,
      catalogGenerationId: data.catalogGenerationId ?? null, catalogEngineId: data.catalogEngineId ?? null,
    }, data.parentId);
    const { attributes, ...rest } = data;

    return prisma.workshopMaster.create({
      data: {
        ...rest,
        category: data.kind === 'SERVICE_TYPE' && rest.category === undefined ? defaultServiceCategory(rest.code, rest.freeService, rest.preDelivery) : rest.category,
        attributes: (parseAttributes(data.kind, attributes) ?? undefined) as Prisma.InputJsonValue | undefined,
      },

      include: {
        parent: parentSelect,
      },
    });
  }

  async update(id: string, data: Partial<Omit<MasterInput, 'kind'>>) {
    const existing = await prisma.workshopMaster.findUnique({
      where: {
        id,
      },
    });

    if (!existing)
      throw new NotFoundError('Master not found');
    if (existing.kind !== 'SERVICE_TYPE' && (data.displayOrder !== undefined || data.preDelivery !== undefined || data.isPeriodicMaintenance !== undefined))
      throw new BadRequestError('Display order, pre-delivery and periodic maintenance apply only to service types');

    const kind = existing.kind as MasterKind;
    assertServiceCategory(kind, data.category);

    if (data.parentId !== undefined && data.parentId !== existing.parentId) {
      // Reparenting would silently change the meaning of existing vehicles and rates.
      if (FIXED_PARENT_KINDS.includes(kind))
        throw new BadRequestError('Create a new catalogue entry to change its parent');
      await this.validateParent(kind, data.parentId);
    }

    const { attributes, ...rest } = data;
    const merged = attributes === undefined ? undefined : attributes === null ? null : parseAttributes(kind, {
      ...(existing.attributes && typeof existing.attributes === 'object' ? existing.attributes as Record<string, unknown> : {}),
      ...attributes,
    });

    const pick = <K extends keyof Links>(key: K) => (data[key] === undefined ? existing[key] : data[key]) ?? null;
    const links: Links = {
      catalogModelId: pick('catalogModelId'), warrantyModelId: pick('warrantyModelId'),
      catalogGenerationId: pick('catalogGenerationId'), catalogEngineId: pick('catalogEngineId'),
    };

    return prisma.$transaction(async tx => {
      await this.validateLinks(tx, kind, links, existing.parentId);
      if (kind === 'MODEL' && links.catalogModelId !== existing.catalogModelId) {
        const variants = await tx.workshopMaster.count({ where: { parentId: id, kind: 'VARIANT', catalogGenerationId: { not: null } } });
        if (variants)
          throw new BadRequestError(`${variants} ${variants === 1 ? 'variant of this model uses a generation' : 'variants of this model use generations'} of its current catalogue model. Clear the generation on ${variants === 1 ? 'it' : 'them'} first`);
      }

      const updated = await tx.workshopMaster.update({
        where: {
          id,
        },

        data: {
          ...rest,
          attributes: merged === null ? Prisma.DbNull : merged as Prisma.InputJsonValue | undefined,
        },

        include: {
          parent: parentSelect,
        },
      });

      // Vehicles of this model or variant follow the new links (vehicle-master.logic.ts).
      const change = kind === 'MODEL'
        ? vehicleDataForModelChange(existing, links, { make: await this.makeOf(tx, existing.parentId), model: updated.description })
        : kind === 'VARIANT' ? vehicleDataForVariantChange(existing, links) : null;
      const vehiclesUpdated = change ? (await tx.vehicle.updateMany({
        where: kind === 'MODEL' ? { catalogue: { parentId: id } } : { catalogueId: id },
        data: change,
      })).count : 0;

      return { ...updated, vehiclesUpdated };
    }, LINK_TX_OPTIONS);
  }

  /** The make name above a model (model, product, make). */
  private async makeOf(db: Prisma.TransactionClient, productId: string | null) {
    if (!productId) return '';
    const product = await db.workshopMaster.findUnique({ where: { id: productId }, select: { parent: { select: { description: true } } } });
    return product?.parent?.description ?? '';
  }

  private async requireDefect(id: string) {
    const defect = await prisma.workshopMaster.findFirst({
      where: {
        id,
        // Model estimates apply to service complaints and PDI defects alike.
        kind: { in: ['COMPLAINT', 'PDI_DEFECT'] },
      },
    });

    if (!defect)
      throw new NotFoundError('Defect not found');
  }

  async listEstimates(defectId: string) {
    await this.requireDefect(defectId);

    return prisma.defectModelEstimate.findMany({
      where: {
        defectId,
      },

      include: {
        model: parentSelect,
      },

      orderBy: {
        model: {
          code: 'asc',
        },
      },
    });
  }

  async saveEstimate(defectId: string, modelId: string, amounts: { partAmount: number; oilAmount: number; labourAmount: number }) {
    await this.requireDefect(defectId);
    await requireMaster(prisma, modelId, 'MODEL');

    return prisma.defectModelEstimate.upsert({
      where: {
        defectId_modelId: {
          defectId,
          modelId,
        },
      },

      create: {
        defectId,
        modelId,
        ...amounts,
      },

      update: amounts,

      include: {
        model: parentSelect,
      },
    });
  }

  async removeEstimate(defectId: string, modelId: string) {
    const { count } = await prisma.defectModelEstimate.deleteMany({
      where: {
        defectId,
        modelId,
      },
    });

    if (!count)
      throw new NotFoundError('Estimate not found');
  }
}

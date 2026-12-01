import { Prisma } from '@prisma/client';
import prisma from '../../prisma/client';
import { BadRequestError, NotFoundError } from '../../shared/errors/appError';
import { vehicleIdentityFromVariant } from './vehicle-master.logic';

type Colour = { id: string; code: string; description: string; active: boolean };
type Variant = {
  id: string; code: string; description: string; modelId: string;
  make: string; model: string; product: string; active: boolean;
  catalogModelId: string | null; warrantyModelId: string | null;
  catalogGenerationId: string | null; catalogEngineId: string | null;
};
type VariantDetail = Variant & { colours: Colour[] };

const engineSummary = {
  id: true, label: true, fuelType: true, transmission: true, drivetrain: true,
  powerHp: true, cylinders: true, displacementCc: true,
} as const;

// Fixed-depth joins use primary keys; the kind/code index narrows variants.
// Search returns compact rows and never performs a separate count query.
const hierarchy = Prisma.sql`
  FROM "WorkshopMaster" v
  JOIN "WorkshopMaster" m ON m.id = v."parentId" AND m.kind = 'MODEL'
  JOIN "WorkshopMaster" p ON p.id = m."parentId" AND p.kind = 'PRODUCT'
  JOIN "WorkshopMaster" mk ON mk.id = p."parentId" AND mk.kind = 'MAKE'
`;
const fields = Prisma.sql`
  v.id, v.code, v.description, m.id AS "modelId",
  mk.description AS make, m.description AS model, p.description AS product,
  (v.active AND m.active AND p.active AND mk.active) AS active,
  m."catalogModelId", m."warrantyModelId", v."catalogGenerationId", v."catalogEngineId"
`;

export class WorkshopVehicleCatalog {
  async search(search: string, limit: number, db: Prisma.TransactionClient = prisma) {
    const tokens = search.trim().split(/\s+/).filter(Boolean);
    const filters = tokens.map(token => Prisma.sql`
      strpos(lower(concat_ws(' ', mk.code, mk.description, p.code, p.description,
        m.code, m.description, v.code, v.description)), lower(${token})) > 0
    `);
    const items = await db.$queryRaw<Variant[]>(Prisma.sql`
      SELECT ${fields} ${hierarchy}
      WHERE v.kind = 'VARIANT' AND v.active AND m.active AND p.active AND mk.active
        ${filters.length ? Prisma.sql`AND ${Prisma.join(filters, ' AND ')}` : Prisma.empty}
      ORDER BY mk.code, m.code, v.code, v.id LIMIT ${limit}
    `);
    return { items };
  }

  async detail(id: string, db: Prisma.TransactionClient = prisma) {
    const rows = await db.$queryRaw<VariantDetail[]>(Prisma.sql`
      SELECT ${fields}, COALESCE((
        SELECT jsonb_agg(jsonb_build_object('id', c.id, 'code', c.code,
          'description', c.description, 'active', c.active) ORDER BY c.code)
        FROM "WorkshopMaster" c WHERE c.kind = 'COLOUR' AND c."parentId" = m.id
      ), '[]'::jsonb) AS colours
      ${hierarchy} WHERE v.kind = 'VARIANT' AND v.id = ${id}
    `);
    if (!rows.length) throw new NotFoundError('Catalogue variant not found');
    return rows[0];
  }

  /** The warranty policy a variant's vehicles take, from its model; null when the model has none. */
  async warrantyModelOf(db: Prisma.TransactionClient, catalogueId: string) {
    const [row] = await db.$queryRaw<{ warrantyModelId: string | null }[]>(Prisma.sql`
      SELECT m."warrantyModelId" FROM "WorkshopMaster" v JOIN "WorkshopMaster" m ON m.id = v."parentId"
      WHERE v.id = ${catalogueId} AND v.kind = 'VARIANT'
    `);
    return row?.warrantyModelId ?? null;
  }

  /** The variant with its specifications and warranty policy, for showing on a vehicle. */
  async detailWithSpecs(id: string) {
    const variant = await this.detail(id);
    const [catalogModel, generation, engine, warrantyModel] = await Promise.all([
      variant.catalogModelId ? prisma.vehicleCatalogModel.findUnique({ where: { id: variant.catalogModelId }, select: { id: true, name: true } }) : null,
      variant.catalogGenerationId ? prisma.vehicleCatalogGeneration.findUnique({ where: { id: variant.catalogGenerationId }, select: { id: true, name: true, yearStart: true, yearEnd: true, bodyType: true } }) : null,
      variant.catalogEngineId ? prisma.vehicleCatalogEngine.findUnique({ where: { id: variant.catalogEngineId }, select: engineSummary }) : null,
      variant.warrantyModelId ? prisma.vehicleModel.findUnique({ where: { id: variant.warrantyModelId }, select: { id: true, code: true, name: true, isActive: true } }) : null,
    ]);
    return { ...variant, catalogue: { model: catalogModel, generation, engine }, warrantyModel };
  }

  async identity(db: Prisma.TransactionClient, catalogueId: string, colourId?: string | null) {
    if (!colourId) throw new BadRequestError('Select a catalogue colour');
    const variant = await this.detail(catalogueId, db);
    if (!variant.active) throw new BadRequestError('Select an active catalogue variant');
    const colour = variant.colours.find(item => item.id === colourId && item.active);
    if (!colour) throw new BadRequestError('Select an active colour belonging to the selected model');
    return vehicleIdentityFromVariant({
      catalogueId, colourId, make: variant.make, model: variant.model, variant: variant.description, colour: colour.description,
      catalogModelId: variant.catalogModelId, warrantyModelId: variant.warrantyModelId,
      catalogGenerationId: variant.catalogGenerationId, catalogEngineId: variant.catalogEngineId,
    });
  }
}

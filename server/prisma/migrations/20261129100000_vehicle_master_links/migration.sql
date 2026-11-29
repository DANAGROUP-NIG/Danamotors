-- One vehicle master: workshop MODEL and VARIANT rows link to the Kia catalogue and the warranty policy,
-- so a vehicle's catalogue model, generation, engine and warranty model all follow from its variant.
-- Additive: nullable columns, indexes, foreign keys and kind checks.

-- AlterTable
ALTER TABLE "WorkshopMaster" ADD COLUMN     "catalogEngineId" TEXT,
ADD COLUMN     "catalogGenerationId" TEXT,
ADD COLUMN     "catalogModelId" TEXT,
ADD COLUMN     "warrantyModelId" TEXT;

-- CreateIndex
CREATE INDEX "WorkshopMaster_catalogModelId_idx" ON "WorkshopMaster"("catalogModelId");

-- CreateIndex
CREATE INDEX "WorkshopMaster_warrantyModelId_idx" ON "WorkshopMaster"("warrantyModelId");

-- CreateIndex
CREATE INDEX "WorkshopMaster_catalogGenerationId_idx" ON "WorkshopMaster"("catalogGenerationId");

-- CreateIndex
CREATE INDEX "WorkshopMaster_catalogEngineId_idx" ON "WorkshopMaster"("catalogEngineId");

-- AddForeignKey
ALTER TABLE "WorkshopMaster" ADD CONSTRAINT "WorkshopMaster_catalogModelId_fkey" FOREIGN KEY ("catalogModelId") REFERENCES "VehicleCatalogModel"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkshopMaster" ADD CONSTRAINT "WorkshopMaster_warrantyModelId_fkey" FOREIGN KEY ("warrantyModelId") REFERENCES "VehicleModel"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkshopMaster" ADD CONSTRAINT "WorkshopMaster_catalogGenerationId_fkey" FOREIGN KEY ("catalogGenerationId") REFERENCES "VehicleCatalogGeneration"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkshopMaster" ADD CONSTRAINT "WorkshopMaster_catalogEngineId_fkey" FOREIGN KEY ("catalogEngineId") REFERENCES "VehicleCatalogEngine"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Links belong to one kind each: catalogue model and warranty policy on MODEL, generation and engine on VARIANT.
ALTER TABLE "WorkshopMaster" ADD CONSTRAINT "WorkshopMaster_model_links_kind"
  CHECK (kind = 'MODEL' OR ("catalogModelId" IS NULL AND "warrantyModelId" IS NULL));
ALTER TABLE "WorkshopMaster" ADD CONSTRAINT "WorkshopMaster_variant_links_kind"
  CHECK (kind = 'VARIANT' OR ("catalogGenerationId" IS NULL AND "catalogEngineId" IS NULL));
-- An engine is only chosen within a generation.
ALTER TABLE "WorkshopMaster" ADD CONSTRAINT "WorkshopMaster_engine_needs_generation"
  CHECK ("catalogEngineId" IS NULL OR "catalogGenerationId" IS NOT NULL);

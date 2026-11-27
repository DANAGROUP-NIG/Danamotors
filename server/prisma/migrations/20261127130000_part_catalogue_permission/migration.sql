-- Mobis catalogue moved to Settings → Mobis Catalogue: viewing it, loading the Mobis price list and
-- creating a part from it (Part Query "Create part") need partcatalogue:manage, held by Admin and
-- SuperAdmin only (SuperAdmin also passes every check). Part Query's catalogue lookup is unchanged.
-- Additive and idempotent.
INSERT INTO "Permission" ("id", "name", "description", "createdAt")
VALUES (gen_random_uuid()::text, 'partcatalogue:manage', 'View the Mobis catalogue, load the Mobis price list and create parts from it', CURRENT_TIMESTAMP)
ON CONFLICT ("name") DO NOTHING;

INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT r.id, p.id FROM "Role" r JOIN "Permission" p ON p.name = 'partcatalogue:manage'
WHERE r.name IN ('Admin', 'SuperAdmin')
ON CONFLICT DO NOTHING;

-- Mobis catalogue moved to Settings → Mobis Catalogue. Only its bulk upload (loading the Mobis price list)
-- needs partcatalogue:manage, held by Admin and SuperAdmin (SuperAdmin also passes every check). Viewing the
-- catalogue (sparepart:read) and Part Query's "Create part" from it (sparepart:create) are unchanged.
-- Additive and idempotent.
INSERT INTO "Permission" ("id", "name", "description", "createdAt")
VALUES (gen_random_uuid()::text, 'partcatalogue:manage', 'Load the Mobis price list into the Mobis catalogue (bulk upload)', CURRENT_TIMESTAMP)
ON CONFLICT ("name") DO NOTHING;

INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT r.id, p.id FROM "Role" r JOIN "Permission" p ON p.name = 'partcatalogue:manage'
WHERE r.name IN ('Admin', 'SuperAdmin')
ON CONFLICT DO NOTHING;

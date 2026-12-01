BEGIN;

INSERT INTO "Role" (id, name, "updatedAt")
VALUES (gen_random_uuid()::text, 'Credit Manager', CURRENT_TIMESTAMP)
ON CONFLICT (name) DO NOTHING;

INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT role.id, permission.id
FROM "Role" role
CROSS JOIN "Permission" permission
WHERE role.name = 'Credit Manager'
  AND permission.name IN ('creditcontrol:view', 'creditcontrol:export', 'creditcontrol:onboard',
    'creditcontrol:request:recommend', 'creditcontrol:check:decide', 'customer:read')
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

COMMIT;

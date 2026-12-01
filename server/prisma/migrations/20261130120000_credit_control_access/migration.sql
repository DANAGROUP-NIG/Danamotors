BEGIN;

INSERT INTO "Permission" (id, name)
SELECT gen_random_uuid()::text, name
FROM (VALUES ('creditcontrol:view'), ('creditcontrol:export'), ('creditcontrol:onboard'),
  ('creditcontrol:request:recommend')) AS new_permissions(name)
ON CONFLICT (name) DO NOTHING;

INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT role.id, permission.id
FROM "Role" role
CROSS JOIN "Permission" permission
WHERE (
  role.name IN ('CreditControl', 'AccountManager', 'GeneralAccountManager', 'SuperAdmin')
  AND permission.name IN ('creditcontrol:view', 'creditcontrol:export', 'creditcontrol:onboard', 'creditcontrol:request:recommend')
) OR (role.name = 'Admin' AND permission.name = 'creditcontrol:view')
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

COMMIT;

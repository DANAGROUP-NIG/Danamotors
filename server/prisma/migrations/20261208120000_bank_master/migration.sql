-- Finance → Banks (legacy Bank Master). Finance adds, renames and deactivates receiving banks.
INSERT INTO "Permission" ("id", "name", "description", "createdAt")
VALUES (gen_random_uuid()::text, 'bank:manage', 'Add, rename, deactivate and reactivate the receiving banks offered on receipts', CURRENT_TIMESTAMP)
ON CONFLICT ("name") DO NOTHING;

-- SuperAdmin (every permission) and Accountant.
INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT r."id", p."id" FROM "Role" r JOIN "Permission" p ON p."name" = 'bank:manage'
WHERE r."name" = ANY (ARRAY['SuperAdmin', 'Accountant'])
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

-- The department roles built on Accountant inherit it in ROLE_PERMISSIONS.
INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT r."id", p."id"
FROM (VALUES
  ('AccountOfficer', 'bank:manage'),
  ('AccountManager', 'bank:manage'),
  ('GeneralAccountManager', 'bank:manage')
) AS grants(role_name, permission_name)
JOIN "Role" r ON r."name" = grants.role_name
JOIN "Permission" p ON p."name" = grants.permission_name
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

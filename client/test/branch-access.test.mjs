import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import ts from "typescript";

function load(relative) {
  const module = { exports: {} };
  const source = fs.readFileSync(new URL(relative, import.meta.url), "utf8");
  vm.runInNewContext(
    ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText,
    { module, exports: module.exports },
  );
  return module.exports;
}
const { canChooseBranch } = load("../features/auth/roles.ts");
const server = load("../../server/src/shared/constants/roles.ts");
const lower = (role) => role.toLowerCase();

test("roles the server holds to their own branch cannot switch branch, the CCU manager included", () => {
  for (const role of server.OWN_BRANCH_DEPARTMENT_ROLES) assert.equal(canChooseBranch(lower(role)), false, role);
  assert.equal(canChooseBranch("ccumanager"), false);
  assert.equal(canChooseBranch(null), false);
});

test("every role that may switch branch holds cross-branch access on the server", () => {
  for (const role of ["superadmin", "generalstoremanager", "generalccumanager"]) {
    assert.equal(canChooseBranch(role), true, role);
    const serverRole = Object.values(server.ROLES).find((name) => lower(name) === role);
    assert.ok(serverRole, role);
    const crossBranch = serverRole === server.ROLES.SUPER_ADMIN || server.ROLE_PERMISSIONS[serverRole].includes(server.PERMISSIONS.BRANCH_ALL);
    assert.equal(crossBranch, true, `${serverRole} has branch:all`);
  }
});

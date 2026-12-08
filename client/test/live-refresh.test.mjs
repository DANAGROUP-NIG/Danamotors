import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const dependency = createRequire(import.meta.url);
const root = fileURLToPath(new URL("../", import.meta.url));

/** Transpiles TypeScript on the fly and resolves relative imports. */
function load(file) {
  const resolved = path.resolve(root, file);
  const module = { exports: {} };
  const source = ts.transpileModule(fs.readFileSync(resolved, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  }).outputText;
  const resolve = (name) => (name.startsWith(".") ? load(path.resolve(path.dirname(resolved), name) + ".ts") : dependency(name));
  vm.runInNewContext(source, { module, exports: module.exports, require: resolve }, { filename: resolved });
  return module.exports;
}

const { QueryClient } = dependency("@tanstack/react-query");
const live = load("features/job-cards/lib/live-refresh.ts");

test("job-flow screens reload on visit, on focus and every few seconds", () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: 60_000, refetchOnWindowFocus: false } } });
  live.followJobFlow(client);
  for (const key of [
    ["jobCards", "detail", "job-1", "workspace"],
    ["jobCards", "detail", "job-1", "diagnosis"],
    ["jobCards", "board", "branch=1"],
    ["jobCards", "my-jobs", "active", 1],
    ["jobCards", "list", { page: 1 }],
  ]) {
    const options = client.defaultQueryOptions({ queryKey: key });
    assert.equal(options.staleTime, 0, key.join("/"));
    assert.equal(options.refetchOnWindowFocus, true, key.join("/"));
    assert.equal(options.refetchInterval, live.JOB_FLOW_REFRESH_MS, key.join("/"));
  }
});

test("other screens keep the app defaults", () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: 60_000, refetchOnWindowFocus: false } } });
  live.followJobFlow(client);
  const options = client.defaultQueryOptions({ queryKey: ["customers", "list"] });
  assert.equal(options.staleTime, 60_000);
  assert.equal(options.refetchOnWindowFocus, false);
  assert.equal(options.refetchInterval, undefined);
});

test("a hook's own setting wins, so print previews and part searches stay still", () => {
  const client = new QueryClient();
  live.followJobFlow(client);
  const options = client.defaultQueryOptions({ queryKey: ["jobCards", "detail", "job-1", "print"], refetchInterval: false });
  assert.equal(options.refetchInterval, false);
});

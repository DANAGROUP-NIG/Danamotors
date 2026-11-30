import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const dependency = createRequire(import.meta.url);
const root = fileURLToPath(new URL("../", import.meta.url));

/** Transpiles TypeScript and TSX on the fly and resolves "@/" and relative imports, with optional stubs. */
function loader(stubs = {}) {
  const cache = new Map();
  function load(file) {
    const resolved = path.resolve(root, file);
    if (resolved in stubs) return stubs[resolved];
    if (cache.has(resolved)) return cache.get(resolved).exports;
    const module = { exports: {} };
    cache.set(resolved, module);
    const source = ts.transpileModule(fs.readFileSync(resolved, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
    }).outputText;
    function resolve(name) {
      if (name in stubs) return stubs[name];
      if (!name.startsWith(".") && !name.startsWith("@/")) return dependency(name);
      const local = name.startsWith("@/") ? path.join(root, name.slice(2)) : path.resolve(path.dirname(resolved), name);
      const target = [local, local + ".ts", local + ".tsx"].find((candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile());
      if (!target) throw new Error("Missing test dependency " + name);
      return load(target);
    }
    vm.runInNewContext(source, { module, exports: module.exports, require: resolve, crypto: globalThis.crypto, URLSearchParams, Intl }, { filename: resolved });
    return module.exports;
  }
  return load;
}


const load = loader();
const logic = load("features/help/lib/help.logic.ts");
const { STAFF_GUIDES } = load("features/help/lib/staff-guides.ts");
const { GuideContent } = load("features/help/components/GuideContent.tsx");
const plain = (value) => JSON.parse(JSON.stringify(value));

test("each role opens on its own guide; managers, admins and unknown roles on the overview", () => {
  assert.equal(logic.defaultGuideFor("ServiceAdviser"), "advisor");
  assert.equal(logic.defaultGuideFor("WorkshopManager"), "supervisor");
  assert.equal(logic.defaultGuideFor("technician"), "technician");
  assert.equal(logic.defaultGuideFor("Engineer"), "technician");
  assert.equal(logic.defaultGuideFor("WarrantyOfficer"), "warranty");
  assert.equal(logic.defaultGuideFor("StoreOfficer"), "store");
  assert.equal(logic.defaultGuideFor("BillingOfficer"), "billing");
  for (const role of ["ServiceManager", "SuperAdmin", "admin", "", null, undefined]) assert.equal(logic.defaultGuideFor(role), "overview");
});

test("the guide in the address bar is used only when it exists", () => {
  assert.equal(logic.guideFromParam("billing"), "billing");
  for (const value of ["", "BILLING", "cashier", "nobody", null, undefined]) assert.equal(logic.guideFromParam(value), null);
  assert.equal(logic.guideByKey("store").title, "Store");
});

test("button labels in double asterisks are bold; a stray ** stays as text", () => {
  assert.deepEqual(plain(logic.textParts("Press **Save receipt** now")), [
    { text: "Press ", strong: false },
    { text: "Save receipt", strong: true },
    { text: " now", strong: false },
  ]);
  assert.deepEqual(plain(logic.textParts("**Done**")), [{ text: "Done", strong: true }]);
  assert.deepEqual(plain(logic.textParts("2 ** 3")), [{ text: "2 ** 3", strong: false }]);
});

test("every guide has a unique key, a summary and steps, and its text follows the copy rules", () => {
  assert.equal(new Set(STAFF_GUIDES.map((guide) => guide.key)).size, STAFF_GUIDES.length);
  for (const guide of STAFF_GUIDES) {
    assert.ok(guide.summary.length > 20, `${guide.key} summary`);
    assert.ok(guide.sections.every((section) => (section.steps?.length ?? 0) + (section.points?.length ?? 0) > 0), `${guide.key} has an empty section`);
    const text = JSON.stringify(guide);
    for (const [name, rx] of [["dash", /[–—]/], ["glyph", /[←-⇿•·…✓✔]/], ["emoji", /\p{Extended_Pictographic}/u], ["exclamation", /!/], ["placeholder", /\?\?|\bTODO\b|lorem/i]])
      assert.ok(!rx.test(text), `${guide.key} has a ${name}`);
  }
});

test("a guide renders its title, numbered steps and bold labels, with no stray markers", () => {
  for (const guide of STAFF_GUIDES) {
    const html = renderToStaticMarkup(React.createElement(GuideContent, { guide }));
    assert.ok(html.includes(guide.title));
    assert.ok(!html.includes("**"), `${guide.key} shows raw asterisks`);
    for (const bad of ["undefined", "null", "NaN"]) assert.ok(!new RegExp(`\\b${bad}\\b`).test(html.replace(/<[^>]+>/g, " ")), `${guide.key} shows ${bad}`);
  }
  const cashier = renderToStaticMarkup(React.createElement(GuideContent, { guide: logic.guideByKey("billing") }));
  assert.ok(cashier.includes("<ol"));
  assert.ok(cashier.includes('<strong class="font-semibold text-foreground">Receive advance</strong>'));
  assert.ok(cashier.includes("₦2,000.00"));
});

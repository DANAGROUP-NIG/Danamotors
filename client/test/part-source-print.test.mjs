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
    vm.runInNewContext(source, { module, exports: module.exports, require: resolve, crypto: globalThis.crypto, Intl }, { filename: resolved });
    return module.exports;
  }
  return load;
}

// Prints fetch the company profile and document terms; nothing is set up here.
const load = loader({
  "@tanstack/react-query": { useQuery: () => ({ data: undefined }) },
  "@/lib/api/apiClient": { apiGet: async () => undefined },
});

const SOURCE_WORDS = /Local|Used|Second-hand|Repaired|Authori[sz]ed|FOC|Free of cost|\bflag\b|source/i;

// A source record carries its main part's real number; only partFlag tells it apart.
const line = (id, partFlag, rate) => ({
  id,
  part: { partNumber: "28113-2J000", partFlag, uom: "EA" },
  description: "AIR CLEANER ELEMENT",
  quantity: 1,
  rate,
  amount: rate,
  vatPercent: 0,
  tradeDiscountPercent: 0,
  handlingPercent: 0,
  customerOrderLine: null,
});

const sale = {
  branchId: "b1",
  branch: { name: "Kia Plaza", address: "Lagos", phone: null },
  taxForm: "VAT",
  gatePassNumber: "GP1",
  salesExecutive: null,
  invoice: {
    invoiceNumber: "CS2026000001",
    issuedDate: "2026-12-15T09:00:00.000Z",
    cancelledAt: null,
    customer: { firstName: "Ada", lastName: "Obi", code: null, phoneNumber: null },
    lines: [line("l1", "O", 5000), line("l2", "L", 3000), line("l3", "U", 1000)],
    partsTotal: 9000,
    tradeDiscountAmount: 0,
    partsDiscountAmount: 0,
    partsDiscountPercent: 0,
    handlingAmount: 0,
    vatRate: 7.5,
    vatAmount: 0,
    roundOff: 0,
    total: 9000,
    notes: null,
  },
};

test("the counter-sale invoice shows the real part number and never the part's source", () => {
  const { CounterSalePrint } = load("features/part-sale/components/CounterSalePrint.tsx");
  const html = renderToStaticMarkup(React.createElement(CounterSalePrint, { sale }));
  // Three lines with the same real number: no "-L"/"-U" suffix and no source label.
  assert.equal(html.match(/28113-2J000</g)?.length, 3);
  assert.doesNotMatch(html, /28113-2J000-[A-Z]/);
  // "Authorised signatory" is a signature box, not a part source.
  assert.doesNotMatch(html.replace(/<[^>]+>/g, " ").replace("Authorised signatory", ""), SOURCE_WORDS);
});

test("the source label is left off printouts unless the print asks for it", () => {
  const { PartSourceBadge, PartNumber } = load("features/inventory/components/PartNumber.tsx");
  assert.equal(renderToStaticMarkup(React.createElement(PartSourceBadge, { flag: "O" })), "");
  const screen = renderToStaticMarkup(React.createElement(PartNumber, { partNumber: "28113-2J000", flag: "L" }));
  assert.match(screen, /28113-2J000/);
  assert.match(screen, />Local</);
  assert.match(screen, /print:hidden/);
  const store = renderToStaticMarkup(React.createElement(PartSourceBadge, { flag: "U", print: true }));
  assert.match(store, />Used</);
  assert.doesNotMatch(store, /print:hidden/);
});

test("part-codes: short labels and the plain-text number", () => {
  const codes = load("features/inventory/lib/part-codes.ts");
  assert.equal(codes.partSourceBadge("O"), "");
  assert.equal(codes.partSourceBadge("L"), "Local");
  assert.equal(codes.partNumberText("28113-2J000", "R"), "28113-2J000 (Repaired)");
  assert.equal(codes.partNumberText("28113-2J000", "O"), "28113-2J000");
});

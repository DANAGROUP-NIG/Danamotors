import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL('../', import.meta.url));
const cache = new Map();

/** Transpiles a TypeScript module and resolves its "@/" and relative imports the same way. */
function load(file) {
  if (cache.has(file)) return cache.get(file).exports;
  const module = { exports: {} };
  cache.set(file, module);
  const resolve = (spec) => {
    if (spec.startsWith('@/')) return load(path.join(root, `${spec.slice(2)}.ts`));
    if (spec.startsWith('.')) return load(path.resolve(path.dirname(file), `${spec}.ts`));
    return require(spec);
  };
  const output = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText;
  vm.runInNewContext(output, { require: resolve, module, exports: module.exports, Intl, Date, Math, Number, Map, Set }, { filename: file });
  return module.exports;
}

const docs = load(path.join(root, 'features/job-cards/lib/job-documents.logic.ts'));
const plain = (value) => JSON.parse(JSON.stringify(value));

test('the Print menu lists the active bill, the advance receipts and the balance receipts once each', () => {
  const job = {
    advanceReceipts: [
      { id: 'a1', receiptNumber: 'RC-1', status: 'ACTIVE' },
      { id: 'a2', receiptNumber: 'RC-2', status: 'CANCELLED' },
    ],
    invoices: [
      { id: 'i1', invoiceNumber: 'INV-1', status: 'Partially Paid', receipts: [{ id: 'r1', receiptNumber: 'RC-3', status: 'ACTIVE' }, { id: 'a1', receiptNumber: 'RC-1', status: 'ACTIVE' }] },
      { id: 'i0', invoiceNumber: 'INV-0', status: 'CANCELLED', receipts: [] },
    ],
    consolidatedInvoices: [],
  };
  assert.deepEqual(plain(docs.jobDocumentPrintItems(job, { invoices: true, receipts: true })), [
    { label: 'Print invoice INV-1', href: '/invoices/i1?print=1' },
    { label: 'Print advance receipt RC-1', href: '/finance/receipts/a1/print?print=1' },
    { label: 'Print payment receipt RC-3', href: '/finance/receipts/r1/print?print=1' },
  ]);
  assert.deepEqual(plain(docs.jobDocumentPrintItems(job, { invoices: false, receipts: false })), []);
  assert.deepEqual(plain(docs.jobDocumentPrintItems({}, { invoices: true, receipts: true })), []);
});

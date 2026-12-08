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

const logic = load(path.join(root, 'features/job-cards/lib/parts-check.logic.ts'));
const frame = load(path.join(root, 'features/job-cards/lib/job-frame.logic.ts'));
const plain = (value) => JSON.parse(JSON.stringify(value));

const item = (overrides = {}) => ({
  id: 'i1', findingId: 'f1', request: 'AC not cooling', finding: null, kind: 'PART', sparePartId: 'p1', partNumber: '97701-DM300',
  description: 'AC compressor', quantity: '1.00', uom: 'UNIT', retailRate: '480000.00',
  stock: { onHand: 2, reserved: 0, available: 2, rack: 'B-12' }, suggested: 'IN_STOCK', answer: null, change: null, related: [], ...overrides,
});

test('stock answers have one label, tone and help each, and never show raw codes', () => {
  for (const answer of logic.STOCK_ANSWERS) {
    const badge = logic.STOCK_ANSWER_BADGE[answer];
    assert.ok(badge.label && badge.help && badge.tone);
    assert.doesNotMatch(badge.label, /_/);
  }
  assert.equal(logic.stockAnswerText('ORDER_REQUIRED', '2026-12-05'), 'To order, expected 5 Dec 2026');
  assert.equal(logic.stockAnswerText('ORDER_REQUIRED', null), 'To order');
  assert.equal(logic.stockAnswerBadge('PARTLY_IN_STOCK').label, 'Partly in store');
  assert.equal(logic.stockAnswerBadge(null).label, 'Not checked');
  assert.equal(logic.stockLine({ available: 0, rack: null }), 'None available');
  assert.equal(logic.stockLine({ available: 4, rack: 'B-12' }), '4 available, rack B-12');
});

test('the store form starts from the stock suggestion and checks each field like the server', () => {
  assert.deepEqual(plain(logic.answerDraft(item())), { answer: 'IN_STOCK', expectedOn: '', note: '', quantity: '1' });
  const today = '2026-12-02';
  assert.deepEqual(plain(logic.answerProblems({ answer: 'NOT_AVAILABLE', expectedOn: '', note: ' ', quantity: '1' }, today)), {
    note: 'Say why the part cannot be had, for example discontinued or no supplier has it',
  });
  assert.equal(logic.answerProblems({ answer: 'ORDER_REQUIRED', expectedOn: '2026-12-01', note: '', quantity: '1' }, today).expectedOn, 'The expected arrival date cannot be in the past');
  assert.equal(logic.answerProblems({ answer: 'IN_STOCK', expectedOn: '', note: '', quantity: '0' }, today).quantity, 'Enter a quantity above zero');
  assert.equal(logic.answerProblems({ answer: 'IN_STOCK', expectedOn: '', note: '', quantity: '1.005' }, today).quantity, 'Use at most 2 decimal places for the quantity');
  assert.deepEqual(plain(logic.answerProblems({ answer: 'IN_STOCK', expectedOn: '', note: '', quantity: '2' }, today)), {});
});

test('a changed part says what the technician asked for and why it changed', () => {
  assert.equal(
    logic.changeText(item({ change: { reason: 'ALTERNATE', partNumber: '97701-OLD', description: 'Old compressor', quantity: '1.00' } })),
    'Alternate part. The technician asked for 97701-OLD Old compressor, quantity 1.',
  );
  assert.equal(logic.changeText(item({ change: { reason: null, partNumber: null, description: 'AC compressor', quantity: '2.00' } })), 'Quantity changed. The technician asked for AC compressor, quantity 2.');
  assert.equal(logic.changeText(item()), null);
  assert.equal(logic.answeredLine([item(), item({ answer: { stockAnswer: 'IN_STOCK' } })]), '1 of 2 parts answered');
});

test('price queries: savings in naira per unit, without floats, and only customer part lines can be queried', () => {
  assert.equal(logic.savingPerUnitFor('480000.00', '310000.00'), '170000.00');
  assert.equal(logic.savingPerUnitFor('100.10', '120.15'), '-20.05');
  assert.equal(logic.savingPerUnitFor('100.00', null), null);
  assert.equal(logic.savingText({ savingPerUnit: '170000.00' }), 'Saves ₦170,000.00 each');
  assert.equal(logic.savingText({ savingPerUnit: '-20.05' }), 'Costs ₦20.05 more each');
  assert.equal(logic.savingText({ savingPerUnit: '0.00' }), 'Same price');
  const lines = [
    { id: 'a', type: 'PART', payer: 'CUSTOMER', referenceId: 'p', carriedOver: false },
    { id: 'b', type: 'PART', payer: 'WARRANTY', referenceId: 'p2', carriedOver: false },
    { id: 'c', type: 'LABOUR', payer: 'CUSTOMER', referenceId: 'l', carriedOver: false },
    { id: 'd', type: 'INCLUDED_PART', payer: 'CUSTOMER', referenceId: 'p3', carriedOver: false },
  ];
  assert.deepEqual(plain(logic.queryableLines(lines).map((line) => line.id)), ['a']);
  assert.equal(logic.queryLineAnswer({ noOption: true, options: [], appliedPartId: null }), 'No other part');
  assert.equal(logic.queryLineAnswer({ noOption: false, options: [{}, {}], appliedPartId: null }), '2 parts offered');
  assert.equal(logic.queryLineAnswer({ noOption: false, options: [{}], appliedPartId: 'x' }), "Store's part is on the estimate");
});

test('the store is not told to wait for itself while it answers a parts query', () => {
  const workspace = { readOnly: true, stage: 'ESTIMATE', jobType: 'SERVICE', owner: { id: null, name: null, role: 'StoreOfficer' } };
  assert.equal(frame.waitingMessage(workspace, { isStore: true }), null);
  assert.equal(frame.waitingMessage(workspace, {}), 'Waiting for the store. You can view this step but only the store can update it.');
});

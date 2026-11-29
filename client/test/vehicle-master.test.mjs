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

function load(relative) {
  const file = path.join(root, relative);
  const module = { exports: {} };
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText, { require, module, exports: module.exports, Intl }, { filename: file });
  return module.exports;
}

const logic = load('features/vehicles/lib/vehicle-master.logic.ts');
const variant = {
  id: 'v', code: 'SPG-AT', description: 'Sportage 2.0 automatic petrol', make: 'Kia', model: 'Sportage', active: true, colours: [],
  catalogue: {
    model: { id: 'm', name: 'Sportage' },
    generation: { id: 'g', name: 'NQ5', yearStart: 2021, yearEnd: null, bodyType: 'SUV' },
    engine: { id: 'e', label: '2.0 MPi', fuelType: 'Petrol', transmission: '6-speed automatic', drivetrain: 'FWD', powerHp: 1550, cylinders: 4, displacementCc: 1999 },
  },
  warrantyModel: { id: 'p', code: 'KIA-SPG', name: 'Sportage', isActive: true },
};
const value = (rows, label) => rows.find(row => row.label === label)?.value;

test('spec rows describe the linked catalogue entry and warranty policy', () => {
  const rows = logic.variantSpecRows(variant);
  assert.equal(value(rows, 'Kia catalogue model'), 'Sportage');
  assert.equal(value(rows, 'Generation'), 'NQ5, 2021 to present');
  assert.equal(value(rows, 'Power'), '1,550 hp');
  assert.equal(value(rows, 'Engine size'), '1,999 cc');
  assert.equal(value(rows, 'Warranty policy'), 'Sportage (KIA-SPG)');
  assert.equal(logic.isUnlinkedVariant(variant), false);
});

test('missing links give null values, never placeholder text', () => {
  const rows = logic.variantSpecRows({ ...variant, catalogue: { model: null, generation: null, engine: null }, warrantyModel: null });
  assert.ok(rows.every(row => row.value === null));
  assert.equal(logic.isUnlinkedVariant({ ...variant, catalogue: undefined }), true);
});

test('year ranges use words, not dashes', () => {
  assert.equal(logic.yearRange(2016, 2021), '2016 to 2021');
});

test('the variant and colour are sent together, and left out when unchanged on a saved vehicle', () => {
  assert.equal(JSON.stringify(logic.variantPayload({ catalogueId: 'v', colourId: 'c' })), JSON.stringify({ catalogueId: 'v', colourId: 'c' }));
  assert.equal(JSON.stringify(logic.variantPayload({ catalogueId: 'v', colourId: 'c' }, { catalogueId: 'v', colourId: 'c' })), '{}');
  assert.equal(JSON.stringify(logic.variantPayload({ catalogueId: null, colourId: null }, { catalogueId: null })), '{}');
  assert.equal(JSON.stringify(logic.variantPayload({ catalogueId: 'v', colourId: 'd' }, { catalogueId: 'v', colourId: 'c' })), JSON.stringify({ catalogueId: 'v', colourId: 'd' }));
});

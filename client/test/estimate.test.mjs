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
    vm.runInNewContext(source, { module, exports: module.exports, require: resolve }, { filename: resolved });
    return module.exports;
  }
  return load;
}

const load = loader();
const logic = load("features/job-cards/lib/estimate.logic.ts");
const plain = (value) => JSON.parse(JSON.stringify(value));
const fixtures = JSON.parse(fs.readFileSync(path.resolve(root, "../server/src/modules/service/estimate-totals.fixtures.json"), "utf8"));

for (const row of fixtures.cases) {
  test(`totals match the server: ${row.name}`, () => {
    assert.deepEqual(plain(logic.estimateTotals(row.lines, row.vatRate)), row.expected);
    const payable = row.lines.some((line) => "customerDecision" in line) ? row.expected.approvedTotal : row.expected.customerTotal;
    assert.equal(logic.suggestedAdvance(payable, row.advance.percent), row.advance.amount);
  });
}

const line = (id, payer, amount, extra = {}) => ({ id, type: "PART", kind: "PART", includedInService: false, referenceId: id, description: `Item ${id}`, quantity: "1.00", rate: amount, amount, payer, customerDecision: null, findingItemId: null, complaintId: null, ...extra });

test("the branch review previews discounts and requires a rejection remark", async () => {
  const state = [];
  const sent = [];
  let cursor = 0;
  const branchLoad = loader({
    react: { ...dependency("react"), useState(initial) {
      const slot = cursor++;
      if (!(slot in state)) state[slot] = initial;
      return [state[slot], value => { state[slot] = typeof value === "function" ? value(state[slot]) : value; }];
    } },
    [path.resolve(root, "features/job-cards/hooks/use-job-estimate.ts")]: {
      useDecideEstimateReview: () => ({ isPending: false, mutateAsync: async (body) => { sent.push(body); } }),
    },
  });
  const { BranchEstimateReview } = branchLoad("features/job-cards/components/estimate/BranchEstimateReview.tsx");
  const step = { jobCardId: "job", access: { canReview: true }, estimate: {
    id: "estimate", updatedAt: "2026-12-04T12:00:00Z", reviewRevision: 1, reviewStatus: "ESTIMATE_PENDING_APPROVAL", vatRate: "7.50",
    lines: [line("p", "CUSTOMER", "100.00")],
  } };
  const render = () => { cursor = 0; return BranchEstimateReview({ step }); };
  const nodes = (node) => Array.isArray(node) ? node.flatMap(nodes) :
    node?.props ? [node, ...nodes(node.props.children)] : [node];
  const button = (tree, label) => nodes(tree).find(node => node?.props?.children === label && node.props.onClick);
  const input = (tree, tag) => nodes(tree).find(node => node?.type === tag);
  input(render(), "select").props.onChange({ target: { value: "VALUE" } });
  input(render(), "input").props.onChange({ target: { value: "20" } });
  assert.match(nodes(render()).filter(value => typeof value === "string").join(" "), /86\.00/);
  button(render(), "Reject estimate").props.onClick();
  button(render(), "Confirm rejection").props.onClick();
  assert.ok(nodes(render()).includes("Enter a rejection remark"));
  assert.equal(sent.length, 0);
  input(render(), "textarea").props.onChange({ target: { value: "Check pricing" } });
  button(render(), "Confirm rejection").props.onClick();
  assert.equal(sent[0].remark, "Check pricing");
});

test("the live total drops by the declined item and its VAT", () => {
  const lines = [line("a", "CUSTOMER", "129500.00"), line("b", "CUSTOMER", "12000.00"), line("w", "WARRANTY", "528000.00")];
  const decisions = logic.initialDecisions(lines);
  assert.deepEqual(plain(decisions), { a: "APPROVED", b: "APPROVED" });
  assert.equal(logic.liveApproval(lines, decisions, "7.50").total, "152112.50");
  const live = logic.liveApproval(lines, { ...decisions, b: "DECLINED" }, "7.50");
  assert.equal(live.total, "139212.50");
  assert.equal(live.approvedCount, 1);
  assert.equal(live.allDeclined, false);
  const none = [line("a", "CUSTOMER", "100.00")];
  assert.equal(logic.liveApproval(none, { a: "DECLINED" }, "7.50").allDeclined, true);
});

test("money strings convert without float drift", () => {
  assert.equal(logic.toKobo("0.10") + logic.toKobo("0.20"), 30);
  assert.equal(logic.fromKobo(30), "0.30");
  assert.equal(logic.toKobo("1061728396.15"), 106172839615);
  assert.equal(logic.draftAmount({ quantity: "4.5", rate: "8444.45" }), "38000.03");
  assert.equal(logic.draftAmount({ quantity: "0", rate: "10.00" }), null);
});

test("sections by payer and the customer's groups by request", () => {
  const lines = [line("a", "CUSTOMER", "10.00", { complaintId: "r1" }), line("w", "WARRANTY", "5.00"), line("x", "CUSTOMER", "1.00")];
  assert.deepEqual(plain(logic.payerSections(lines).map((section) => [section.title, section.lines.length])), [
    ["Customer pays", 2],
    ["Warranty (not charged to customer)", 1],
  ]);
  assert.deepEqual(plain(logic.payerSections([]).map((section) => section.title)), ["Customer pays"]);
  const groups = logic.customerGroups(lines, [{ id: "r1", number: 1, description: "Brake noise" }]);
  assert.deepEqual(plain(groups.map((group) => [group.title, group.lines.length])), [["Brake noise", 1], ["Other recommended work", 1]]);
  assert.equal(logic.noChargeNote(lines), "Covered by warranty: Item w. No charge to you.");
  assert.equal(logic.noChargeNote([lines[0]]), null);
  const service = line("s", "CUSTOMER", "0.00", { kind: "SERVICE", type: "SERVICE" });
  assert.deepEqual(plain(logic.customerGroups([service, ...lines], []).map((group) => group.title)), ["Service", "Other recommended work"]);
});

test("the step tab follows the estimate", () => {
  assert.equal(logic.currentTab({ estimate: null }), "PREPARE");
  assert.equal(logic.currentTab({ estimate: { presentedAt: null, approval: null } }), "PREPARE");
  assert.equal(logic.currentTab({ estimate: { presentedAt: "2026-11-25T10:00:00Z", approval: null } }), "APPROVAL");
  assert.equal(logic.currentTab({ estimate: { presentedAt: null, approval: {} } }), "ADVANCE");
  assert.equal(logic.estimateTitle({ version: 1, approval: null, presentedAt: null, outcome: null }), "Estimate, revision 1, draft");
  assert.equal(logic.estimateTitle({ version: 2, approval: {}, presentedAt: "x", outcome: "PARTIAL" }), "Estimate, revision 2, partly approved");
});

test("form checks name the field and the fix", () => {
  assert.equal(logic.quantityProblem(""), "Enter the quantity");
  assert.equal(logic.quantityProblem("1.005"), "Enter the quantity as a number with at most 2 decimal places");
  assert.equal(logic.quantityProblem("0"), "Quantity must be more than 0");
  assert.equal(logic.advanceAmountProblem("abc", "107500.00"), "Enter the advance in naira, for example 50000");
  assert.equal(logic.advanceAmountProblem("-5", "107500.00"), "Enter the advance in naira, for example 50000");
  assert.equal(logic.advanceAmountProblem("120,000", "107500.00"), "The advance cannot be more than the customer total of ₦107,500.00");
  assert.equal(logic.advanceAmountProblem("50,000", "107500.00"), null);
  assert.equal(logic.phoneProblem("0803 555 0142"), null);
  assert.equal(logic.phoneProblem("12345"), "Enter a Nigerian mobile number, for example 0803 555 0142");
  const now = new Date("2026-11-25T11:00:00+01:00");
  const problems = logic.phoneFormProblems({ approverName: " ", approverPhone: "", approvedAt: "2026-11-25T12:00", approvedLineIds: [], note: "" }, now, "2026-11-25T09:00:00+01:00");
  assert.deepEqual(plain(problems), {
    approverName: "Enter who approved on the phone",
    approverPhone: "Enter the phone number",
    approvedAt: "The date and time of the call cannot be in the future",
  });
  assert.equal(
    logic.phoneFormProblems({ approverName: "A", approverPhone: "08035550142", approvedAt: "2026-11-25T08:00", approvedLineIds: [], note: "" }, now, "2026-11-25T09:00:00+01:00").approvedAt,
    "The call must be after the estimate was prepared",
  );
  assert.equal(logic.dateToLagosLocal(new Date("2026-11-25T09:36:00Z")), "2026-11-25T10:36");
  assert.deepEqual(plain(logic.signFormProblems({ signer: "REPRESENTATIVE", name: "", phone: "", signature: null, accepted: false })), {
    name: "Enter the representative's name",
    phone: "Enter the representative's phone number",
    signature: "Ask the customer to sign in the box",
    accepted: "The customer must accept the estimate terms",
  });
  assert.equal(logic.waiverReasonProblem("no"), "Write the reason for the waiver (at least 5 characters)");
});

test("the release reason names the billing officer", () => {
  assert.equal(logic.advanceMissingReason(["Bisi Lawal"]), "Ask the billing officer to record the advance. Billing officer on duty: Bisi Lawal.");
  assert.equal(logic.advanceMissingReason([]), "Ask the billing officer to record the advance. Nobody in this branch can record receipts yet.");
});

test("the advance is typed in naira; its percentage converts back to the same amount, to the kobo", () => {
  assert.equal(logic.advancePercent("50,000", "107500.00"), "46.511627906977");
  assert.equal(logic.suggestedAdvance("107500.00", logic.advancePercent("50,000", "107500.00")), "50000.00");
  assert.equal(logic.advancePercent("107500", "107500.00"), "100");
  assert.equal(logic.advancePercent("0", "107500.00"), "0");
  assert.equal(logic.advancePercent("0", "0.00"), "0");
  // Awkward totals and amounts, up to a billion naira, all come back exactly.
  for (const [amount, total] of [["1.00", "3.00"], ["33333.33", "99999.99"], ["123456789.01", "987654321.99"], ["0.01", "1000000000.00"], ["64500.00", "107500.00"]])
    assert.equal(logic.suggestedAdvance(total, logic.advancePercent(amount, total)), amount, `${amount} of ${total}`);
  // The quick buttons fill in a share of the customer total; older saved percentages still work.
  assert.deepEqual([...logic.ADVANCE_PRESETS], ["30", "50", "60", "100"]);
  assert.equal(logic.suggestedAdvance("107500.00", "60"), "64500.00");
  assert.equal(logic.suggestedAdvance("107500.00", 30), "32250.00");
  assert.equal(logic.advanceAmountText(" 50,000.50 "), "50000.50");
});

test("Receive advance closes once the suggested advance is paid, and says what is left after a part payment", () => {
  const advance = { paidInFull: false, suggestedAmount: "64500.00", received: "0.00", stillToPay: "64500.00" };
  const state = (value) => ({ ...logic.advanceReceiveState(value) });
  assert.deepEqual(state(advance), { open: true, note: null });
  assert.deepEqual(state({ ...advance, received: "20000.00", stillToPay: "44500.00" }), {
    open: true,
    note: "₦20,000.00 received, ₦44,500.00 still to pay.",
  });
  assert.deepEqual(state({ ...advance, paidInFull: true, received: "64500.00", stillToPay: "0.00" }), {
    open: false,
    note: "The advance of ₦64,500.00 is paid in full. Take further payments on the invoice at billing.",
  });
});

test("the advance receipt opens with the suggested advance still to pay", () => {
  assert.equal(logic.advancePrefillAmount({ paidInFull: false, stillToPay: "64500.00" }), "64500.00");
  assert.equal(logic.advancePrefillAmount({ paidInFull: false, stillToPay: "44500.00" }), "44500.00");
  assert.equal(logic.advancePrefillAmount({ paidInFull: true, stillToPay: "0.00" }), "");
  assert.equal(logic.advancePrefillAmount({ paidInFull: false, stillToPay: "0.00" }), "");
});

test("a phone approval, like presenting, saves a changed line or advance first", () => {
  // The customer approves the saved estimate; an advance typed in naira and not saved would be lost.
  const step = fs.readFileSync(path.join(root, "features/job-cards/components/estimate/EstimateStep.tsx"), "utf8");
  assert.match(step, /async function recordPhoneApproval\(\) \{\s+if \(busy\) return;\s+if \(dirty && !\(await saveDraft\(true\)\)\) return;\s+onPhone\(\);/);
  assert.match(step, /onClick=\{\(\) => void recordPhoneApproval\(\)\}/);
  assert.doesNotMatch(step, /onClick=\{onPhone\}/);
});

test("the advisor can ask the billing officer again until the advance is paid in full; a return needs a note", () => {
  assert.equal(logic.canAskForAdvance({ required: true, paidInFull: false }), true);
  assert.equal(logic.canAskForAdvance({ required: true, paidInFull: true }), false);
  assert.equal(logic.canAskForAdvance({ required: false, paidInFull: false }), false);
  const empty = logic.billingReturnSchema.safeParse({ note: "  " });
  assert.equal(empty.success, false);
  assert.equal(empty.error.issues[0].message, "Write a note for the service advisor, for example when the customer will pay the rest of the advance.");
  assert.equal(logic.billingReturnSchema.safeParse({ note: "Customer pays the rest on Friday." }).success, true);
});

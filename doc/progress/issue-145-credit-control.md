# Issue 145 credit control

## Baseline audit

- Customer limits and terms are optional in `server/prisma/schema.prisma`. The general customer form in `client/features/customers/components/CustomerProfileForm.tsx` edits them through the customer validation and CRUD services. The customer repository filters by search, category, branch and creator. It has no credit type filter. The existing limit is a float and does not enforce credit. The stored credit balance represents advances and credit notes, with reconciliation in `server/src/modules/finance/outstanding.service.ts` and derived reads through `availablePartyCredit`.
- The existing advance request uses `CustomerCreditApplication`, `credit:application:create`, the dashboard `/credit-applications` route and `/credit/applications` and `/credit/applications/:id` endpoints in `server/src/modules/credit/credit.routes.ts`. The customer portal lists and decides requests through `/portal/credit/applications` and `/portal/credit/applications/:id/decision` in `portal.routes.ts`, with notifications to the requester and finance through `credit.service.ts`. The current customer decision path differs from the finance decision described in the brief.
- Delivery checks `creditApprovedById` in `server/src/modules/service/job-card-workflow.service.ts`. The Admin route is in `service.routes.ts`. Scope updates clear the legacy approval in `service.service.ts`.
- Estimate creation, revision and signing enter through `service.routes.ts`. Both staff approval and customer portal approval converge on `ServiceService.addApproval`. The shared `estimate-approval.ts` operation guard is used by labour recording, labour slips, inventory issue and job workflow. The inventory issue path in `inventory.service.ts` matches parts against the approved estimate. Job billing prices lines and applies VAT and rounding in `job-billing.service.ts` and `parts-vat.ts`. Issue 142 has uncommitted changes to VAT snapshots and estimate output in the parent worktree.
- Invoice exposure is stored in `Invoice.outstandingAmount`. Receipts and adjustments use the party-account service and allocation records. Job billing, part sales and PDI use `creditDays`, with the default and overdue sweep in `credit-terms.ts`.
- `CustomerDocument` stores type and URL. The customer module already exposes POST and GET on `/customers/:id/documents`. Notifications are in-app through the notification module, which includes workshop recipient routing and an outbox.
- `server/src/shared/constants/roles.ts` already contains Account Officer, Account Manager, General Account Manager, CCU Manager and General CCU Manager. The seed derives permissions from the role map. General roles have a cross-branch policy. The new module must reject branchless local users and explicitly restrict COO decisions.
- The schema links vehicles and ownership to the customer. The fleet report must count active vehicles only.
- The dashboard shell, Lucide icons, Tailwind tokens, form inputs, tables, status badges, empty states, skeletons and portal feedback already exist. The copy slice uses existing components and preserves their responsive layout, validation, loading, disabled, empty, error, success and permission behavior.

## Progress

- Created isolated local worktree from the current committed tip. The parent issue 142 worktree has changes to the same finance and estimate integration points.
- Scoped the existing advance terminology changes to copy. Route, permission, model and event identifiers retain compatibility.

## Implementation

- Based issue 145 on committed issue 142 VAT snapshots. Customer-paid estimate versions reserve their recorded total. The bill must stay within the approved amount, and delivery uses the sum of final active bills.
- Added credit types, checks, requests and audit records in Prisma and the additive credit migration. Customer term writes are logged by a database trigger, with actor IDs for normal staff and COO writes. Settlement is an automatic system decision. Existing cash terms remain editable. Approved terms are protected from generic customer edits.
- Estimate decisions lock the customer before the job and re-read exposure inside the transaction. Estimate revisions supersede old checks. Customer signing, shared work guards, bill creation and credit delivery use the current estimate authorization. Cash delivery retains the Admin path.
- Credit requests use role and branch checks, signed-customer document requirements, one-time review and COO transitions, transactionally deduplicated in-app notifications and automatic closure on full settlement of the linked bill. New bookings and jobs are blocked while one-time credit is open.
- Added Credit Control and COO navigation and screens, customer and estimate credit summaries, job status badges, a filtered and paginated credit customer view with fleet counts, and Excel export. The onboarding form attaches HTTPS document links because the existing CustomerDocument API stores type and URL.
- Local reviewers see checks only when both job and customer belong to their branch. Local customers and requests are also scoped by customer branch. General Account Manager can review across branches. COO sees pending approvals and their own decision history. Branchless non-general users are rejected. Exposure uses a customer-wide aggregate so cross-branch obligations cannot be omitted from a shared limit.
- Active fleet means a current customer link and an unsold ownership record with Current or Active status. The required document types, 30-day signed default, one-time 10-to-15-day range, no override and Admin cash delivery policies are explicit in the implementation.
- A simultaneous-approval test models the customer lock and checks that the second approval sees the first reservation. A disposable local PostgreSQL integration test covers migration-backed exposure and partial/full settlement. The Docker engine was unavailable during this run, so the local database test and live UI checks could not run.

## Verification

- Prisma schema validation, server and client type checking, client lint and the production build passed during the slice. The final navigation-only edit also passed scoped lint and client type checking.
- The five suites rerun after the estimate guard, role and customer merge fixes passed all 146 tests. The three credit policy and request suites passed 15 tests. The simulated concurrent check test passed. The three existing estimate UI checks passed.
- The complete backend run did not produce a passing summary. The initial run found failures in the five suites listed above. The final full run exited with status 1 without a Jest summary. The local PostgreSQL integration suite was skipped.
- The changed UI scan found zero matches for mojibake, replacement characters, emoji or text-glyph icons, raw enum display literals, question mark and null-like placeholders, hard-coded colors or arbitrary pixel classes, or native browser dialogs. Live desktop and mobile layouts, keyboard behavior, contrast, currency rendering and the generated workbook still need verification against a running application.

## Local PostgreSQL verification, 30 November 2026

- Deployed every migration to a fresh disposable PostgreSQL 18 cluster and replayed the Credit Control SQL successfully. The rollback-based integration tests passed on PostgreSQL for partial and full settlement, one-time review and approval, required signed documents, COO approval, scoped lists, and estimate reservation.
- Ran competing Credit Control approvals through separate transactions. Of two ₦60 estimates competing for a ₦100 limit, PostgreSQL committed one approval and the second request returned a conflict. The authenticated local API smoke test also approved an estimate through the Next.js proxy and observed its reservation in the customer list.
- The backend run without database integration passed 1,879 tests in 152 suites. The database-enabled run initially failed 13 suites. Twelve failing suites reproduced on the pre-credit #142 baseline. The distinct #145 failure was corrected by restricting which invoices can queue the deferred settlement trigger. Both the outstanding repair suite and the Credit Control integration suite passed after the fix.
- The browser access host was unavailable. Browser layout, keyboard interaction, contrast and the workbook download remain unverified.

## Acceptance gap repairs

- An invoice settlement reversal restores the original one-time terms and booking restriction. A reversal that would overlap an active credit arrangement rolls back. A later settlement can close the request again and append another closure record.
- Signed onboarding accepts PDF files up to 1.5 MB per document. Document bytes are stored separately from general customer profile responses. Downloads require Credit Control authorization and branch or COO request access. Audit request logs redact the file bytes.
- Requests started from an estimate retain that estimate version while its customer and job stay selected. The normal review still applies to the latest active estimate when credit is approved.
- Applied all migrations on a fresh PostgreSQL 18 database. All 19 targeted tests passed. The final integration rerun verified the persisted estimate ID as well as reversal, re-settlement, PDF download and cross-branch denial. Prisma validation, type checks and scoped UI lint passed. Chrome reached the local sign-in screen and user activity interrupted the authenticated visual check.

## Follow-up audit with Admin view access

Compared the working branch with DevPastey and traced the original issue 145 implementation in 061ea4e0. The GitHub issue supplied the specification because the named local issue files were absent. The separate ageing report was left outside this change. The baseline below is the start of this follow-up, which already included the migration and acceptance repairs recorded above. Backend paths in the evidence column are relative to server/src/modules unless otherwise indicated.

| Requirement | Before | Evidence and result |
| --- | --- | --- |
| R1. Roles, seed and separate grants | PARTIAL | server/src/shared/constants/roles.ts:294 and :1214. View, export, recommend and onboarding shared the estimate decision grant. Added separate permissions, migrated existing role grants and kept the seed in sync. |
| R1. Menu, screens and Admin view | WRONG | client/app/(dashboard)/layout.tsx:162 and client/features/credit-control/credit-control-page.tsx:83. Admin was excluded by both role checks. The menu and three tabs now use the view grant, and mutation controls use their individual grants. |
| R1. COO pending and own history | DONE | credit-control/credit-requests.service.ts:289 and :318 scope request reads and :352 scopes document reads. The COO has the approval grant and stays on the requests view. |
| R1. Unrelated roles denied | DONE | credit-control/credit-control.routes.ts:28 and credit-control/credit-check.service.ts:28. Added HTTP tests for Accountant, Service Adviser and COO denial on the customer list. Raise-only roles retain the request entry point. |
| R2. Type, limit and period | DONE | server/prisma/migrations/20261128101000_credit_control/migration.sql:1 and credit-control/credit-control.routes.ts:97. Signed onboarding defaults to 30 days. |
| R2. Unpaid balance and unbilled approvals | DONE | credit-control/credit-exposure.ts:22 aggregates invoice residuals and reservations, excludes void and cancelled records and drops billed jobs. PostgreSQL tests cover the reservation-to-bill handoff and a partial balance. |
| R2. Available credit in all three screens | DONE | credit-control/credit-exposure.ts:67 supplies the customer and estimate summary. credit-control/credit-check.service.ts:76 adds exposure to the check queue and credit-control/credit-customers.service.ts:8 supplies the customer list. |
| R2. Advance and due dates | DONE | finance/outstanding.service.ts derives advances and finance/credit-terms.ts supplies due-date rules. Credit exposure uses invoices and reservations. Legacy advance balances and credit days remain separate. |
| R3. Create and revise checks, cash unaffected | DONE | service/service.service.ts:1145 calls credit-control/estimate-credit.ts:6, which supersedes previous checks and creates a check only for credit customers. |
| R3. Limit, outstanding, terms, estimate, fit and overdue | PARTIAL | credit-control/credit-check.service.ts:47 supplies the queue. credit-control/credit-exposure.ts:22 previously inferred overdue by due date. It now groups unpaid invoices using the existing Overdue status. The screen shows count and amount. |
| R3. Comment, actor and timestamp on Yes and No | DONE | credit-control/credit-control.routes.ts:14 requires a nonblank comment. credit-control/credit-check.service.ts:89 updates decision metadata in the locked transaction. |
| R3. Decline recipients and amount | DONE | credit-control/credit-notifications.ts:8 targets CCU, Service Manager and the assigned Service Adviser and includes the excess in NGN. Recipient permutations have not been independently exercised. |
| R3. No bypass, including Admin and legacy route | DONE | service/estimate-approval.ts:76, service/service.service.ts:1214 and service/job-card-workflow.service.ts:982. The API test additionally verifies Admin cannot record an estimate credit decision. |
| R4. Roles and entry points | DONE | credit-control/credit-requests.service.ts:36 checks the raiser role and branch. Customer details and JobCardEstimateSection link to the form with context. |
| R4. Linked record, amount, reason, 10 to 15 days | DONE | credit-control/credit-control.routes.ts:82 validates the rate and request fields. credit-control/credit-requests.service.ts:59 resolves the estimate and job link and verifies ownership. |
| R4. Review and COO decision order | DONE | credit-control/credit-requests.service.ts:167 enforces state transitions and actor roles. Recommendation now has its own route grant. |
| R4. Decision and approval recipients | DONE | credit-control/credit-requests.service.ts:205 targets Credit Control and Account Manager, CCU, Service Manager and advisers. Approval adds Workshop Manager and COO. The recipient matrix has not been independently exercised. |
| R4. Approved terms and new work block | DONE | credit-control/credit-requests.service.ts:236 activates the terms and creates the linked estimate check. service/booking.persistence.ts:122 and service/job-card-workflow.service.ts:271 use the same opening guard. |
| R4. Full settlement, partial payment and reversals | DONE | The close and reopen invoice triggers live in migrations 20261128101000 and 20261130110000. The disposable PostgreSQL test exercises partial payment, closure, reversal and closure again. |
| R4. Apply advance naming and compatibility | PARTIAL | The UI already used Apply advance. credit/credit.routes.ts:167 and customer-portal/portal.routes.ts:321 now expose advance-requests aliases using the same handlers as the old routes. Client constants and audit labels use the new paths. CustomerCreditApplication remains the legacy data model. Historical documentation still uses the original wording. |
| R4. Distinct credit application model | DONE | Migration 20261128101000 creates CreditControlRequest and CreditRequestDecision separately from CustomerCreditApplication. |
| R5. Upload, terms and COO request | DONE | credit-control/credit-requests.service.ts:59 stores CustomerDocument references and protected PDF bytes, and sends the approval request. |
| R5. Configurable document requirements | PARTIAL | credit-control/credit-requests.service.ts:12 had a hard-coded list. Set CREDIT_CONTROL_REQUIRED_DOCUMENTS to a comma-separated list. The original list is marked as a placeholder pending confirmation. |
| R5. COO approval and decline reason | DONE | credit-control/credit-requests.service.ts:175 validates the transition, records the decision and notifies reviewers on a signed decline. Approved customers flow into the credit list. |
| R5. Audit every credit limit or period write | DONE | Migration 20261128101000:180 audits customer inserts and updates. customer/customer.service.ts:386 protects active credit terms from general edits and supplies the editor for ordinary changes. Automatic writes log system. |
| R6. Columns, fleet and filtering | DONE | credit-control/credit-customers.service.ts:8 batches fleet and exposure. The fleet predicate requires a linked vehicle with an active or current unsold ownership. No new fleet fixture was added. |
| R6. Updates, sorting, pagination and Excel | PARTIAL | credit-customers.service.ts sorts by company and ID and queries exposure in bulk. The page reloads list data after decisions and downloads filtered pages for Excel. The export route now requires the export grant. The workbook itself remains visually unverified. |
| R7. In-app delivery | DONE | credit-control/credit-notifications.ts:41 selects active scoped recipients, deduplicates writes and records missing targets in audit. This change adds no email transport. |

### Bypass review

- Internal estimate signature and portal signature converge on ServiceService.addApproval. A successful signature calls the credit guard with the current revision.
- Requisition parts work and direct inventory issue converge on assertApprovedOperation. Labour create, update and labour slips use the same guard. Its credit check precedes the approved scope check.
- Workshop progress, QC and Ready transitions call assertApprovedOperation. Credit billing and unpaid delivery use creditDeliveryAuthorization. The legacy Admin delivery action can record approval for cash jobs. It cannot authorize a credit customer without the estimate check.
- Booking persistence and job-card creation use assertNewServiceAllowed. No separate bulk, import or job path that approves estimates was found by source search. Those paths were not actively exercised end to end.
- The decision transaction locks the customer and job, then recalculates exposure before approving. The concurrency test verifies competing reservations. The prior PostgreSQL concurrency result is recorded above.

### Business defaults and scope

- Override is disabled through permitsCreditCheckOverride in credit-policy.ts. Open one-time credit blocks new jobs and bookings through blocksNewJobForCredit.
- Existing document requirements remain the placeholder default. Deployments can replace them through CREDIT_CONTROL_REQUIRED_DOCUMENTS after the business confirms the list.
- Admin reads are restricted to the assigned branch, and a branchless Admin receives 403. SuperAdmin has cross-branch read access. Credit Control and Account Manager retain their existing ability to review and onboard. Cash delivery retains legacy Admin approval.
- Existing customers stay cash after migration even if they have old terms. The additive access migration only adds grants and leaves customer data alone.


### Verification for the follow-up

- Jest run across the backend passed 1,889 tests in 153 suites. It skipped 49 database-dependent suites because it ran without a database URL. The targeted Credit Control, advance, portal and audit run on disposable PostgreSQL passed 51 tests in nine suites. A final Credit Control PostgreSQL rerun passed both integration cases after adding Overdue status and Admin branch assertions.
- Prisma validate and migrate deploy succeeded. A direct grant query after running the additive migration with a local Admin role returned creditcontrol:view as its only Credit Control grant. Prisma has no down-migration command for this workflow.
- Server and client TypeScript checks passed. The client production build passed with next build --webpack. Turbopack could not launch its child Node process through the local nvm shim. Scoped ESLint reported no errors and four existing unused-icon warnings. Unscoped ESLint failed with 4,745 errors and 757 warnings.
- The changed-line UI scan found zero matches for emoji or text glyphs, common encoding corruption, invalid fallback literals, native dialogs, hard-coded hex colors or arbitrary pixel sizes. The Credit Control status values continue through the shared label map. Authenticated desktop and mobile screens, keyboard navigation, contrast, currency rendering in print and the Excel download were not verified visually.

## Credit Manager sidebar follow-up

The account uses the Credit Manager role. Added it to the Credit Control reviewer grants in ROLE_PERMISSIONS and to the assigned-branch scope. The additive migration applies the grants to existing Credit Manager accounts. The sidebar continues to use the effective view permission and the page enables the matching reviewer actions. Credit Manager also receives Credit Control request notifications for its branch.

## Prisma schema repair after the incoming merge

The merge retained the Credit Control relation fields and dropped their enum and model definitions. Restored the nine definitions from the pre-merge schema. Prisma 6.19.3 validation and client generation passed.

Restored the Credit Control role entries inside the incoming shared-permission map. Reconnected the estimate creation and approval checks to the incoming estimate flow, and aligned service amount assertions with the incoming subtotal storage.

### Backend test regressions after merge

Restored saved VAT policy use in billing and per-job credit authorization under billing locks. Restored nested audit redaction, and updated the schema-check test to remove columns that exist in the generated client. Prisma client generation and the server type check passed. Jest passed 2,285 tests in 176 suites, with 360 tests skipped.

## Correction audit, 18 December 2026, before edits
Paths below are relative to server/src unless marked otherwise.
- shared/constants/roles.ts and prisma/seed-department-roles.ts grant review to Credit Control, Credit Manager and account managers, raising to CCU and service staff, final approval to COO. Admin has view, SuperAdmin receives all permissions and middleware/authorize.ts bypasses permission checks. Require explicit role checks.
- server/prisma/schema.prisma Customer.type defaults to INDIVIDUAL and supports CORPORATE (client/features/customers/lib/customer-category.ts). Retain it. creditLimit, creditDays, creditBalance and creditType exist. ONE_TIME_APPROVED currently represents a customer state.
- modules/credit-control/credit-control.routes.ts, credit-requests.service.ts and credit-customers.service.ts expose requests, decisions, documents, checks and customers/export. Regular requests go directly from raised to final, one-time requires review and recommendation. client/features/credit-control/credit-control-page.tsx and use-credit-control.ts combine onboarding and registers.
- modules/service/estimate-approval.ts, job-stage.service.ts, job-stage.writer.ts and modules/credit-control/estimate-credit.ts enforce checks. modules/service/service.routes.ts exposes POST /job-cards/:id/credit-approval. job-billing-step.service.ts and job-billing-gate.ts use creditApprovedById. Preserve history. modules/finance/job-billing.service.ts also needs coverage checks.
- CustomerDocument stores type and URL. credit-requests.service.ts accepts links or PDF bytes in CreditDocumentFile, capped at 1.5 MB. Replace uploads with scoped storage.
- client/lib/table-actions.ts has CSV and client/features/parts-reports/lib/export-report.ts has XLSX. Credit screen currently imports xlsx directly.
- modules/credit-control/credit-notifications.ts and modules/notification/notification.service.ts handle alerts. modules/finance/credit-terms.ts runs overdue refresh. receipt.service.ts reduces invoice outstanding for allocations and credit notes. credit-exposure.ts sums current balances and check reservations. Historical ageing needs dated entries.
- UI inventory includes client/app/(dashboard)/layout.tsx, globals.css tokens, Lucide, Sonner, Field, NumberInput, ModalFame, Card, Badge, LoadingSkeleton, DataTable and DataTableEmptyState. Use native date input with inputCls where appropriate.
## Plan
1. Restrict roles, requests and uploads and preserve historical reads.
2. Add grant lifecycle, reservations and transactional billing, stage and receipt checks.
3. Compute reports and reuse export helpers.
4. Reuse existing forms and tables across credit, estimate and advance screens. Cover skeleton, empty, error, field validation, pending, success and denied states. Check keyboard, stacked mobile and desktop layouts and print where affected.
5. Verify affected tests, types, migration and UI scan.

## Correction milestone, 18 December 2026
Implemented on feature/credit-corrections. The attachment supersedes the manual approval and account manager rules in issue 145.

- Role seed and DB grants restrict VP approval, officer onboarding, uploads and ageing, and CCU requests and read-only registers. Existing CCU officer, manager and general manager roles represent CCU in their branches. Account manager roles retain their unrelated finance permissions. Role checks remain mandatory for privileged users.
- Draft and submitted onboarding reuse CreditControlRequest. isDraft distinguishes saved drafts from submitted RAISED records. Signed terms activate on approval and use the existing CreditTermChange audit. CREDIT_CONTROL_REQUIRED_DOCUMENTS is a comma-separated list, empty by default. Upload PDF, JPG or PNG separately, with a 2 MB decoded limit. The old generic URL upload returns 410. Old PDF files are still downloadable.
- A linked OneTimeCreditGrant uses the request ID. Open-grant uniqueness, grant row locking and the invoice settlement trigger protect use, closure and payment reversal. Customer.type already exists. Only CORPORATE qualifies. The old enum remains for migration compatibility and list filtering, never as an active one-time customer state.
- New estimates default to cash. The latest unbilled estimate reserves its credit portion. The job advance is applied at billing. Active non-cheque job receipts count toward cash due. An unpaid used grant blocks other jobs. An overdue regular bill blocks work even for cash. Old estimate checks remain readable. Removed estimate decision and job credit-approval routes and UI. Historical creditApprovedById remains visible and can still identify previously delivered jobs awaiting billing, but grants no delivery rights. In-app alerts reuse the notification repository. CreditEmailHook is reserved for future use.
- Ageing uses Lagos dates and dated invoice allocations, including reversals. Monthly and quarter-end dates use the same asOf endpoint. The supplied attachment contained no screenshot, so the report follows its specified column order. Both reports use downloadCsv and exportReportXlsx. Apply advance retains old aliases.
- TODO(confirm) Cancelling an unpaid credit bill cancels its grant and requires a new request for rebilling. No discretionary cancellation authority was specified. Existing signed terms remain protected from direct customer edits. There is no new signed-term amendment screen.
- Migrations 20261218090000_credit_corrections and 20261218091000_credit_drafts. Unmatched historical approvals require reconciliation before migration. server/prisma/restore-legacy-credit.sql is a data rollback for use before new activity, with the prior application and prior permission seed. Additive schema and audit history remain. Local migration rehearsal converted two approved and one used grant to cash profiles and restored all three sets of legacy terms. No shared database was accessed.
- Both TypeScript checks passed. 86 backend tests across 11 affected suites and 38 frontend tests passed. Rechecked 13 billing and stage tests after cancellation handling. CSV and XLSX read-back and live PostgreSQL concurrency, payment, historical ageing, role and document tests passed. Prisma generation wrote updated types but Windows locked the engine DLL on replacement. No production deployment or full suite run.
- 36 synthetic Chrome renders of the request, customer, VP, ageing and denied views at 360 and 1366 widths with live components and stubbed hooks. No page overflow or invalid displayed values detected. Checked mobile naira glyphs. These are isolated renders, not authenticated application screenshots. Full modal, estimate, billing, advance, keyboard, contrast, print, PDF and end-to-end special-character verification remain open.
- Changed UI line scan found no emoji or pictographs, text-glyph icons, placeholder question marks, replacement characters, common mojibake, direct enum or null-like outputs, hard-coded hex or pixel/rem sizes, or browser dialogs. Static matching cannot prove all runtime data paths. git diff --check passed.

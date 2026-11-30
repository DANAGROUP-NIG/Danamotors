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

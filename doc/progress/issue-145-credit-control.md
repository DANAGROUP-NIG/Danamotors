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

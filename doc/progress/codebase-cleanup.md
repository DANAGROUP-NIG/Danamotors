# Codebase clean-up (28 Nov 2026)

A repository-wide pass to remove what nothing uses. Every removal was found by tooling, not by eye: reachability from the app's pages and the server's entry points, exported names with no reference anywhere (tests included), dependencies never imported, and ESLint's unused-variable report. Each candidate was checked by hand before deletion; anything still in the git history can be restored with `git checkout <commit>^ -- <path>`.

## Removed

**Repository root**
- `debug.log` (a Chrome crash log) and `.tmp_issue77_update_log.py`, `.tmp_issue77_update_verification.py` (one-off scripts that edited an issue 77 doc).
- `client/tsconfig.tsbuildinfo` is no longer tracked: it is TypeScript's build cache and changed on every typecheck. `*.tsbuildinfo` and `debug.log` are now ignored.

**Issue evidence** (one-off proof for closed issues, owner's decision)
- Issue 79: `doc/testing/issue-79-*.json` (verification results), `issue-79-summary-comment.md` (an unposted comment draft), `issue-79-preview/` and `issue-79-tax-register-preview/` (screenshots, PDFs, XLSX), `doc/prs/issue-79/`.
- Issue 77: `issue-77-frontend-acceptance-results.md`, `issue-77-frontend-verification.md`, `Dana-Motors-Frontend-Testing-Guide.rtf`.
- Issue 112: `doc/progress/issue-112-visual/` (screenshots, PDF, XLSX).
- `doc/testing/verify-monthly-report-output.cjs` (one-off verifier).
- Kept: the issue 79 audit, walkthrough and Kia Plaza import notes, the issue 77 progress and testing guide, the issue 96 report, all progress notes and plans. Links to the removed files now say they are in the git history.

**Client**
- Old QA scripts `client/tests/service-types.cjs` and `vehicle-catalogue.cjs` (they needed an external jsdom folder; nothing ran them).
- 26 files no page reaches: the five role dashboards replaced on 24 Oct (`AccountantDashboard`, `AdminDashboard`, `ServiceAdvisorDashboard`, `TechnicianDashboard`, `WorkshopManagerDashboard`) and `DashboardHeader`; `components/headers/PageHeader.tsx` (the app uses `page-header.tsx`); `components/ui/Aside`, `FadeInSection`, `Section`, `Select`; `hooks/use-click-outside.ts`; `lib/store.ts`; landing `BookingFormFields`, `FileDropzone`, `FormField`; `AuthFooterLinks`, `CustomerDeleteButton`, `UserDeleteButton`; hooks `use-all-customers`, `use-public-branches`, `use-transfer`; unused barrels `features/{credit,customer-portal,enquiry,reports}/index.ts`.
- Unused exports: 24 role lists in `features/auth/roles.ts` (role checks moved to permissions); sample dashboard data in `constant.ts` and `features/landing/constants/landing.data.ts`; hooks and API functions nothing calls (customer credit, enquiry delete, party-note ledgers, PDI labour line, purchase request detail, indent receive and part search, transfer detail and create, unread count); report filter presets; unused types and schemas (forgot password, portal vehicle registration, credit transactions, API error response, warranty acknowledgement error).
- Unused imports and locals reported by ESLint (client lint warnings: 74 before, 24 after, 0 errors).
- Dependencies `next-themes`, `react-dropzone`, `@eslint/eslintrc`, `@eslint/js`, removed from `package.json`, `package-lock.json` and `yarn.lock` (only their own entries; no other version changed).

**Server**
- 34 unused exports: validation schemas for endpoints that no longer exist (invoice and payment create, spare part update, part filters), constants and helpers nothing reads (CSC, late delivery, reports, FPC, stock transfer, warranty, effective permissions, repeat-job window helpers), `InternalServerError`, a private `PartStatus` enum, and `z.infer` type aliases nothing imports (the schemas stay).
- Dependency `@types/bcrypt` (the code uses `bcryptjs`, whose types are kept).

## Kept on purpose

- `server/src/modules/workshop/workshop.openapi.routes.ts`: no code imports it, but Swagger reads every `modules/**/*.routes.ts` for API docs.
- `server/prisma/legacy/*` and `server/prisma/tests/*`: data import and migration tools documented in `doc/reports.md` and the server docs (`npm run legacy:warranty`).
- Both lockfiles in each app: CI installs with `npm ci` (`package-lock.json`) while the setup docs use `yarn install` (`yarn.lock`).
- shadcn primitives such as `CardFooter`: part of the shared component set.
- `client/public/bg/*` hero images (29 MB): the landing page slider uses them.
- `Job_card_flow_design/`: local design references, never tracked (excluded in `.git/info/exclude`).

## Found, not changed (need a product decision)

- The dashboard keeps a "New job card" handler and modal, but `DashboardWelcomeHeader` no longer shows the button that opens it, so the modal can never open. Restore the button or remove the handler and modal.
- `DataTableToolbar` accepts `isLoading` and `isFetching`, which 22 screens pass, but shows no loading state.
- `CustomerSelectWithCreate` accepts `branchId` (the appointment form passes it) but does not scope the customer search by branch.
- The landing hero images total 29 MB; compressing them would speed up the public page.
- CI installs with npm while the docs say yarn; choosing one package manager would let one lockfile go.

## Checks after the clean-up

Client: typecheck clean, lint 0 errors, all node tests as before (156 of 157; `issue117-components` still misses `BillHeads`), production build passes. Server: typecheck clean; full Jest suite on the local test database 2,401 passed, 55 failed, 9 skipped, in the same 12 suites that failed before the clean-up (old fixtures; listed in `jobcard-revamp.md`, phase 12 tests). Before: 2,400 passed, 56 failed. Both lockfiles verified: `yarn install --frozen-lockfile` and a repeat `npm install --package-lock-only` change nothing.

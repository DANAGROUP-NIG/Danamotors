# Branch estimate approval

- Investigation found a staged JobCard with a separate canonical status, server-priced estimate revisions, VAT-exclusive amounts and rounded VAT on the customer subtotal. Review now lives inside the Estimate stage so the repair, billing and delivery stages retain their existing status rules.
- Estimates store the branch review outcome and cycle number. The additive migration defaults existing rows to legacy and new rows to draft. Editing a legacy draft or branch-approved estimate restarts review.
- The JobCard lock protects estimate edits and decisions. Every review event writes a priced snapshot to AuditLog, and the existing in-app notification helper sends the action to the branch administrators or owning adviser.
- The estimate screen reuses the step card, standard fields and buttons. Review has a pending read-only view, reviewer-only discount and rejection controls, inline validation, pending and error feedback, and a read-only breakdown after approval. The breakdown stacks at narrow widths. Print uses the existing estimate print view.
- The canonical JobCard statuses remain OPEN, IN_PROGRESS, WAITING_PARTS, QC, READY, BILLED, DELIVERED and CANCELLED. The estimate review outcomes appear as JobCard substeps.
- The complete migration chain applied to disposable localhost PostgreSQL. Browser checks used synthetic data for the desktop discount preview, the mobile remark validation and the print view with the naira glyph.

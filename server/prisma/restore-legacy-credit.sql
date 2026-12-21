-- Data rollback before accepting new activity. Restore the prior application and role seed together.
BEGIN;
ALTER TABLE "Invoice" DISABLE TRIGGER reconcile_grant_payment;
ALTER TABLE "Invoice" ENABLE TRIGGER close_paid_one_time_credit;
ALTER TABLE "Invoice" ENABLE TRIGGER reopen_reversed_one_time_credit;
ALTER TABLE "CreditControlRequest" DISABLE TRIGGER sync_grant_request;
SELECT set_config('danamotors.credit_terms_actor','system',true);
UPDATE "Customer" c SET "creditType"='ONE_TIME_APPROVED',"creditLimit"=l."creditLimit","creditDays"=l."creditDays"
FROM "LegacyOneTimeTerms" l WHERE l.id=c.id;
UPDATE "Role" SET name='COO' WHERE name='VP';
UPDATE "Role" SET name='CreditControl' WHERE name='Credit Officer';
COMMIT;

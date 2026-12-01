BEGIN;

CREATE TABLE IF NOT EXISTS "CreditDocumentFile" (
    "documentId" TEXT PRIMARY KEY REFERENCES "CustomerDocument"(id) ON DELETE CASCADE ON UPDATE CASCADE,
    pdf BYTEA NOT NULL
);

DROP INDEX IF EXISTS "CreditRequestDecision_requestId_status_key";
CREATE UNIQUE INDEX IF NOT EXISTS "CreditRequestDecision_single_transition_key"
    ON "CreditRequestDecision" ("requestId", status) WHERE status <> 'CLOSED';
CREATE INDEX IF NOT EXISTS "CreditRequestDecision_requestId_status_idx"
    ON "CreditRequestDecision" ("requestId", status);

CREATE OR REPLACE FUNCTION reopen_reversed_one_time_credit()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    settled_request "CreditControlRequest"%ROWTYPE;
    customer_type "CreditType";
    previous_actor text;
BEGIN
    IF NOT EXISTS (
        SELECT FROM "Invoice" WHERE id = NEW.id AND "cancelledAt" IS NULL
          AND UPPER(status) NOT IN ('CANCELLED', 'CANCELED', 'VOID')
          AND ROUND("outstandingAmount"::numeric, 2) > 0
    ) THEN
        RETURN NEW;
    END IF;

    SELECT * INTO settled_request FROM "CreditControlRequest"
    WHERE "customerId" = NEW."customerId" AND "jobCardId" = NEW."jobCardId"
      AND kind = 'ONE_TIME' AND status = 'CLOSED'
    ORDER BY "createdAt" DESC, id DESC LIMIT 1;
    IF NOT FOUND THEN RETURN NEW; END IF;

    SELECT "creditType" INTO customer_type FROM "Customer"
    WHERE id = NEW."customerId" FOR UPDATE;

    -- A second invoice event in the same transaction can see the reopened request.
    IF NOT EXISTS (
        SELECT FROM "CreditControlRequest" WHERE id = settled_request.id AND status = 'CLOSED'
    ) THEN RETURN NEW; END IF;

    IF customer_type <> 'NONE' OR EXISTS (
        SELECT FROM "CreditControlRequest"
        WHERE "customerId" = NEW."customerId" AND status NOT IN ('DECLINED', 'CLOSED')
    ) THEN
        RAISE EXCEPTION 'Cannot reverse one-time credit settlement while another credit arrangement is open';
    END IF;

    UPDATE "CreditControlRequest" SET status = 'APPROVED' WHERE id = settled_request.id;
    previous_actor := COALESCE(current_setting('danamotors.credit_terms_actor', true), '');
    PERFORM set_config('danamotors.credit_terms_actor', 'system', true);
    UPDATE "Customer" SET "creditType" = 'ONE_TIME_APPROVED',
        "creditLimit" = settled_request.amount, "creditDays" = settled_request."creditDays",
        "updatedAt" = CURRENT_TIMESTAMP WHERE id = NEW."customerId";
    PERFORM set_config('danamotors.credit_terms_actor', previous_actor, true);
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS reopen_reversed_one_time_credit ON "Invoice";
CREATE CONSTRAINT TRIGGER reopen_reversed_one_time_credit
AFTER UPDATE OF "outstandingAmount" ON "Invoice"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
WHEN (
    NEW."jobCardId" IS NOT NULL
    AND ROUND(OLD."outstandingAmount"::numeric, 2) <= 0
    AND ROUND(NEW."outstandingAmount"::numeric, 2) > 0
)
EXECUTE FUNCTION reopen_reversed_one_time_credit();

COMMIT;

BEGIN;

-- CreateEnum
DO $$ BEGIN
    CREATE TYPE "CreditType" AS ENUM ('NONE', 'SIGNED_MOU', 'ONE_TIME_APPROVED');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- CreateEnum
DO $$ BEGIN
    CREATE TYPE "CreditCheckStatus" AS ENUM ('PENDING', 'APPROVED', 'DECLINED', 'SUPERSEDED');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- CreateEnum
DO $$ BEGIN
    CREATE TYPE "CreditRequestKind" AS ENUM ('ONE_TIME', 'SIGNED_MOU');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- CreateEnum
DO $$ BEGIN
    CREATE TYPE "CreditRequestStatus" AS ENUM ('RAISED', 'UNDER_REVIEW', 'RECOMMENDED', 'NOT_RECOMMENDED', 'APPROVED', 'DECLINED', 'CLOSED');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- AlterTable
ALTER TABLE "Customer" ADD COLUMN IF NOT EXISTS "creditType" "CreditType" NOT NULL DEFAULT 'NONE';

-- CreateTable
CREATE TABLE IF NOT EXISTS "CreditCheck" (
    "id" TEXT NOT NULL,
    "estimateId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "status" "CreditCheckStatus" NOT NULL DEFAULT 'PENDING',
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "comment" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CreditCheck_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "CreditControlRequest" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "jobCardId" TEXT,
    "estimateId" TEXT,
    "kind" "CreditRequestKind" NOT NULL,
    "status" "CreditRequestStatus" NOT NULL DEFAULT 'RAISED',
    "amount" DECIMAL(18,2) NOT NULL,
    "creditDays" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CreditControlRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "CreditRequestDecision" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "status" "CreditRequestStatus" NOT NULL,
    "actorId" TEXT NOT NULL,
    "comment" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CreditRequestDecision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "CreditTermChange" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "oldLimit" DECIMAL(18,2),
    "newLimit" DECIMAL(18,2),
    "oldDays" INTEGER,
    "newDays" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CreditTermChange_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "CreditCheck_estimateId_key" ON "CreditCheck"("estimateId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CreditCheck_customerId_status_idx" ON "CreditCheck"("customerId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CreditControlRequest_customerId_status_idx" ON "CreditControlRequest"("customerId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CreditControlRequest_jobCardId_idx" ON "CreditControlRequest"("jobCardId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CreditControlRequest_status_createdAt_idx" ON "CreditControlRequest"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "CreditRequestDecision_requestId_status_key" ON "CreditRequestDecision"("requestId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CreditTermChange_customerId_createdAt_idx" ON "CreditTermChange"("customerId", "createdAt");

-- AddForeignKey
DO $$ BEGIN
    ALTER TABLE "CreditCheck" ADD CONSTRAINT "CreditCheck_estimateId_fkey" FOREIGN KEY ("estimateId") REFERENCES "Estimate"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- AddForeignKey
DO $$ BEGIN
    ALTER TABLE "CreditCheck" ADD CONSTRAINT "CreditCheck_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- AddForeignKey
DO $$ BEGIN
    ALTER TABLE "CreditControlRequest" ADD CONSTRAINT "CreditControlRequest_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- AddForeignKey
DO $$ BEGIN
    ALTER TABLE "CreditControlRequest" ADD CONSTRAINT "CreditControlRequest_jobCardId_fkey" FOREIGN KEY ("jobCardId") REFERENCES "JobCard"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- AddForeignKey
DO $$ BEGIN
    ALTER TABLE "CreditControlRequest" ADD CONSTRAINT "CreditControlRequest_estimateId_fkey" FOREIGN KEY ("estimateId") REFERENCES "Estimate"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- AddForeignKey
DO $$ BEGIN
    ALTER TABLE "CreditRequestDecision" ADD CONSTRAINT "CreditRequestDecision_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "CreditControlRequest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- AddForeignKey
DO $$ BEGIN
    ALTER TABLE "CreditTermChange" ADD CONSTRAINT "CreditTermChange_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
    ALTER TABLE "CreditControlRequest" ADD CONSTRAINT "CreditControlRequest_valid_terms"
        CHECK ("amount" > 0 AND (
            ("kind" = 'ONE_TIME' AND "creditDays" BETWEEN 10 AND 15 AND "jobCardId" IS NOT NULL)
            OR ("kind" = 'SIGNED_MOU' AND "creditDays" BETWEEN 0 AND 3650)
        ));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE OR REPLACE FUNCTION prevent_credit_audit_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Credit audit records are append-only';
END;
$$;

DROP TRIGGER IF EXISTS credit_term_changes_append_only ON "CreditTermChange";
CREATE TRIGGER credit_term_changes_append_only
BEFORE UPDATE OR DELETE ON "CreditTermChange"
FOR EACH ROW EXECUTE FUNCTION prevent_credit_audit_mutation();

DROP TRIGGER IF EXISTS credit_request_decisions_append_only ON "CreditRequestDecision";
CREATE TRIGGER credit_request_decisions_append_only
BEFORE UPDATE OR DELETE ON "CreditRequestDecision"
FOR EACH ROW EXECUTE FUNCTION prevent_credit_audit_mutation();

CREATE UNIQUE INDEX IF NOT EXISTS "CreditControlRequest_customer_open_key"
ON "CreditControlRequest"("customerId") WHERE status NOT IN ('DECLINED', 'CLOSED');

CREATE OR REPLACE FUNCTION audit_customer_credit_terms()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    terms_actor text := NULLIF(current_setting('danamotors.credit_terms_actor', true), '');
    audit_actor text := COALESCE(terms_actor, NULLIF(current_setting('danamotors.customer_actor', true), ''));
    old_limit numeric;
    old_days integer;
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF NEW."creditType" = OLD."creditType"
            AND NEW."creditLimit" IS NOT DISTINCT FROM OLD."creditLimit"
            AND NEW."creditDays" IS NOT DISTINCT FROM OLD."creditDays" THEN
            RETURN NEW;
        END IF;
        IF (OLD."creditType" <> 'NONE' OR NEW."creditType" <> 'NONE') AND terms_actor IS NULL THEN
            RAISE EXCEPTION 'Use Credit Control to change approved customer terms';
        END IF;
        old_limit := OLD."creditLimit";
        old_days := OLD."creditDays";
    ELSE
        IF NEW."creditType" <> 'NONE' AND terms_actor IS NULL THEN
            RAISE EXCEPTION 'Use Credit Control to activate customer terms';
        END IF;
        IF NEW."creditLimit" IS NULL AND NEW."creditDays" IS NULL THEN
            RETURN NEW;
        END IF;
        audit_actor := COALESCE(audit_actor, NEW."createdById");
    END IF;
    IF old_limit IS DISTINCT FROM NEW."creditLimit"::numeric OR old_days IS DISTINCT FROM NEW."creditDays" THEN
        INSERT INTO "CreditTermChange" (id, "customerId", "actorId", "oldLimit", "newLimit", "oldDays", "newDays")
        VALUES (gen_random_uuid()::text, NEW.id, COALESCE(audit_actor, 'system'),
            old_limit, NEW."creditLimit", old_days, NEW."creditDays");
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS customer_credit_terms_audit ON "Customer";
CREATE TRIGGER customer_credit_terms_audit
AFTER INSERT OR UPDATE OF "creditType", "creditLimit", "creditDays" ON "Customer"
FOR EACH ROW EXECUTE FUNCTION audit_customer_credit_terms();

CREATE OR REPLACE FUNCTION close_paid_one_time_credit()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    request_id text;
BEGIN
    IF NEW."jobCardId" IS NULL OR NEW."cancelledAt" IS NOT NULL
        OR UPPER(NEW.status) IN ('CANCELLED', 'CANCELED', 'VOID')
        OR ROUND(NEW."outstandingAmount"::numeric, 2) > 0 THEN
        RETURN NEW;
    END IF;
    SELECT id INTO request_id
    FROM "CreditControlRequest"
    WHERE "customerId" = NEW."customerId" AND "jobCardId" = NEW."jobCardId"
      AND kind = 'ONE_TIME' AND status = 'APPROVED'
    LIMIT 1;
    IF NOT FOUND THEN
        RETURN NEW;
    END IF;
    PERFORM id FROM "Customer" WHERE id = NEW."customerId" FOR UPDATE;
    IF EXISTS (
        SELECT 1 FROM "Invoice"
        WHERE "customerId" = NEW."customerId" AND "jobCardId" = NEW."jobCardId"
          AND "cancelledAt" IS NULL AND UPPER(status) NOT IN ('CANCELLED', 'CANCELED', 'VOID')
          AND ROUND("outstandingAmount"::numeric, 2) > 0
    ) OR NOT EXISTS (
        SELECT 1 FROM "Invoice"
        WHERE "customerId" = NEW."customerId" AND "jobCardId" = NEW."jobCardId"
          AND "cancelledAt" IS NULL AND UPPER(status) NOT IN ('CANCELLED', 'CANCELED', 'VOID')
    ) THEN
        RETURN NEW;
    END IF;
    UPDATE "CreditControlRequest" SET status = 'CLOSED' WHERE id = request_id AND status = 'APPROVED';
    IF NOT FOUND THEN
        RETURN NEW;
    END IF;
    PERFORM set_config('danamotors.credit_terms_actor', 'system', true);
    UPDATE "Customer" SET "creditType" = 'NONE', "creditLimit" = NULL, "creditDays" = NULL,
        "updatedAt" = CURRENT_TIMESTAMP WHERE id = NEW."customerId" AND "creditType" = 'ONE_TIME_APPROVED';
    INSERT INTO "CreditRequestDecision" (id, "requestId", status, "actorId", comment)
    VALUES (gen_random_uuid()::text, request_id, 'CLOSED', 'system', 'Linked bill fully settled');
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS close_paid_one_time_credit ON "Invoice";
CREATE CONSTRAINT TRIGGER close_paid_one_time_credit
AFTER INSERT OR UPDATE ON "Invoice"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
WHEN (
    NEW."jobCardId" IS NOT NULL
    AND NEW."cancelledAt" IS NULL
    AND UPPER(NEW.status) NOT IN ('CANCELLED', 'CANCELED', 'VOID')
    AND ROUND(NEW."outstandingAmount"::numeric, 2) <= 0
)
EXECUTE FUNCTION close_paid_one_time_credit();

INSERT INTO "Role" (id, name, "updatedAt")
VALUES (gen_random_uuid()::text, 'CreditControl', CURRENT_TIMESTAMP), (gen_random_uuid()::text, 'COO', CURRENT_TIMESTAMP)
ON CONFLICT (name) DO NOTHING;

INSERT INTO "Permission" (id, name)
SELECT gen_random_uuid()::text, permission_name
FROM (VALUES ('creditcontrol:check:decide'), ('creditcontrol:request:approve'), ('creditcontrol:request:raise')) AS permission(permission_name)
ON CONFLICT (name) DO NOTHING;

INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT role.id, permission.id
FROM (VALUES
    ('CreditControl', 'creditcontrol:check:decide'),
    ('CreditControl', 'customer:read'),
    ('COO', 'creditcontrol:request:approve'),
    ('AccountManager', 'creditcontrol:check:decide'),
    ('GeneralAccountManager', 'creditcontrol:check:decide'),
    ('CCUManager', 'creditcontrol:request:raise'),
    ('GeneralCCUManager', 'creditcontrol:request:raise'),
    ('CCUOfficer', 'creditcontrol:request:raise'),
    ('ServiceManager', 'creditcontrol:request:raise'),
    ('ServiceAdviser', 'creditcontrol:request:raise')
) AS grants(role_name, permission_name)
JOIN "Role" role ON role.name = grants.role_name
JOIN "Permission" permission ON permission.name = grants.permission_name
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

COMMIT;

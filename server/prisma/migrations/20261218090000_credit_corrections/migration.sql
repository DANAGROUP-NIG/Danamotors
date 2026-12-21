BEGIN;
ALTER TABLE "CustomerDocument" ADD COLUMN "contentBase64" text, ADD COLUMN "fileName" text,
 ADD COLUMN "mimeType" text, ADD COLUMN "sizeBytes" integer, ADD COLUMN "documentType" text, ADD COLUMN "uploadedById" text;
CREATE TABLE "OneTimeCreditGrant" (
 id text PRIMARY KEY REFERENCES "CreditControlRequest"(id),
 "customerId" text NOT NULL REFERENCES "Customer"(id),
 "jobCardId" text NOT NULL REFERENCES "JobCard"(id),
 "estimateId" text REFERENCES "Estimate"(id),
 amount numeric(18,2) NOT NULL CHECK(amount > 0),
 "paymentDays" integer NOT NULL CHECK("paymentDays" BETWEEN 10 AND 15),
 reason text NOT NULL,
 status text NOT NULL DEFAULT 'REQUESTED' CHECK(status IN ('REQUESTED','APPROVED','USED','SETTLED','CLOSED','DECLINED','CANCELLED')),
 "creditOfficerRecommendation" text, "recommendedById" text, "vpRemark" text, "decidedById" text,
 "createdById" text NOT NULL, "createdAt" timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "decidedAt" timestamp, "usedAt" timestamp, "settledAt" timestamp, "closedAt" timestamp,
 "invoiceId" text UNIQUE REFERENCES "Invoice"(id)
);
CREATE INDEX "OneTimeCreditGrant_customerId_status_idx" ON "OneTimeCreditGrant"("customerId",status);
CREATE UNIQUE INDEX grant_open ON "OneTimeCreditGrant"("customerId") WHERE status NOT IN ('CLOSED','CANCELLED','DECLINED');
ALTER TABLE "Estimate" ADD COLUMN "payWithCredit" boolean NOT NULL DEFAULT false,
 ADD COLUMN "creditPortion" numeric(18,2) NOT NULL DEFAULT 0,
 ADD COLUMN "cashPortion" numeric(18,2) NOT NULL DEFAULT 0,
 ADD COLUMN "grantId" text REFERENCES "OneTimeCreditGrant"(id);

-- Preserve original terms for a data rollback. Do not invent missing job links.
CREATE TABLE "LegacyOneTimeTerms" AS SELECT id,"creditLimit","creditDays" FROM "Customer" WHERE "creditType"='ONE_TIME_APPROVED';
INSERT INTO "OneTimeCreditGrant"(id,"customerId","jobCardId","estimateId",amount,"paymentDays",reason,
 "createdById","createdAt",status,"invoiceId","usedAt","decidedAt","decidedById","vpRemark","settledAt","closedAt")
SELECT r.id,r."customerId",r."jobCardId",r."estimateId",r.amount,r."creditDays",r.reason,r."createdById",r."createdAt",
 CASE WHEN r.status='DECLINED' THEN 'DECLINED' WHEN r.status='CLOSED' OR i."outstandingAmount"<=0 THEN 'CLOSED'
 WHEN i.id IS NOT NULL THEN 'USED' WHEN r.status='APPROVED' THEN 'APPROVED' ELSE 'REQUESTED' END,
 i.id,i."issuedDate",d."createdAt",d."actorId",d.comment,
 CASE WHEN i."outstandingAmount"<=0 THEN i."updatedAt" END, CASE WHEN i."outstandingAmount"<=0 THEN i."updatedAt" END
FROM "CreditControlRequest" r
LEFT JOIN "Invoice" i ON i."jobCardId"=r."jobCardId" AND i."customerId"=r."customerId" AND i."billType"='CREDIT'
 AND i."cancelledAt" IS NULL AND r.status IN ('APPROVED','CLOSED') AND i."issuedDate">=r."createdAt"
LEFT JOIN LATERAL (SELECT * FROM "CreditRequestDecision" WHERE "requestId"=r.id AND status IN ('APPROVED','DECLINED') ORDER BY "createdAt" DESC LIMIT 1) d ON true
WHERE r.kind='ONE_TIME';
DO $$ BEGIN
 IF EXISTS (SELECT FROM "LegacyOneTimeTerms" l WHERE NOT EXISTS (SELECT FROM "OneTimeCreditGrant" g
 WHERE g."customerId"=l.id AND g.status IN ('APPROVED','USED','CLOSED'))) THEN
 RAISE EXCEPTION 'Resolve missing one-time request links before migration'; END IF;
END $$;
SELECT set_config('danamotors.credit_terms_actor','system',true);
UPDATE "Customer" SET "creditType"='NONE',"creditLimit"=NULL,"creditDays"=NULL WHERE "creditType"='ONE_TIME_APPROVED';
UPDATE "CreditControlRequest" SET status='CLOSED' WHERE status='APPROVED' AND id IN (SELECT id FROM "OneTimeCreditGrant" WHERE status='CLOSED');

CREATE FUNCTION sync_grant_request() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.kind='ONE_TIME' THEN
  IF TG_OP='INSERT' THEN
   INSERT INTO "OneTimeCreditGrant"(id,"customerId","jobCardId","estimateId",amount,"paymentDays",reason,"createdById","createdAt")
   VALUES(NEW.id,NEW."customerId",NEW."jobCardId",NEW."estimateId",NEW.amount,NEW."creditDays",NEW.reason,NEW."createdById",NEW."createdAt");
  ELSIF NEW.status IN ('APPROVED','DECLINED') THEN
   UPDATE "OneTimeCreditGrant" SET status=NEW.status::text WHERE id=NEW.id AND status='REQUESTED';
  END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER sync_grant_request AFTER INSERT OR UPDATE OF status ON "CreditControlRequest" FOR EACH ROW EXECUTE FUNCTION sync_grant_request();

-- Supersede legacy triggers that changed the customer's terms on receipt or reversal.
ALTER TABLE "Invoice" DISABLE TRIGGER close_paid_one_time_credit;
ALTER TABLE "Invoice" DISABLE TRIGGER reopen_reversed_one_time_credit;
CREATE FUNCTION reconcile_grant_payment() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE gid text;
BEGIN
 SELECT id INTO gid FROM "OneTimeCreditGrant" WHERE "invoiceId"=NEW.id FOR UPDATE;
 IF gid IS NULL THEN RETURN NEW; END IF;
 IF NEW."outstandingAmount"<=0 THEN
  UPDATE "OneTimeCreditGrant" SET status='SETTLED',"settledAt"=CURRENT_TIMESTAMP WHERE id=gid AND status='USED';
  UPDATE "OneTimeCreditGrant" SET status='CLOSED',"closedAt"=CURRENT_TIMESTAMP WHERE id=gid AND status='SETTLED';
  UPDATE "CreditControlRequest" SET status='CLOSED' WHERE id=gid;
 ELSE
  UPDATE "OneTimeCreditGrant" SET status='USED',"closedAt"=NULL,"settledAt"=NULL WHERE id=gid AND status='CLOSED';
  UPDATE "CreditControlRequest" SET status='APPROVED' WHERE id=gid AND status='CLOSED';
 END IF;
 RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER reconcile_grant_payment AFTER INSERT OR UPDATE OF "outstandingAmount" ON "Invoice"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION reconcile_grant_payment();

UPDATE "Role" SET name='VP' WHERE name='COO';
UPDATE "Role" SET name='Credit Officer' WHERE name='CreditControl';
DELETE FROM "RolePermission" WHERE "permissionId" IN (SELECT id FROM "Permission" WHERE name LIKE 'creditcontrol:%');
INSERT INTO "Permission"(id,name) SELECT gen_random_uuid()::text,p
 FROM unnest(ARRAY['creditcontrol:approve','creditcontrol:documents:upload','creditcontrol:ageing']) p ON CONFLICT(name) DO NOTHING;
INSERT INTO "RolePermission"("roleId","permissionId")
 SELECT r.id,p.id FROM "Role" r CROSS JOIN "Permission" p WHERE
 (r.name='VP' AND p.name='creditcontrol:approve') OR
 (r.name='Credit Officer' AND p.name IN ('creditcontrol:view','creditcontrol:export','creditcontrol:onboard','creditcontrol:request:recommend','creditcontrol:documents:upload','creditcontrol:ageing')) OR
 (r.name IN ('CCUManager','GeneralCCUManager','CCUOfficer') AND p.name IN ('creditcontrol:request:raise','creditcontrol:view','creditcontrol:export'));
COMMIT;

"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { isAxiosError } from "axios";
import { Loader2, LogIn, User } from "lucide-react";
import { toast } from "sonner";
import ModalFame from "@/components/modals/ModalFame";
import { Button } from "@/components/ui/button";
import { Field, inputCls } from "@/components/forms/FormField";
import { useAuth } from "@/features/auth/hooks/use-auth";
import { WARRANTY_PERMISSIONS } from "@/features/auth/roles";
import { CampaignAlertModal, useCampaignAlert } from "@/features/campaigns/components/CampaignAlertDialog";
import { WarrantyCheckPanel, ackRequiredCheck } from "@/features/warranty/components/WarrantyCheckPanel";
import { useVehicleWarranty } from "@/features/warranty/hooks/use-warranty";
import type { WarrantyCheck } from "@/features/warranty/types/warranty.types";
import { WorkshopPicker } from "@/features/job-cards/components/WorkshopPicker";
import { useCreateJobCard } from "@/features/job-cards/hooks/use-create-job-card";
import { bookingCheckInGaps, bookingCheckInPayload } from "@/features/service-transactions/booking.logic";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { formatDateTime, formatKm } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { Appointment } from "../types/appointment.types";

type FieldError = { field: string; message: string };

/**
 * Checking a booked vehicle in opens its job card. The advisor records the odometer, informs the
 * customer of warranty cover and open campaigns, and names who received the vehicle. The job card's
 * check-in then takes the promised delivery, the walk-around and the customer's signature.
 * A vehicle on a campaign's affected list first gets the campaign pop-up (shown one after the other,
 * never stacked, so Escape cannot close both).
 */
export function CheckInVehicleDialog({ appointment, onClose }: { appointment: Appointment; onClose: () => void }) {
  const router = useRouter();
  const { user, isSuperAdmin, hasPermission } = useAuth();
  const canSeeWarranty = isSuperAdmin || hasPermission(WARRANTY_PERMISSIONS.READ);
  const create = useCreateJobCard();
  const campaignAlert = useCampaignAlert(appointment.vehicleId);

  const [mileage, setMileage] = useState("");
  const [odometerReplaced, setOdometerReplaced] = useState(false);
  const [odometerReplacedReason, setOdometerReplacedReason] = useState("");
  const [serviceAdvisorId, setServiceAdvisorId] = useState(user?.role === "ServiceAdviser" ? user.id : "");
  const [serviceTypeId, setServiceTypeId] = useState("");
  const [request, setRequest] = useState("");
  const [acknowledged, setAcknowledged] = useState(false);
  const [serverCheck, setServerCheck] = useState<WarrantyCheck | null>(null);
  const [fieldError, setFieldError] = useState<FieldError | null>(null);

  const digits = mileage.replace(/,/g, "");
  const parsed = /^\d+$/.test(digits) ? Number(digits) : undefined;
  const debounced = useDebouncedValue(parsed, 450);
  const warranty = useVehicleWarranty(appointment.vehicleId, debounced, canSeeWarranty && debounced !== undefined);
  // Before a reading is typed, the last recorded one is shown for reference.
  const baseline = useVehicleWarranty(appointment.vehicleId, undefined, canSeeWarranty);
  const check = serverCheck ?? (debounced !== undefined ? warranty.data : undefined);

  useEffect(() => {
    setAcknowledged(false);
    setServerCheck(null);
  }, [debounced]);

  const lastRecorded = baseline.data?.vehicle.lastRecordedMileage ?? null;
  const tooLow = parsed !== undefined && lastRecorded !== null && parsed < lastRecorded;
  const needsAck = canSeeWarranty && Boolean(check?.requiresAcknowledgement) && !acknowledged;
  const arrival = {
    mileage: parsed,
    serviceAdvisorId,
    odometerReplaced: tooLow && odometerReplaced,
    odometerReplacedReason,
    serviceTypeId,
    request,
  };
  const gaps = bookingCheckInGaps(appointment, arrival);
  const blocker =
    gaps[0] ??
    (tooLow && !odometerReplaced ? "The mileage is below the last reading. Tick odometer replaced or correct it" : undefined) ??
    (needsAck ? "Acknowledge the warranty and campaign check" : undefined);
  const errorFor = (field: string) => (fieldError?.field === field ? fieldError.message : undefined);

  function submit() {
    if (create.isPending || blocker || parsed === undefined) return;
    setFieldError(null);
    create.mutate(
      bookingCheckInPayload(appointment, {
        ...arrival,
        mileage: parsed,
        warrantyAcknowledged: acknowledged && check?.coverage.status === "ACTIVE",
        acknowledgedCampaignIds: acknowledged ? (check?.openCampaigns ?? []).map((c) => c.campaignId) : [],
      }),
      {
        onSuccess: (card) => {
          toast.success(`Job card ${card.jobNumber} opened. Continue with check-in.`);
          if (card.warrantyCase) toast.success(`Warranty case ${card.warrantyCase.caseNumber} opened`);
          onClose();
          router.push(`/job-cards/${card.id}`);
        },
        onError: (error) => {
          const latest = ackRequiredCheck(error);
          if (latest) {
            // Coverage or campaigns changed since the check ran: show the server's view and ask again.
            setServerCheck(latest);
            setAcknowledged(false);
            toast.error("The warranty check changed. Review it and acknowledge again.");
            return;
          }
          const response = isAxiosError(error) ? error.response?.data : undefined;
          const message: string = response?.message || "The vehicle was not checked in. Try again.";
          if (response?.details?.field) setFieldError({ field: response.details.field, message });
          toast.error(message);
        },
      },
    );
  }

  if (campaignAlert.open) {
    return (
      <CampaignAlertModal
        vin={campaignAlert.vin}
        campaigns={campaignAlert.campaigns}
        context="checkin"
        onContinue={campaignAlert.dismiss}
        continueLabel="Continue to check-in"
        onCancel={onClose}
        cancelLabel="Cancel check-in"
      />
    );
  }

  const vehicle = appointment.vehicle as { vin?: string; make?: string; model?: string; registrationNumber?: string } | undefined;
  const customerName = appointment.customer ? `${appointment.customer.firstName} ${appointment.customer.lastName}` : undefined;

  return (
    <ModalFame
      isOpen
      onClose={() => !create.isPending && onClose()}
      preventAccidentalClose
      title="Check in vehicle"
      description="Opens the job card for this booking. On the job card you then confirm the details, walk round the vehicle and take the customer's signature."
    >
      <form
        className="grid gap-5"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <div className="flex items-start gap-4 rounded-xl border border-border bg-muted/40 p-4">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <User className="size-5" aria-hidden="true" />
          </span>
          <dl className="min-w-0 text-sm">
            <dt className="sr-only">Customer</dt>
            <dd className="font-semibold">{customerName ?? "Customer not provided"}</dd>
            <dt className="sr-only">Vehicle</dt>
            <dd>
              {[vehicle?.registrationNumber, [vehicle?.make, vehicle?.model].filter(Boolean).join(" "), vehicle?.vin].filter(Boolean).join(", ")}
            </dd>
            <dt className="sr-only">Booked for</dt>
            <dd className="text-muted-foreground">
              Booked for {formatDateTime(appointment.scheduledAt)}
              {appointment.branch?.name && `, ${appointment.branch.name}`}
            </dd>
          </dl>
        </div>

        <Field label="Current mileage (km)" required error={errorFor("mileage")}>
          <input
            autoFocus
            className={cn(inputCls, "h-12 text-base tabular-nums", (tooLow && !odometerReplaced) || errorFor("mileage") ? "border-destructive" : undefined)}
            inputMode="numeric"
            autoComplete="off"
            aria-invalid={(tooLow && !odometerReplaced) || !!errorFor("mileage")}
            aria-describedby="check-in-mileage-help"
            value={mileage}
            onChange={(event) => setMileage(event.target.value.replace(/[^\d,]/g, ""))}
          />
          <span id="check-in-mileage-help" className={cn("text-sm", tooLow && !odometerReplaced ? "text-destructive" : "text-muted-foreground")}>
            {lastRecorded != null ? `Last recorded ${formatKm(lastRecorded)}` : "No earlier reading is recorded for this vehicle"}
            {appointment.mileage != null && `. Booked at ${formatKm(appointment.mileage)}`}
            {tooLow && !odometerReplaced && ". The new reading cannot be lower unless the odometer was replaced"}
          </span>
        </Field>

        {tooLow && (
          <div className="grid gap-3">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={odometerReplaced} onChange={(event) => setOdometerReplaced(event.target.checked)} />
              The odometer was replaced
            </label>
            {odometerReplaced && (
              <Field label="Reason for the odometer replacement" required error={errorFor("odometerReplacedReason")}>
                <input className={inputCls} maxLength={300} value={odometerReplacedReason} onChange={(event) => setOdometerReplacedReason(event.target.value)} />
              </Field>
            )}
          </div>
        )}

        {!appointment.serviceTypeId && (
          <WorkshopPicker
            label="Workshop service type"
            required
            endpoint="/workshop-masters?kind=SERVICE_TYPE"
            collection="items"
            value={serviceTypeId}
            onChange={setServiceTypeId}
            error={errorFor("serviceTypeId")}
          />
        )}

        {!appointment.requests?.length && (
          <Field label="Customer request" required error={errorFor("complaints")}>
            <input className={inputCls} maxLength={500} value={request} onChange={(event) => setRequest(event.target.value)} />
            <span className="text-sm text-muted-foreground">The booking has no request. Add more on the job card Details step.</span>
          </Field>
        )}

        <WorkshopPicker
          label="Received by (service advisor)"
          required
          endpoint={`/service/staff?role=ServiceAdviser&branchId=${appointment.branchId ?? ""}`}
          collection="users"
          value={serviceAdvisorId}
          onChange={setServiceAdvisorId}
          error={errorFor("serviceAdvisorId")}
        />

        {canSeeWarranty && (
          <WarrantyCheckPanel
            variant="checkin"
            check={check}
            isFetching={warranty.isFetching}
            isError={warranty.isError}
            acknowledged={acknowledged}
            onAcknowledgedChange={setAcknowledged}
            acknowledgedBy={user ? `${user.firstName} ${user.lastName}` : undefined}
            emptyText="Enter the current mileage to check warranty and open campaigns."
          />
        )}

        <div className="grid gap-3 border-t border-border pt-4">
          {blocker && (
            <p role="status" className="text-sm text-muted-foreground">
              {blocker}.
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" disabled={create.isPending} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={create.isPending || !!blocker || (canSeeWarranty && warranty.isFetching)}>
              {create.isPending ? <Loader2 className="mr-1.5 size-4 animate-spin" aria-hidden="true" /> : <LogIn className="mr-1.5 size-4" aria-hidden="true" />}
              {create.isPending ? "Opening job card" : "Check in and open job card"}
            </Button>
          </div>
        </div>
      </form>
    </ModalFame>
  );
}

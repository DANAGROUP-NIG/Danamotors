"use client";

import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2, UserRound } from "lucide-react";
import ModalFame from "@/components/modals/ModalFame";
import { Button } from "@/components/ui/button";
import { Field, inputCls } from "@/components/forms/FormField";
import { BILLING_RETURN_NOTE_MAX, billingReturnSchema, type BillingReturnValues } from "../../lib/estimate.logic";
import type { StageBarProps } from "../check-in/CheckInStep";

/** "Return to service advisor": the billing officer hands the job back before the advance is paid in full. */
export function ReturnToAdvisorDialog({
  open,
  advisor,
  pending,
  onConfirm,
  onClose,
}: {
  open: boolean;
  advisor: string | null;
  pending: boolean;
  onConfirm: (note: string) => void;
  onClose: () => void;
}) {
  const form = useForm<BillingReturnValues>({ resolver: zodResolver(billingReturnSchema), defaultValues: { note: "" } });
  const close = () => {
    if (pending) return;
    form.reset();
    onClose();
  };
  return (
    <ModalFame
      isOpen={open}
      onClose={close}
      preventAccidentalClose
      title="Return to service advisor"
      description={`${advisor ?? "The service advisor"} gets a notification with your note and decides what happens next.`}
    >
      <form className="grid gap-4" noValidate onSubmit={form.handleSubmit((values) => !pending && onConfirm(values.note))}>
        <Field label="Note to the service advisor" required error={form.formState.errors.note?.message}>
          <textarea className={`${inputCls} h-28 py-2`} maxLength={BILLING_RETURN_NOTE_MAX} disabled={pending} autoFocus {...form.register("note")} />
          <span className="text-xs text-muted-foreground">For example: the customer pays the rest of the advance on Friday.</span>
        </Field>
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" onClick={close} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" disabled={pending}>
            {pending && <Loader2 className="animate-spin" aria-hidden="true" />}
            {pending ? "Returning" : "Return to service advisor"}
          </Button>
        </div>
      </form>
    </ModalFame>
  );
}

/** The billing officer's Return to service advisor: the button and its note dialog. Nothing when not offered. */
export function ReturnToAdvisorButton({ bar, advisor }: { bar: StageBarProps; advisor: string | null }) {
  const [open, setOpen] = useState(false);
  const offered = bar.secondary.some((view) => view.action === "RETURN_FROM_BILLING" && view.enabled);
  if (!offered) return null;
  const pending = bar.pending === "RETURN_FROM_BILLING";
  return (
    <>
      <Button type="button" variant="outline" disabled={pending} onClick={() => setOpen(true)}>
        <UserRound aria-hidden="true" />
        Return to service advisor
      </Button>
      <ReturnToAdvisorDialog
        open={open}
        advisor={advisor}
        pending={pending}
        onConfirm={(note) => bar.onNoteAction("RETURN_FROM_BILLING", note, () => setOpen(false))}
        onClose={() => setOpen(false)}
      />
    </>
  );
}

/** The generic bar cannot ask for a note, so the return is taken out of it and offered by ReturnToAdvisorButton. */
export const withoutBillingReturn = (bar: StageBarProps): StageBarProps => ({
  ...bar,
  secondary: bar.secondary.filter((view) => view.action !== "RETURN_FROM_BILLING"),
});

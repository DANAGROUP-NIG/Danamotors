"use client";

import { BookingPanel } from "@/features/service-transactions/components/BookingPanel";
import {
  canEditBooking,
  lagosInput,
  lagosIso,
} from "@/features/service-transactions/transaction.logic";
import { useEffect } from "react";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Button } from "@/components/ui/button";
import { Field, inputCls } from "@/components/forms/FormField";
import { DateTimeInput } from "@/components/forms/DateTimeInput";
import { useUpdateAppointment } from "../hooks/use-update-appointment";
import {
  updateAppointmentSchema,
  type UpdateAppointmentFormInput,
  type UpdateAppointmentFormValues,
} from "../schemas/appointment.schema";
import type { Appointment } from "../types/appointment.types";
import { NumberInput } from "@/components/forms/NumberInput";

interface AppointmentEditFormProps {
  appointment: Appointment;
  onSuccess?: () => void;
}

function LegacyAppointmentEditForm({
  appointment,
  onSuccess,
}: AppointmentEditFormProps) {
  const update = useUpdateAppointment(appointment.id);

  const {
    register,
    control,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<UpdateAppointmentFormInput, unknown, UpdateAppointmentFormValues>({
    resolver: zodResolver(updateAppointmentSchema),
    defaultValues: {
      scheduledAt: lagosInput(appointment.scheduledAt),
      notes: appointment.notes ?? "",
      durationMins: appointment.durationMins ?? undefined,
    },
  });

  useEffect(() => {
    reset({
      scheduledAt: lagosInput(appointment.scheduledAt),
      notes: appointment.notes ?? "",
      durationMins: appointment.durationMins ?? undefined,
    });
  }, [appointment, reset]);

  function onSubmit(values: UpdateAppointmentFormValues) {
    const payload = {
      ...values,
      scheduledAt: values.scheduledAt
        ? lagosIso(values.scheduledAt)
        : undefined,
    };
    update.mutate(payload, { onSuccess });
  }

  return (
    <form className="grid gap-4" onSubmit={handleSubmit(onSubmit)}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Scheduled date" error={errors.scheduledAt?.message}>
          <Controller
            control={control}
            name="scheduledAt"
            render={({ field }) => (
              <DateTimeInput value={field.value} onChange={field.onChange} />
            )}
          />
        </Field>
        <Field label="Duration (minutes)" error={errors.durationMins?.message}>
          <NumberInput
            className={inputCls}
            placeholder="e.g. 60"
            {...register("durationMins")}
          />
        </Field>
      </div>
      <Field label="Notes (optional)" error={errors.notes?.message}>
        <textarea
          className="min-h-16 w-full rounded-md border border-border bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring resize-none"
          {...register("notes")}
        />
      </Field>
      <Button type="submit" size="sm" disabled={update.isPending}>
        {update.isPending ? "Saving appointment" : "Save appointment"}
      </Button>
    </form>
  );
}
export function AppointmentEditForm(props: AppointmentEditFormProps) {
  return props.appointment.bookingNumber ||
    !canEditBooking(props.appointment) ? (
    <BookingPanel
      key={props.appointment.updatedAt}
      appointment={props.appointment}
    />
  ) : (
    <LegacyAppointmentEditForm {...props} />
  );
}

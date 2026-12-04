"use client";

import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { motion, AnimatePresence } from "framer-motion";
import { CheckCircle2, Calendar, Clock, MapPin, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";
import { Field, inputCls } from "@/components/forms/FormField";
import { NumberInput } from "@/components/forms/NumberInput";
import { useBranches } from "@/features/branches/hooks/use-branches";
import { useCreateEnquiry } from "@/features/enquiry/hooks/use-create-enquiry";
import {
  createEnquirySchema,
  type CreateEnquiryFormValues,
} from "@/features/enquiry/schemas/enquiry.schema";
import { BookingDatePicker } from "./BookingDatePicker";
import { BookingCustomerPicker } from "./BookingCustomerPicker";
import type {
  BookingContact,
  BookingVehicle,
} from "./use-booking-customer-search";

const yearOrUndefined = (value: string | number | undefined) =>
  value === "" || value === undefined ? undefined : Number(value);

function withTime(date: Date, time: string) {
  const [hours, minutes] = time.split(":").map(Number);
  const result = new Date(date);
  result.setHours(hours || 0, minutes || 0, 0, 0);
  return result;
}

/** Appointment date and time are required and must be in the future. */
function appointmentError(date: Date | undefined, time: string) {
  if (!date) return "Choose an appointment date";
  if (!time) return "Choose an appointment time";
  if (withTime(date, time) <= new Date()) return "Choose a time later than now";
  return undefined;
}

export default function BookingSection() {
  const [confirmedId, setConfirmedId] = useState<string | null>(null);
  const [selectedDate, setSelectedDate] = useState<Date | undefined>(undefined);
  const [selectedTime, setSelectedTime] = useState("");
  const [showDateError, setShowDateError] = useState(false);
  const [bookingContact, setBookingContact] = useState<BookingContact | null>(
    null,
  );
  const dateError = showDateError
    ? appointmentError(selectedDate, selectedTime)
    : undefined;

  const createEnquiry = useCreateEnquiry();
  const { data: branchesData, isLoading: branchesLoading } = useBranches();
  const branches = branchesData?.branches ?? [];

  const {
    register,
    handleSubmit,
    reset,
    resetField,
    setValue,
    control,
    formState: { errors },
  } = useForm<CreateEnquiryFormValues>({
    resolver: zodResolver(createEnquirySchema),
    defaultValues: {
      firstName: "",
      lastName: "",
      email: "",
      phoneNumber: "",
      vehicleMake: "",
      vehicleModel: "",
      vehicleRegNumber: "",
      vin: "",
      serviceDescription: "",
      branchId: "",
    },
  });
  const email = useWatch({ control, name: "email", defaultValue: "" }) ?? "";
  const registration = useWatch({
    control,
    name: "vehicleRegNumber",
    defaultValue: "",
  });
  const matchingContact =
    bookingContact?.email?.trim().toLowerCase() === email.trim().toLowerCase()
      ? bookingContact
      : null;
  const vehicles = matchingContact?.vehicles ?? [];

  function fillVehicle(vehicle: BookingVehicle) {
    const options = { shouldValidate: true, shouldDirty: true };
    setValue("vehicleRegNumber", vehicle.registrationNumber, options);
    setValue("vehicleMake", vehicle.make ?? "", options);
    setValue("vehicleModel", vehicle.model ?? "", options);
    setValue("vin", vehicle.vin, options);
    if (vehicle.year === null) resetField("vehicleYear");
    else setValue("vehicleYear", vehicle.year, options);
  }

  function onSubmit(values: CreateEnquiryFormValues) {
    if (!selectedDate || appointmentError(selectedDate, selectedTime)) return;
    const payload = {
      ...values,
      preferredDate: withTime(selectedDate, selectedTime).toISOString(),
      email: values.email || undefined,
      vehicleMake: values.vehicleMake || undefined,
      vehicleModel: values.vehicleModel || undefined,
      vehicleRegNumber: values.vehicleRegNumber || undefined,
      vin: values.vin || undefined,
    };

    createEnquiry.mutate(payload, {
      onSuccess: (data) => {
        setConfirmedId(data.enquiry.id);
        reset();
        setBookingContact(null);
        setSelectedDate(undefined);
        setSelectedTime("");
        setShowDateError(false);
      },
    });
  }

  return (
    <section
      id="book"
      className="relative overflow-hidden py-20 sm:py-28 lg:pb-28 lg:pt-0"
    >
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 -z-20"
        style={{
          background:
            "radial-gradient(ellipse 80% 50% at 50% 100%, rgba(59,130,246,0.12), transparent 60%)",
        }}
      />
      <div
        className="absolute inset-0 -z-10 bg-[linear-gradient(to_bottom,rgba(15,23,42,0.02),rgba(15,23,42,0.08))]"
        aria-hidden
      />

      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="mb-12 text-center">
          <div className="inline-flex items-center rounded-full border border-blue-500/20 bg-blue-500/5 px-3 py-1.5 text-sm font-semibold uppercase tracking-[0.22em] text-gray-600">
            Book a Service
          </div>
          <h2 className="mt-5 font-display text-3xl font-bold tracking-tight text-foreground sm:text-4xl lg:text-5xl">
            Schedule Your Vehicle Service
          </h2>
          <p className="mx-auto mt-4 max-w-2xl text-lg text-muted-foreground">
            Tell us about your vehicle and what you need. Our team will confirm
            your appointment and reach out within 24 hours.
          </p>
        </div>

        <div className="grid gap-8 lg:grid-cols-[0.92fr_1.08fr]">
          <div className="flex flex-col gap-6">
            <BookingDatePicker
              selectedDate={selectedDate}
              onSelectDate={setSelectedDate}
              selectedTime={selectedTime}
              onSelectTime={setSelectedTime}
              error={dateError}
            />
          </div>

          <Card className="overflow-hidden rounded-[30px] border border-blue-100/20 bg-linear-to-b from-card via-card to-background shadow-[0_35px_80px_-40px_rgba(37,99,235,0.5)]">
            <div className="border-b border-border/70 bg-linear-to-r from-blue-300/10 via-blue-200/10 to-transparent px-6 py-5">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <p className="text-sm font-semibold uppercase tracking-[0.18em] text-blue-900">
                    Service request
                  </p>
                  <CardTitle className="mt-2 font-display text-2xl text-foreground">
                    Send a Service Request
                  </CardTitle>
                </div>
                <div className="flex size-11 items-center justify-center rounded-2xl bg-linear-to-br from-slate-800 to-blue-900/80 text-white shadow-lg shadow-blue-600/30">
                  <Calendar className="size-5" />
                </div>
              </div>
              <CardDescription className="mt-2 text-sm text-muted-foreground">
                Fill in your details below — no account required.
              </CardDescription>
            </div>

            <CardContent className="p-5 sm:p-6">
              <AnimatePresence mode="wait">
                {confirmedId ? (
                  <motion.div
                    key="confirmed"
                    initial={{ opacity: 0, scale: 0.95 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.35 }}
                    className="flex flex-col items-center gap-4 py-10 text-center"
                  >
                    <div className="flex size-16 items-center justify-center rounded-full bg-emerald-500/10 ring-1 ring-emerald-500/20">
                      <CheckCircle2 className="size-8 text-emerald-500" />
                    </div>
                    <h3 className="font-display text-2xl font-semibold text-foreground">
                      Enquiry Received!
                    </h3>
                    <p className="max-w-xs text-sm text-muted-foreground">
                      Your service request has been submitted successfully. Our
                      customer care team will contact you within 24 hours to
                      confirm your appointment.
                    </p>
                    <p className="mt-1 rounded-full bg-muted px-3 py-1.5 font-mono text-sm text-muted-foreground ring-1 ring-border">
                      Reference: {confirmedId.slice(0, 8).toUpperCase()}
                    </p>
                    <Button
                      variant="outline"
                      size="sm"
                      className="mt-2 rounded-full px-5"
                      onClick={() => setConfirmedId(null)}
                    >
                      Submit Another Request
                    </Button>
                  </motion.div>
                ) : (
                  <motion.form
                    key="form"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.3 }}
                    className="grid gap-4"
                    onSubmit={(event) => {
                      setShowDateError(true);
                      return handleSubmit(onSubmit)(event);
                    }}
                    noValidate
                  >
                    <BookingCustomerPicker
                      email={email}
                      onClear={() => setBookingContact(null)}
                      onSelect={(contact) => {
                        setBookingContact(contact);
                        setValue("firstName", contact.firstName, {
                          shouldValidate: true,
                          shouldDirty: true,
                        });
                        setValue("lastName", contact.lastName, {
                          shouldValidate: true,
                          shouldDirty: true,
                        });
                        if (contact.email)
                          setValue("email", contact.email, {
                            shouldValidate: true,
                            shouldDirty: true,
                          });
                        if (contact.phoneNumber)
                          setValue("phoneNumber", contact.phoneNumber, {
                            shouldValidate: true,
                            shouldDirty: true,
                          });
                      }}
                    />
                    <div className="grid gap-4 sm:grid-cols-2">
                      <Field
                        label="First Name *"
                        error={errors.firstName?.message}
                      >
                        <input
                          id="enquiry-first-name"
                          className={`${inputCls} bg-background/80 focus-visible:ring-blue-500/30`}
                          placeholder="e.g. Amaka"
                          autoComplete="given-name"
                          {...register("firstName")}
                        />
                      </Field>
                      <Field
                        label="Last Name *"
                        error={errors.lastName?.message}
                      >
                        <input
                          id="enquiry-last-name"
                          className={`${inputCls} bg-background/80 focus-visible:ring-blue-500/30`}
                          placeholder="e.g. Okafor"
                          autoComplete="family-name"
                          {...register("lastName")}
                        />
                      </Field>
                    </div>

                    <div className="grid gap-4 sm:grid-cols-2">
                      <Field
                        label="Email Address (optional)"
                        error={errors.email?.message}
                      >
                        <input
                          id="enquiry-email"
                          type="email"
                          className={`${inputCls} bg-background/80 focus-visible:ring-blue-500/30`}
                          placeholder="you@example.com"
                          autoComplete="email"
                          {...register("email")}
                        />
                      </Field>
                      <Field
                        label="Phone Number *"
                        error={errors.phoneNumber?.message}
                      >
                        <input
                          id="enquiry-phone"
                          type="tel"
                          className={`${inputCls} bg-background/80 focus-visible:ring-blue-500/30`}
                          placeholder="+234 801 234 5678"
                          autoComplete="tel"
                          {...register("phoneNumber")}
                        />
                      </Field>
                    </div>

                    {vehicles.length > 0 && (
                      <Field label="Saved vehicle registration">
                        <select
                          className={inputCls}
                          value={
                            vehicles.some(
                              (vehicle) =>
                                vehicle.registrationNumber === registration,
                            )
                              ? registration
                              : ""
                          }
                          onChange={(event) => {
                            const vehicle = vehicles.find(
                              (record) =>
                                record.registrationNumber ===
                                event.target.value,
                            );
                            if (vehicle) fillVehicle(vehicle);
                          }}
                        >
                          <option value="" disabled>
                            Select a registration
                          </option>
                          {vehicles.map((vehicle) => (
                            <option
                              key={vehicle.registrationNumber}
                              value={vehicle.registrationNumber}
                            >
                              {vehicle.registrationNumber}
                            </option>
                          ))}
                        </select>
                      </Field>
                    )}
                    {matchingContact && vehicles.length === 0 && (
                      <p className="text-sm text-muted-foreground">
                        No saved vehicle registrations. Enter the vehicle
                        details below.
                      </p>
                    )}
                    <div className="grid gap-4 sm:grid-cols-2">
                      <Field
                        label="Vehicle Make"
                        error={errors.vehicleMake?.message}
                      >
                        <input
                          id="enquiry-make"
                          className={`${inputCls} bg-background/80 focus-visible:ring-blue-500/30`}
                          placeholder="e.g. Kia"
                          {...register("vehicleMake")}
                        />
                      </Field>
                      <Field
                        label="Vehicle Model"
                        error={errors.vehicleModel?.message}
                      >
                        <input
                          id="enquiry-model"
                          className={`${inputCls} bg-background/80 focus-visible:ring-blue-500/30`}
                          placeholder="e.g. Rio"
                          {...register("vehicleModel")}
                        />
                      </Field>
                      <Field
                        label="Model Year (year made, not bought)"
                        error={errors.vehicleYear?.message}
                      >
                        <NumberInput
                          id="enquiry-year"
                          className={`${inputCls} bg-background/80 focus-visible:ring-blue-500/30`}
                          placeholder="e.g. 2020"
                          min="1900"
                          max={String(new Date().getFullYear() + 1)}
                          {...register("vehicleYear", {
                            setValueAs: yearOrUndefined,
                          })}
                        />
                      </Field>
                      <Field
                        label="Reg. Number"
                        error={errors.vehicleRegNumber?.message}
                      >
                        <input
                          id="enquiry-reg"
                          className={`${inputCls} bg-background/80 focus-visible:ring-blue-500/30 uppercase placeholder:normal-case`}
                          placeholder="e.g. LND 123 AB"
                          autoCapitalize="characters"
                          {...register("vehicleRegNumber")}
                        />
                      </Field>
                    </div>
                    <Field
                      label="VIN (Vehicle Identification Number)"
                      error={errors.vin?.message}
                    >
                      <input
                        id="enquiry-vin"
                        className={`${inputCls} bg-background/80 focus-visible:ring-blue-500/30 uppercase placeholder:normal-case`}
                        placeholder="e.g. KNADN512AL6123456"
                        maxLength={17}
                        autoCapitalize="characters"
                        {...register("vin")}
                      />
                    </Field>
                    <Field
                      label="Preferred Branch *"
                      error={errors.branchId?.message}
                    >
                      <select
                        id="enquiry-branch"
                        className={`${inputCls} bg-background/80 focus-visible:ring-blue-500/30`}
                        disabled={branchesLoading}
                        {...register("branchId")}
                      >
                        <option value="">
                          {branchesLoading
                            ? "Loading branches…"
                            : "Select a branch"}
                        </option>
                        {branches.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.name}
                          </option>
                        ))}
                      </select>
                    </Field>

                    <Field
                      label="Describe the Service You Need *"
                      error={errors.serviceDescription?.message}
                    >
                      <textarea
                        id="enquiry-description"
                        className="min-h-28 w-full resize-none rounded-xl border border-border bg-background/80 px-3 py-2.5 text-sm text-foreground outline-none transition placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-blue-500/30"
                        placeholder="e.g. Engine makes a knocking sound when idling. Also need an oil change."
                        maxLength={500}
                        {...register("serviceDescription")}
                      />
                    </Field>

                    {dateError && (
                      <p role="alert" className="text-sm text-red-500">
                        {dateError}. Pick it on the calendar.
                      </p>
                    )}

                    <Button
                      id="enquiry-submit"
                      type="submit"
                      size="lg"
                      disabled={createEnquiry.isPending}
                      className="mt-1 w-full rounded-xl bg-linear-to-r from-slate-700/60 to-blue-800/20 text-base font-semibold text-white shadow-[0_16px_35px_-18px_rgba(37,99,235,0.8)] transition-all duration-200 hover:brightness-110"
                    >
                      {createEnquiry.isPending ? (
                        <>
                          <Loader2 className="mr-2 size-4 animate-spin" />
                          Sending Request…
                        </>
                      ) : (
                        "Send Service Request"
                      )}
                    </Button>

                    <p className="text-center text-sm text-muted-foreground">
                      No account required. We&apos;ll contact you to confirm the
                      details.
                    </p>
                  </motion.form>
                )}
              </AnimatePresence>
            </CardContent>
          </Card>
        </div>

        <div className="grid grid-cols-1 gap-3 mt-10 sm:grid-cols-3">
          {[
            {
              icon: Clock,
              label: "Quick Response",
              desc: "We confirm within 24 hours",
            },
            {
              icon: MapPin,
              label: "Multiple Locations",
              desc: "Branches across the city",
            },
            {
              icon: Calendar,
              label: "Flexible Scheduling",
              desc: "Morning & afternoon slots",
            },
          ].map(({ icon: Icon, label, desc }) => (
            <div
              key={label}
              className="flex items-start gap-3 rounded-2xl border border-border/60 bg-card/75 p-4 backdrop-blur-sm shadow-[0_15px_35px_-25px_rgba(15,23,42,0.7)]"
            >
              <div className="mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-xl bg-blue-300/10 ring-1 ring-blue-500/15">
                <Icon className="size-4 text-blue-950" />
              </div>
              <div>
                <p className="text-sm font-semibold text-foreground">{label}</p>
                <p className="text-sm text-muted-foreground">{desc}</p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

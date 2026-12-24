"use client";

import { useEffect } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Button } from "@/components/ui/button";
import { Field, inputCls } from "@/components/forms/FormField";
import { useUpdateBranch } from "../hooks/use-update-branch";
import { useBranch } from "../hooks/use-branch";
import { BranchPlacementFields } from "./BranchPlacementFields";
import {
  updateBranchSchema,
  type UpdateBranchFormValues,
} from "../schemas/branch.schema";
import type { Branch } from "../types/branch.types";

interface BranchEditFormProps {
  branch: Branch;
  onSuccess?: () => void;
}

export function BranchEditForm({ branch, onSuccess }: BranchEditFormProps) {
  const update = useUpdateBranch(branch.id);

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<UpdateBranchFormValues>({
    resolver: zodResolver(updateBranchSchema),
    defaultValues: {
      name: branch.name,
      address: branch.address ?? "",
      city: branch.city ?? "",
      state: branch.state ?? "",
      country: branch.country ?? "",
      phoneNumber: branch.phoneNumber ?? "",
      phone2: branch.phone2 ?? "",
      fax: branch.fax ?? "",
      email: branch.email ?? "",
      code: branch.code ?? "",
      shortName: branch.shortName ?? "",
      parentBranchId: branch.parentBranchId ?? "",
      roundMrnTotal: !!branch.roundMrnTotal,
      roundSrnTotal: branch.roundSrnTotal !== false,
      isCentralStore: !!branch.isCentralStore,
      showInSwitcher: branch.showInSwitcher !== false,
    },
  });
  const { data: detail } = useBranch(branch.id);
  const hasSubLocations = (detail?.branch.subLocations?.length ?? 0) > 0;

  useEffect(() => {
    reset({
      name: branch.name,
      address: branch.address ?? "",
      city: branch.city ?? "",
      state: branch.state ?? "",
      country: branch.country ?? "",
      phoneNumber: branch.phoneNumber ?? "",
      phone2: branch.phone2 ?? "",
      fax: branch.fax ?? "",
      email: branch.email ?? "",
      code: branch.code ?? "",
      shortName: branch.shortName ?? "",
      parentBranchId: branch.parentBranchId ?? "",
      roundMrnTotal: !!branch.roundMrnTotal,
      roundSrnTotal: branch.roundSrnTotal !== false,
      isCentralStore: !!branch.isCentralStore,
      showInSwitcher: branch.showInSwitcher !== false,
    });
  }, [branch, reset]);

  function onSubmit(values: UpdateBranchFormValues) {
    const { code, shortName, parentBranchId, roundMrnTotal, roundSrnTotal, isCentralStore, showInSwitcher, name, address, city, state, country, phoneNumber, phone2, fax, email } = values;
    const clear = (v?: string) => v?.trim() || null;
    const payload = {
      ...(name?.trim() && { name: name.trim() }),
      // Contact fields are always sent: an emptied field is cleared.
      address: clear(address),
      city: clear(city),
      state: clear(state),
      country: clear(country),
      phoneNumber: clear(phoneNumber),
      phone2: clear(phone2),
      fax: clear(fax),
      email: clear(email),
      roundMrnTotal: !!roundMrnTotal,
      roundSrnTotal: !!roundSrnTotal,
      isCentralStore: !!isCentralStore,
      showInSwitcher: !!showInSwitcher,
      // Empty clears these, so they are always sent.
      code: code?.trim() ? code.trim().toUpperCase() : null,
      shortName: shortName?.trim() || null,
      parentBranchId: parentBranchId || null,
    };
    update.mutate(payload, { onSuccess });
  }

  return (
    <form className="grid gap-4" onSubmit={handleSubmit(onSubmit)}>
      <Field label="Branch name" error={errors.name?.message}>
        <input className={inputCls} {...register("name")} />
      </Field>

      <Field label="Address" error={errors.address?.message}>
        <input className={inputCls} {...register("address")} />
      </Field>

      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="City" error={errors.city?.message}>
          <input className={inputCls} {...register("city")} />
        </Field>
        <Field label="State" error={errors.state?.message}>
          <input className={inputCls} {...register("state")} />
        </Field>
        <Field label="Country" error={errors.country?.message}>
          <input className={inputCls} {...register("country")} />
        </Field>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Phone" error={errors.phoneNumber?.message}>
          <input className={inputCls} {...register("phoneNumber")} />
        </Field>
        <Field label="Email" error={errors.email?.message}>
          <input type="email" className={inputCls} {...register("email")} />
        </Field>
        <Field label="Phone 2" error={errors.phone2?.message}>
          <input className={inputCls} {...register("phone2")} />
        </Field>
        <Field label="Fax" error={errors.fax?.message}>
          <input className={inputCls} {...register("fax")} />
        </Field>
      </div>

      <BranchPlacementFields register={register} errors={errors} selfId={branch.id} hasSubLocations={hasSubLocations} />
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" {...register("roundMrnTotal")} />
        Round vendor MRN totals to the naira (legacy: on at CPD and Abuja; a location follows its branch)
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" {...register("roundSrnTotal")} />
        Round SRN (transfer receipt) totals to the naira (legacy: on at every store; a location follows its branch)
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" {...register("isCentralStore")} />
        Central Parts Department: receives Mobis stock and is the default supplying branch (only one branch)
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" {...register("showInSwitcher")} />
        Show in the sidebar branch switcher (off for store locations such as Virtual Godown; their stock still shows)
      </label>

      <Button type="submit" disabled={update.isPending} size="sm">
        {update.isPending ? "Saving…" : "Save changes"}
      </Button>
    </form>
  );
}

"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import ModalFame from "@/components/modals/ModalFame";

/** Asks for the reason before a receipt (MRN or SRN) is cancelled; the reason is stamped on the receipt. */
export function CancelReceiptDialog({
  isOpen,
  onClose,
  documentLabel,
  description,
  placeholder,
  pending,
  onConfirm,
}: {
  isOpen: boolean;
  onClose: () => void;
  /** e.g. "MRN 2026000123" */
  documentLabel: string;
  description: string;
  placeholder?: string;
  pending: boolean;
  onConfirm: (reason: string, done: () => void) => void;
}) {
  const [reason, setReason] = useState("");
  const kind = documentLabel.split(" ")[0];
  const close = () => {
    setReason("");
    onClose();
  };

  return (
    <ModalFame isOpen={isOpen} onClose={close} title={`Cancel ${documentLabel}?`} description={description} preventAccidentalClose={pending}>
      <form
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          onConfirm(reason.trim(), close);
        }}
      >
        <label className="grid gap-1 text-sm">
          <span className="font-medium">Reason</span>
          <textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={3}
            maxLength={300}
            required
            minLength={3}
            placeholder={placeholder ?? "e.g. Wrong store selected"}
            className="rounded-md border px-3 py-2"
          />
        </label>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={close} disabled={pending}>
            Keep {kind}
          </Button>
          <Button type="submit" variant="destructive" disabled={pending || reason.trim().length < 3} className="gap-1.5">
            {pending && <Loader2 className="size-4 animate-spin" />} Cancel {kind}
          </Button>
        </div>
      </form>
    </ModalFame>
  );
}

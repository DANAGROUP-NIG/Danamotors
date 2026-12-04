"use client";
import { useId, useState } from "react";
import { Loader2 } from "lucide-react";
import ModalFame from "@/components/modals/ModalFame";
import { Button } from "@/components/ui/button";
import { inputCls } from "@/components/forms/FormField";

const NOTE_MAX = 500;

/**
 * A handoff that carries a note: "Return to store", "Ask the store for other parts" and the store's note to
 * the supervisor. Keeps what was typed until Cancel, Close or success; never closes on an outside click.
 */
export function NoteActionDialog({
  title,
  description,
  label,
  help,
  confirmLabel,
  pendingLabel,
  required,
  requiredMessage,
  pending,
  onConfirm,
  onClose,
}: {
  title: string;
  description: string;
  label: string;
  help: string;
  confirmLabel: string;
  pendingLabel: string;
  required: boolean;
  requiredMessage?: string;
  pending: boolean;
  onConfirm: (note: string) => void;
  onClose: () => void;
}) {
  const [note, setNote] = useState("");
  const [tried, setTried] = useState(false);
  const noteId = useId();
  const problem = tried && required && !note.trim() ? (requiredMessage ?? "Write a note before you continue") : null;
  return (
    <ModalFame isOpen onClose={() => !pending && onClose()} preventAccidentalClose title={title} description={description}>
      <form
        className="grid gap-4"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          setTried(true);
          if (pending || (required && !note.trim())) return;
          onConfirm(note.trim());
        }}
      >
        <div className="grid gap-1.5">
          <label htmlFor={noteId} className="text-sm font-semibold">
            {label}
            {required && <span className="text-red-500" aria-hidden="true"> *</span>}
          </label>
          <textarea
            id={noteId}
            className={`${inputCls} h-28 py-2`}
            maxLength={NOTE_MAX}
            value={note}
            disabled={pending}
            autoFocus
            aria-invalid={!!problem}
            aria-describedby={`${noteId}-help${problem ? ` ${noteId}-error` : ""}`}
            onChange={(event) => setNote(event.target.value)}
          />
          <span id={`${noteId}-help`} className="text-xs text-muted-foreground">
            {help}
          </span>
          {problem && (
            <span id={`${noteId}-error`} className="text-sm text-destructive">
              {problem}
            </span>
          )}
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" disabled={pending}>
            {pending && <Loader2 className="animate-spin" aria-hidden="true" />}
            {pending ? pendingLabel : confirmLabel}
          </Button>
        </div>
      </form>
    </ModalFame>
  );
}

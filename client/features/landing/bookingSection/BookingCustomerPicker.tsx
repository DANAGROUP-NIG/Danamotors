"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { inputCls } from "@/components/forms/FormField";
import {
  getBookingContact,
  useBookingCustomerSearch,
  type BookingContact,
  type BookingCustomerMatch,
} from "./use-booking-customer-search";

export function BookingCustomerPicker({
  email,
  onSelect,
  onClear,
}: {
  email: string;
  onSelect: (contact: BookingContact) => void;
  onClear: () => void;
}) {
  const normalizedEmail = email.trim().toLowerCase();
  const id = useId();
  const [input, setInput] = useState("");
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState(false);
  const [active, setActive] = useState(-1);
  const [status, setStatus] = useState("");
  const request = useRef<AbortController | null>(null);
  const { matches, checked, error, loading, hasEmail } =
    useBookingCustomerSearch(normalizedEmail, input, open && !selected);
  const match = active < 0 ? undefined : matches[active];
  const expanded = open && !selected && Boolean(input.trim());

  useEffect(() => () => request.current?.abort(), [normalizedEmail]);

  function update(value: string) {
    request.current?.abort();
    if (selected) onClear();
    setInput(value);
    setSelected(false);
    setActive(-1);
    setStatus("");
  }

  async function select(result: BookingCustomerMatch) {
    setInput(result.customerId);
    setSelected(true);
    setOpen(false);
    setActive(-1);
    setStatus("Loading customer details");
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    try {
      const contact = await getBookingContact(
        result,
        normalizedEmail,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      if (contact) {
        onSelect(contact);
        setStatus("Customer details filled");
      } else {
        setStatus("Customer details are unavailable. Enter them below.");
      }
    } catch {
      if (!controller.signal.aborted)
        setStatus(
          "Could not load customer details. Enter them below or clear the selection and try again.",
        );
    }
  }

  const dropdownStatus = !hasEmail
    ? "Enter the email address on your customer record below, then return to this field."
    : loading
      ? "Searching for your customer ID"
      : error
        ? "Could not search for your customer ID. Enter your details below or try again."
        : checked
          ? "No matching customer ID"
          : "Enter your full customer ID";

  return (
    <div
      className="relative space-y-1.5"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
    >
      <label htmlFor={id} className="text-sm font-medium">
        Customer ID (optional)
      </label>
      <div className="flex items-center gap-2">
        <input
          id={id}
          className={inputCls}
          placeholder="Customer Id"
          autoComplete="off"
          maxLength={50}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={expanded}
          aria-controls={expanded ? `${id}-results` : undefined}
          aria-activedescendant={expanded && match ? `${id}-match` : undefined}
          aria-describedby={`${id}-help`}
          value={input}
          onFocus={() => setOpen(true)}
          onChange={(event) => {
            update(event.target.value);
            setOpen(true);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape" && expanded) {
              event.preventDefault();
              setOpen(false);
            } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              setOpen(true);
              if (matches.length) setActive(0);
            } else if (event.key === "Enter" && expanded) {
              event.preventDefault();
              if (match) void select(match);
            }
          }}
        />
        {input && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              update("");
              setOpen(false);
            }}
          >
            Clear
          </Button>
        )}
      </div>
      <p id={`${id}-help`} className="text-sm text-muted-foreground">
        Use your customer ID and the email address on your customer record to
        fill in your contact details.
      </p>
      <p
        role="status"
        className={status ? "text-sm text-muted-foreground" : "sr-only"}
      >
        {status}
      </p>
      {expanded && (
        <div className="absolute z-30 w-full rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-lg">
          <ul
            id={`${id}-results`}
            role="listbox"
            aria-label="Customer ID matches"
          >
            {matches[0] && (
              <li
                id={`${id}-match`}
                role="option"
                aria-selected={active === 0}
                className={`cursor-pointer break-words rounded-md p-3 text-sm ${active === 0 ? "bg-accent" : "hover:bg-muted"}`}
                onMouseDown={(event) => event.preventDefault()}
                onMouseMove={() => setActive(0)}
                onClick={() => void select(matches[0])}
              >
                <span className="block font-medium">
                  {matches[0].firstName} {matches[0].lastName}
                </span>
                <span className="text-muted-foreground">
                  {matches[0].customerId}
                </span>
              </li>
            )}
          </ul>
          {!matches.length && (
            <p role="status" className="p-3 text-sm text-muted-foreground">
              {dropdownStatus}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

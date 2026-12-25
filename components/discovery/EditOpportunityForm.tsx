"use client";

import { useState, type FormEvent } from "react";
import {
  EDIT_FIELDS,
  applyEdits,
  formValue,
  type EditField,
  type FieldErrors,
} from "@/lib/discovery/editFields";
import { EVENT_TYPES, type VendorOpportunityRow } from "@/lib/types";
import { EVENT_TYPE_LABELS } from "@/lib/vendor/format";

const control =
  "w-full rounded-md border bg-neutral-900 px-3 py-2 text-sm text-neutral-100 focus-visible:outline-2 focus-visible:outline-emerald-400";
const button =
  "rounded-md px-3.5 py-2 text-sm font-semibold transition-colors disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400";

/** Corrects a pending opportunity's facts. Saving publishes nothing. */
export default function EditOpportunityForm({
  opportunity,
  disabled,
  saving,
  onSave,
  onCancel,
}: {
  opportunity: VendorOpportunityRow;
  disabled: boolean;
  saving: boolean;
  /** Rejects with a message when the server refuses the save. */
  onSave: (fields: Record<string, string>, version: string) => Promise<void>;
  onCancel: () => void;
}) {
  // The entry as it was when the form opened. The queue can reload behind an open form;
  // saving against the newer version would undo someone else's change.
  const [o] = useState(opportunity);
  const [values, setValues] = useState(
    () => Object.fromEntries(EDIT_FIELDS.map(({ field }) => [field, formValue(o, field)])) as Record<EditField, string>,
  );
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    // A half-typed date reads as "", which would look like clearing the field.
    const unfinished: FieldErrors = {};
    for (const { field, kind } of EDIT_FIELDS) {
      if (kind !== "date") continue;
      const box = e.currentTarget.elements.namedItem(field);
      if (box instanceof HTMLInputElement && box.validity.badInput) {
        unfinished[field] = "Finish this date, or clear all of it.";
      }
    }
    if (Object.keys(unfinished).length > 0) {
      setFieldErrors(unfinished);
      setError("Fix the marked fields, then save again.");
      return;
    }
    const check = applyEdits(o, values);
    setFieldErrors(check.ok ? {} : check.fieldErrors);
    setError(check.ok ? null : check.error);
    if (!check.ok) return;
    try {
      await onSave(values, o.updated_at);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="mt-4 border-t border-neutral-800 pt-4">
      <p className="text-sm text-neutral-400">
        Correct anything the source shows differently. Leave a field blank if the source doesn&apos;t say.
      </p>
      <div className="mt-4 grid gap-x-4 gap-y-3 sm:grid-cols-2">
        {EDIT_FIELDS.map(({ field, label, kind }, i) => {
          const id = `edit-${o.id}-${field}`;
          const problem = fieldErrors[field];
          const props = {
            id,
            name: field,
            value: values[field],
            onChange: (e: { target: { value: string } }) =>
              setValues((v) => ({ ...v, [field]: e.target.value })),
            "aria-invalid": problem ? true : undefined,
            "aria-describedby": problem ? `${id}-error` : undefined,
            className: `${control} ${problem ? "border-red-400" : "border-neutral-700"}`,
          };
          return (
            <div key={field} className={kind === "long" || kind === "url" ? "sm:col-span-2" : undefined}>
              <label htmlFor={id} className="mb-1 block text-sm text-neutral-400">
                {label}
              </label>
              {kind === "type" ? (
                <select {...props}>
                  {values[field] === "" && <option value="">Choose a type</option>}
                  {EVENT_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {EVENT_TYPE_LABELS[t]}
                    </option>
                  ))}
                </select>
              ) : kind === "long" ? (
                <textarea {...props} rows={2} />
              ) : (
                <input
                  {...props}
                  autoFocus={i === 0}
                  type={kind === "date" ? "date" : kind === "url" ? "url" : "text"}
                  inputMode={
                    kind === "money" || kind === "percent"
                      ? "decimal"
                      : kind === "count" || kind === "year"
                        ? "numeric"
                        : undefined
                  }
                />
              )}
              {problem && (
                <p id={`${id}-error`} className="mt-1 text-sm text-red-300">
                  {problem}
                </p>
              )}
            </div>
          );
        })}
      </div>
      {error && (
        <p role="alert" className="mt-4 text-sm text-red-300">
          {error}
        </p>
      )}
      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="submit"
          disabled={disabled}
          className={`${button} bg-emerald-400 text-neutral-950 hover:bg-emerald-300`}
        >
          {saving ? "Saving…" : "Save changes"}
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={onCancel}
          className={`${button} border border-neutral-700 text-neutral-100 hover:border-neutral-500`}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

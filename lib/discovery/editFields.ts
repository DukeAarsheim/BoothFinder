import type { EventType, EvidenceQuote, ExtractedEvent, VendorOpportunityRow } from "@/lib/types";

/**
 * A reviewer's corrections to a pending opportunity. Pure: the edit form uses it
 * to show mistakes as you type, and the server runs it again before saving.
 *
 * Unlike the AI's output (lib/extractor/clean.ts), a value a person typed wrong is
 * reported back to them, never quietly blanked.
 */

type FieldKind = "text" | "long" | "date" | "money" | "percent" | "count" | "year" | "url" | "type";

/** Every fact a reviewer can correct, in reading order. */
export const EDIT_FIELDS = [
  { field: "name", label: "Event", kind: "text" },
  { field: "event_type", label: "Type", kind: "type" },
  { field: "organizer_name", label: "Organizer", kind: "text" },
  { field: "venue", label: "Venue", kind: "text" },
  { field: "city", label: "City", kind: "text" },
  { field: "county", label: "County", kind: "text" },
  { field: "start_date", label: "Starts", kind: "date" },
  { field: "end_date", label: "Ends", kind: "date" },
  { field: "schedule_notes", label: "Schedule", kind: "long" },
  { field: "application_deadline", label: "Apply by", kind: "date" },
  { field: "how_to_apply", label: "How to apply", kind: "long" },
  { field: "apply_url", label: "Application link", kind: "url" },
  { field: "booth_fee_min", label: "Booth fee (low)", kind: "money" },
  { field: "booth_fee_max", label: "Booth fee (high)", kind: "money" },
  { field: "fee_pct_of_sales", label: "% of sales", kind: "percent" },
  { field: "application_fee", label: "Application fee", kind: "money" },
  { field: "electricity_fee", label: "Electricity fee", kind: "money" },
  { field: "fee_notes", label: "Fee notes", kind: "long" },
  { field: "fee_info_year", label: "Fees are for", kind: "year" },
  { field: "booth_size", label: "Booth size", kind: "text" },
  { field: "expected_attendance", label: "Attendance", kind: "count" },
  { field: "attendance_source", label: "Attendance source", kind: "text" },
  { field: "vendor_spots", label: "Vendor spots", kind: "count" },
  { field: "similar_vendor_limit", label: "Vendor limits", kind: "long" },
  { field: "notes", label: "Requirements", kind: "long" },
] as const satisfies readonly {
  field: keyof ExtractedEvent | "organizer_name";
  label: string;
  kind: FieldKind;
}[];

export type EditField = (typeof EDIT_FIELDS)[number]["field"];
export type FieldErrors = Partial<Record<EditField, string>>;

/** The parts of an opportunity an edit reads and writes. */
export type Editable = Pick<
  VendorOpportunityRow,
  "name" | "organizer_name" | "source_url" | "extracted" | "evidence" | "has_pricing"
>;

export type EditResult =
  | { ok: false; error: string; fieldErrors: FieldErrors }
  | { ok: true; next: Editable; changed: EditField[] };

const EVENT_TYPE_VALUES = [
  "fair",
  "race",
  "market",
  "festival",
  "street_fair",
  "other",
] as const satisfies readonly EventType[];

const MAX_TEXT = 200;
const MAX_LONG_TEXT = 600;
const MAX_URL = 500;

const collapse = (s: string) => s.trim().replace(/\s+/g, " ");

/** What the form shows for a field: the stored value as text, "" when blank. */
export function formValue(o: Pick<Editable, "name" | "organizer_name" | "extracted">, field: EditField): string {
  const value =
    field === "name" ? o.name : field === "organizer_name" ? o.organizer_name : o.extracted[field];
  return value == null ? "" : String(value);
}

function parse(kind: FieldKind, input: string): { value: string | number | null } | { error: string } {
  const text = collapse(input);
  if (text === "") return { value: null };
  switch (kind) {
    case "text":
    case "long": {
      const max = kind === "text" ? MAX_TEXT : MAX_LONG_TEXT;
      return text.length <= max ? { value: text } : { error: `Keep this under ${max} characters.` };
    }
    case "type":
      return (EVENT_TYPE_VALUES as readonly string[]).includes(text)
        ? { value: text }
        : { error: "Pick a type from the list." };
    case "date": {
      const d = new Date(`${text}T00:00:00Z`);
      const real =
        /^20\d\d-\d\d-\d\d$/.test(text) && !Number.isNaN(d.getTime()) && d.toISOString().startsWith(text);
      return real ? { value: text } : { error: "Enter a real date, like 2027-06-05." };
    }
    case "url":
      try {
        const url = new URL(text);
        if ((url.protocol === "http:" || url.protocol === "https:") && text.length <= MAX_URL) {
          return { value: url.toString() };
        }
      } catch {}
      return { error: "Enter a full web address starting with https://." };
    default: {
      const plain = text.replace(/[$%,\s]/g, "");
      const n = /^\d+(\.\d+)?$/.test(plain) ? Number(plain) : NaN;
      if (Number.isNaN(n)) return { error: "Enter a number, or leave it blank." };
      if (kind === "money") {
        return n <= 100_000 ? { value: Math.round(n * 100) / 100 } : { error: "Enter $100,000 or less." };
      }
      if (kind === "percent") return n <= 100 ? { value: n } : { error: "Enter a percent from 0 to 100." };
      if (!Number.isInteger(n)) return { error: "Enter a whole number." };
      if (kind === "year") {
        return n >= 2000 && n <= 2100 ? { value: n } : { error: "Enter a year, like 2027." };
      }
      return n <= 10_000_000 ? { value: n } : { error: "That number is too large." };
    }
  }
}

/**
 * Applies typed-in values to an opportunity. A field missing from `input`, or left
 * as it was, is untouched. Each change is recorded as `evidence["edited:<field>"]`,
 * holding the value discovery read, so a reviewer can always tell a correction from
 * a fact backed by the source. Changing a value back removes the mark.
 */
export function applyEdits(current: Editable, input: unknown): EditResult {
  const raw = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const fieldErrors: FieldErrors = {};
  const changed: EditField[] = [];
  const values: Record<string, unknown> = { ...current.extracted };
  const evidence: Record<string, EvidenceQuote> = { ...current.evidence };
  let name = current.name;
  let organizer = current.organizer_name;

  for (const { field, kind } of EDIT_FIELDS) {
    const typed = Object.hasOwn(raw, field) ? raw[field] : undefined;
    if (typeof typed !== "string") continue;
    const before = formValue(current, field);
    if (collapse(typed) === collapse(before)) continue;

    const parsed = parse(kind, typed);
    if ("error" in parsed) {
      fieldErrors[field] = parsed.error;
      continue;
    }
    let value = parsed.value;
    if (field === "county" && typeof value === "string") value = value.replace(/\s+county$/i, "");
    // Every event has a type; "other" is the choice when none fits.
    if (field === "event_type" && value == null) {
      fieldErrors.event_type = "Pick a type from the list.";
      continue;
    }
    // "$350.00" for a stored 350 isn't a change.
    if ((value == null ? "" : String(value)) === before) continue;

    if (field === "name") {
      if (value == null) {
        fieldErrors.name = "The event needs a name.";
        continue;
      }
      name = String(value);
      values.name = name;
    } else if (field === "organizer_name") {
      organizer = value == null ? null : String(value);
    } else {
      values[field] = value;
    }
    changed.push(field);

    const mark = `edited:${field}`;
    const original = evidence[mark]?.quote ?? before;
    if (original === (value == null ? "" : String(value))) delete evidence[mark];
    else evidence[mark] = { quote: original, url: current.source_url };
  }

  const extracted = { ...values, name } as ExtractedEvent;
  const { start_date: start, end_date: end, booth_fee_min: low, booth_fee_max: high } = extracted;
  if (start && end && end < start) fieldErrors.end_date ??= "The end date is before the start date.";
  if (low != null && high != null && low > high) {
    fieldErrors.booth_fee_max ??= "The high fee is less than the low fee.";
  }

  if (Object.keys(fieldErrors).length > 0) {
    return { ok: false, error: "Fix the marked fields, then save again.", fieldErrors };
  }
  if (changed.length === 0) return { ok: false, error: "Nothing was changed.", fieldErrors };
  return {
    ok: true,
    changed,
    next: {
      name,
      organizer_name: organizer,
      source_url: current.source_url,
      extracted,
      evidence,
      has_pricing: low != null || extracted.fee_pct_of_sales != null,
    },
  };
}

// Run with `npm test`. Made-up data, used only as a test fixture.
import assert from "node:assert/strict";
import { test } from "node:test";

import { EDIT_FIELDS, applyEdits, formValue } from "../lib/discovery/editFields.ts";

const base = () => ({
  name: "Example Fair",
  organizer_name: null,
  source_url: "https://example.org/vendors",
  extracted: {
    name: "Example Fair",
    event_type: "other",
    city: null,
    county: "Los Angeles",
    start_date: "2027-05-29",
    end_date: "2027-05-31",
    application_deadline: "2026-03-15",
    booth_fee_min: 65,
    booth_fee_max: 95,
    fee_notes: "Line one.\nLine two.",
  },
  evidence: { booth_fee_min: { quote: "Non-profit booth $65", url: "https://example.org/vendors" } },
  has_pricing: true,
});

test("saves corrections and records what discovery had read", () => {
  const o = base();
  const out = applyEdits(o, { city: " Hermosa  Beach ", booth_fee_min: "$85.00", event_type: "festival" });
  assert.equal(out.ok, true);
  assert.deepEqual(out.changed, ["event_type", "city", "booth_fee_min"]);
  assert.equal(out.next.extracted.city, "Hermosa Beach");
  assert.equal(out.next.extracted.booth_fee_min, 85);
  assert.equal(out.next.evidence["edited:booth_fee_min"].quote, "65");
  assert.equal(out.next.evidence["edited:city"].quote, "");
  // The source's own words stay, and the input isn't modified.
  assert.equal(out.next.evidence.booth_fee_min.quote, "Non-profit booth $65");
  assert.deepEqual(o, base());
});

test("submitting the whole form unchanged changes nothing", () => {
  const o = base();
  const form = Object.fromEntries(EDIT_FIELDS.map(({ field }) => [field, formValue(o, field)]));
  const out = applyEdits(o, { ...form, booth_fee_min: "65.00", fee_notes: "Line one. Line two." });
  assert.equal(out.ok, false);
  assert.equal(out.error, "Nothing was changed.");
});

test("a bad value is reported, never blanked", () => {
  const bad = {
    name: "  ",
    event_type: "party",
    start_date: "2027-02-30",
    application_deadline: "March 15",
    apply_url: "javascript:alert(1)",
    booth_fee_min: "about 50",
    fee_pct_of_sales: "120",
    fee_info_year: "27",
    vendor_spots: "4.5",
    expected_attendance: "-5",
    venue: "x".repeat(201),
  };
  const out = applyEdits(base(), bad);
  assert.equal(out.ok, false);
  assert.deepEqual(Object.keys(out.fieldErrors).sort(), Object.keys(bad).sort());
});

test("the type can't be blanked, because an event can't be saved without one", () => {
  assert.ok(applyEdits(base(), { event_type: "" }).fieldErrors.event_type);
});

test("dates and fees must be in order", () => {
  assert.ok(applyEdits(base(), { end_date: "2027-05-01" }).fieldErrors.end_date);
  assert.ok(applyEdits(base(), { booth_fee_min: "500" }).fieldErrors.booth_fee_max);
});

test("a field can be cleared, and pricing follows the fees", () => {
  const out = applyEdits(base(), { booth_fee_min: "", booth_fee_max: "", application_deadline: "" });
  assert.equal(out.next.extracted.booth_fee_min, null);
  assert.equal(out.next.extracted.application_deadline, null);
  assert.equal(out.next.has_pricing, false);
  assert.equal(applyEdits(out.next, { fee_pct_of_sales: "25%" }).next.has_pricing, true);
});

test("a second edit keeps the first original; undoing it removes the mark", () => {
  const once = applyEdits(base(), { booth_fee_min: "85" }).next;
  const twice = applyEdits(once, { booth_fee_min: "90" }).next;
  assert.equal(twice.evidence["edited:booth_fee_min"].quote, "65");
  const undone = applyEdits(twice, { booth_fee_min: "65" }).next;
  assert.equal("edited:booth_fee_min" in undone.evidence, false);
});

test("renaming changes both copies; unknown fields are ignored", () => {
  const out = applyEdits(base(), { name: "Fiesta", county: "Kern County", status: "approved", latitude: "1" });
  assert.equal(out.next.name, "Fiesta");
  assert.equal(out.next.extracted.name, "Fiesta");
  assert.equal(out.next.extracted.county, "Kern");
  assert.equal("latitude" in out.next.extracted, false);
  assert.equal("status" in out.next.extracted, false);
  assert.equal(applyEdits(base(), null).ok, false);
});

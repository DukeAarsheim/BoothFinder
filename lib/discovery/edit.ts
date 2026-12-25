import "server-only";

import { dayTypeFor } from "@/lib/extractor/verify";
import type { VendorOpportunityRow } from "@/lib/types";
import { applyEdits, type FieldErrors } from "./editFields";
import { geocodeEvent } from "./geocode";
import { insideCalifornia } from "./location";
import { getOpportunity, updatePendingOpportunity, type OpportunityEdit } from "./store";

export type EditOutcome =
  | { ok: true; opportunity: VendorOpportunityRow }
  | { ok: false; error: string; fieldErrors?: FieldErrors; status: 404 | 409 | 422 };

const STALE = "Someone else changed this entry since you opened it. Cancel, then edit the latest version.";

/**
 * Saves a reviewer's corrections to a pending opportunity. Nothing is published:
 * approving (./approve.ts) copies whatever is saved here into `events`.
 * `version` is the row's `updated_at` when the reviewer opened it, so two people
 * editing at once can't silently overwrite each other.
 */
export async function editOpportunity(id: string, input: unknown, version: string): Promise<EditOutcome> {
  const current = await getOpportunity(id);
  if (!current) return { ok: false, error: "Opportunity not found.", status: 404 };
  if (current.status !== "pending") {
    return { ok: false, error: `Already ${current.status}, so it can't be edited here.`, status: 409 };
  }
  if (current.updated_at !== version) return { ok: false, error: STALE, status: 409 };

  const edit = applyEdits(current, input);
  if (!edit.ok) return { ok: false, error: edit.error, fieldErrors: edit.fieldErrors, status: 422 };

  const { name, organizer_name, extracted, evidence, has_pricing } = edit.next;
  const changed = new Set(edit.changed);
  const patch: OpportunityEdit = { name, organizer_name, extracted, evidence, has_pricing };

  if (changed.has("start_date") || changed.has("end_date")) {
    extracted.day_type = dayTypeFor(extracted.start_date ?? null, extracted.end_date ?? null);
  }

  // The pin came from the old place, so a new place needs a new pin (or none).
  if (changed.has("venue") || changed.has("city") || changed.has("county")) {
    const { venue = null, city = null, county = null } = extracted;
    const geo = await geocodeEvent({ venue, city, county });
    if (geo && (geo.state !== "California" || !insideCalifornia(geo.latitude, geo.longitude))) {
      const error = `The map lookup placed that in ${geo.state ?? "an unknown state"}. Only California events can be listed.`;
      return { ok: false, error, fieldErrors: { city: "Check this place." }, status: 422 };
    }
    // A corrected city can sit in a different county than the one discovery read.
    // A county the reviewer typed, now or earlier, is left alone.
    const countyTyped = changed.has("county") || evidence["edited:county"] != null;
    if (changed.has("city") && !countyTyped && geo?.county && geo.county !== county) {
      extracted.county = geo.county;
      evidence.county = {
        quote: `Not stated on the page. Looked up from "${city}, California".`,
        url: "https://www.openstreetmap.org/copyright",
      };
    }
    patch.latitude = geo?.latitude ?? null;
    patch.longitude = geo?.longitude ?? null;
    // The column only knows venue and city (see ./pipeline.ts).
    patch.geo_precision = geo && geo.precision !== "county" ? geo.precision : null;
  }

  const saved = await updatePendingOpportunity(id, version, patch);
  return saved ? { ok: true, opportunity: saved } : { ok: false, error: STALE, status: 409 };
}

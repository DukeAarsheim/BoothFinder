import "server-only";

import {
  deleteEvent,
  findEventBySourceUrl,
  getOpportunity,
  insertEvent,
  reviewOpportunity,
  unpublishOpportunity,
} from "./store";

/**
 * Review actions. Approving is the ONLY path from the discovery queue into
 * `events`, the table the vendor map and the Fit score read.
 */

export type ReviewResult = { ok: true; eventId?: string } | { ok: false; error: string; status: 404 | 409 };

export async function approveOpportunity(id: string, note: string | null): Promise<ReviewResult> {
  const opportunity = await getOpportunity(id);
  if (!opportunity) return { ok: false, error: "Opportunity not found.", status: 404 };
  if (opportunity.status !== "pending") {
    return { ok: false, error: `Already ${opportunity.status}.`, status: 409 };
  }

  // The same page may already be an event (added by hand or by the extractor screen).
  const existing = await findEventBySourceUrl(opportunity.source_url);
  const eventId =
    existing ??
    (await insertEvent({
      ...opportunity.extracted,
      name: opportunity.name,
      source_url: opportunity.source_url,
      latitude: opportunity.latitude,
      longitude: opportunity.longitude,
      created_via: "extractor",
      is_sample: false,
    }));

  const won = await reviewOpportunity(
    id,
    { status: "approved", event_id: eventId, review_note: note },
    opportunity.updated_at,
  );
  if (!won) {
    // Someone else reviewed or edited it between our read and write; don't leave a wrong or duplicate event.
    if (!existing) await deleteEvent(eventId);
    return { ok: false, error: "Someone else just changed this one. Check it, then try again.", status: 409 };
  }
  return { ok: true, eventId };
}

export async function rejectOpportunity(id: string, note: string | null): Promise<ReviewResult> {
  const won = await reviewOpportunity(id, { status: "rejected", review_note: note });
  return won ? { ok: true } : { ok: false, error: "Not found, or already reviewed.", status: 409 };
}

/**
 * Undoes an approval: removes the event from the app and marks the opportunity
 * rejected, so search won't queue the same page again. For an approval that
 * turned out to be wrong (not in California, a misread fee).
 */
export async function removeApprovedOpportunity(id: string, note: string | null): Promise<ReviewResult> {
  const opportunity = await getOpportunity(id);
  if (!opportunity) return { ok: false, error: "Opportunity not found.", status: 404 };
  if (opportunity.status !== "approved") {
    return { ok: false, error: "Only an approved opportunity can be removed from the map.", status: 409 };
  }
  const won = await unpublishOpportunity(id, note ?? "Removed from the map after approval.");
  if (!won) return { ok: false, error: "Someone else just changed this one.", status: 409 };
  if (opportunity.event_id) await deleteEvent(opportunity.event_id);
  return { ok: true };
}

/**
 * Per-route last-updated stamps. Privacy and Terms carry September 2026 for the
 * SMS program disclosures (A2P 10DLC resubmission; Privacy was August 2026 for the
 * Discord integration before that); the other routes are unchanged since March 2026.
 *
 * dataDeletion moved to September 2026 when the page was corrected to lead with the
 * self-serve Settings → Account flow: it had been telling users (and App Review)
 * that deletion was email-only long after the button shipped. Privacy moved in the
 * same pass to name TikTok and Reddit, which load from inside the GTM container and
 * so were never visible in this repo — it was already stamped September 2026.
 *
 * ⚠ THIS IS ALSO THE VERSION A USER AGREED TO. lib/legal/recordLegalAcceptance stores the stamp
 * beside every acceptance, so bump it in the same change that edits a page's terms — an
 * acceptance recorded against a stale stamp claims agreement to text the user never saw.
 *
 * Lives here (pure, no CSS) rather than in LegalPageShell so server code — the sign-up route —
 * can read it without importing a component and its stylesheet.
 */
/**
 * 2026-10: the owner's rewritten document set — Terms of Service, Privacy Policy, the
 * Fantasy Sports & State Notice (served at /disclaimer), and two new documents, the
 * SMS Terms and the Copyright Policy. All five share one effective date and print it
 * as "Effective: …" rather than "Last updated: …", because the drafts state an
 * effective date and the Terms' arbitration opt-out window runs from it.
 */
const DOCUMENT_SET_2026_10_EFFECTIVE = "October 6, 2026"

export const LEGAL_LAST_UPDATED_BY_PAGE = {
  privacy: "October 11, 2026",
  // Nov 21 2026: Terms 3.2/definitions moved Washington from "not available" to a Restricted
  // State. Owner's call to re-date: `terms` is also the Effective Date Terms 18.9's arbitration
  // opt-out window runs from (lib/legal/termsUpdateNotice). The State Notice (/disclaimer) §3 got the
  // same Washington edit and was re-dated with it, also on the owner's call.
  terms: "November 21, 2026",
  disclaimer: "November 21, 2026",
  smsTerms: DOCUMENT_SET_2026_10_EFFECTIVE,
  copyright: DOCUMENT_SET_2026_10_EFFECTIVE,
  dataDeletion: "September 2026",
  aiTransparency: "March 2026",
  contact: "March 2026",
  mission: "March 2026",
  noGamblingPolicy: "November 2026",
  // Commissioner Partner Program Terms (/commissioner-partners/terms), first published 2026-11-24.
  // Jan 1 2027: cash starts with the first paid subscriber and the minimum payout is $10 (owner's decision
  // 2026-12-31). Both changes give commissioners more, so Section 9's 30-day notice does not apply.
  partnerTerms: "January 1, 2027",
} as const

export type LegalPageKey = keyof typeof LEGAL_LAST_UPDATED_BY_PAGE

/** The last-updated stamp for one legal route. */
export function legalLastUpdated(page: LegalPageKey): string {
  return LEGAL_LAST_UPDATED_BY_PAGE[page]
}

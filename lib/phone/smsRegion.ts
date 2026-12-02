/**
 * Which numbers we will TEXT a code to: the United States and Canada only (owner's decision,
 * 2026-11-23) — plus, from Settings only, listed countries for paying subscribers (see the
 * section at the bottom, 2026-12-02). PURE.
 *
 * ⚠ WHY: SMS PUMPING. Every code we text is billed to us, and international — especially some
 * Caribbean and premium routes — costs many times a US text. Fraud rings type expensive numbers
 * into public "text me a code" boxes and are paid a share by the carrier. The rate limits on
 * those routes are per process, so they slow this down rather than stop it. Refusing the number
 * before Twilio is called stops it.
 *
 * "+1" IS NOT "US OR CANADA". The North American Numbering Plan also covers about twenty other
 * countries — the Bahamas, Jamaica, the Dominican Republic and the rest of the Caribbean — and
 * those are exactly the pumping routes. Their area codes are listed below and refused. US
 * territories (Puerto Rico 787/939, USVI 340, Guam 671, Northern Marianas 670, American Samoa 684)
 * ARE the United States and stay allowed. 900 is premium-rate and refused.
 */

/** NANP area codes that belong to countries other than the US and Canada. */
const OTHER_NANP_COUNTRIES = new Set([
  "242", // Bahamas
  "246", // Barbados
  "264", // Anguilla
  "268", // Antigua and Barbuda
  "284", // British Virgin Islands
  "345", // Cayman Islands
  "441", // Bermuda
  "473", // Grenada
  "649", // Turks and Caicos
  "658", // Jamaica
  "664", // Montserrat
  "721", // Sint Maarten
  "758", // Saint Lucia
  "767", // Dominica
  "784", // Saint Vincent and the Grenadines
  "809", // Dominican Republic
  "829", // Dominican Republic
  "849", // Dominican Republic
  "868", // Trinidad and Tobago
  "869", // Saint Kitts and Nevis
  "876", // Jamaica
])

const PREMIUM_AREA_CODES = new Set(["900"])

export const SMS_REGION_ERROR = "PHONE_REGION_NOT_SUPPORTED"
export const SMS_REGION_MESSAGE = "We can only text US and Canadian phone numbers right now."

/**
 * True for a US or Canadian number in E.164 (`+1` and ten digits, a valid area code and exchange).
 * Takes the normalized form (lib/phone/e164 normalizePhoneE164); anything else is false.
 */
export function isSmsAllowedNumber(e164: string): boolean {
  const m = /^\+1([2-9]\d{2})([2-9]\d{2})\d{4}$/.exec(e164)
  if (!m) return false
  const area = m[1]
  if (OTHER_NANP_COUNTRIES.has(area) || PREMIUM_AREA_CODES.has(area)) return false
  // N11 codes (211, 311, … 911) are service codes, never area codes.
  if (area[1] === "1" && area[2] === "1") return false
  return true
}

/*
 * ── OTHER COUNTRIES, FOR PAYING SUBSCRIBERS ONLY (owner's decision, 2026-12-02) ──────────────
 *
 * The first AF Commissioner lives in Guatemala. The pumping risk above lives in PUBLIC boxes —
 * sign-up, phone sign-in, password reset — where anyone can type any number. So those stay US and
 * Canada only, unconditionally. Adding a phone from Settings is different: it needs a signed-in
 * account, and from another country it also needs an active paid plan. A fraud ring does not
 * subscribe to text itself a code.
 *
 * Which countries is configuration, not code: `SMS_INTERNATIONAL_COUNTRY_CODES` holds calling codes,
 * comma-separated ("502" Guatemala, "52,502" Mexico and Guatemala). Unset means none — exactly the
 * US-and-Canada behaviour above. A country listed here ALSO has to be switched on in Twilio, in BOTH
 * Verify → Geo permissions (the code) and Messaging → Geo permissions (the alerts); one without the
 * other verifies a phone that then never receives anything.
 *
 * ⚠ "1" IS NEVER ACCEPTED HERE. The +1 rules above are deliberately finer than a calling code — +1
 * also reaches the Caribbean pumping routes — so listing "1" would undo them in one keystroke.
 *
 * ⚠ CALLING CODES ARE PREFIX-FREE (ITU E.164), so `startsWith("+" + code)` cannot match a different
 * country — but only for real codes. A stray single digit like "5" would match every +5x country,
 * so the only one-digit code accepted is "7" (Russia/Kazakhstan); everything else must be 2–3 digits.
 */

export const SMS_INTERNATIONAL_ENV = "SMS_INTERNATIONAL_COUNTRY_CODES"
export const SMS_INTERNATIONAL_NEEDS_PLAN_ERROR = "PHONE_INTERNATIONAL_NEEDS_SUBSCRIPTION"
export const SMS_INTERNATIONAL_NEEDS_PLAN_MESSAGE =
  "Texts to numbers outside the US and Canada are available with an AllFantasy subscription."

/** The calling codes in `SMS_INTERNATIONAL_COUNTRY_CODES`, with anything that is not a safe code dropped. */
export function internationalSmsCountryCodes(raw: string | undefined | null): string[] {
  if (!raw) return []
  const codes = new Set<string>()
  for (const part of raw.split(/[\s,;]+/)) {
    const code = part.trim().replace(/^\+/, "")
    if (code === "7" || /^[2-9]\d{1,2}$/.test(code)) codes.add(code)
  }
  return [...codes]
}

/** The listed calling code this E.164 number belongs to, or null. Never a +1 number. */
export function internationalSmsCountry(e164: string, codes: readonly string[]): string | null {
  if (!/^\+\d{10,15}$/.test(e164) || e164.startsWith("+1")) return null
  return codes.find((code) => e164.startsWith(`+${code}`)) ?? null
}

export type SmsNumberDecision =
  | { allowed: true; scope: "us_ca" | "international"; country: string | null }
  | { allowed: false; error: string; message: string }

/**
 * May we text a code to this number when a SIGNED-IN user adds it from Settings? US and Canada always;
 * a listed country only for an active paid subscriber; everything else never. `isPaid` is asked
 * lazily, and only for a listed country, so the common case costs no subscription read. Public
 * routes must keep calling `isSmsAllowedNumber` — never this.
 */
export async function decideSmsNumberForSignedInUser(
  e164: string,
  opts: { env?: Record<string, string | undefined>; isPaid: () => Promise<boolean> },
): Promise<SmsNumberDecision> {
  if (isSmsAllowedNumber(e164)) return { allowed: true, scope: "us_ca", country: null }
  const env = opts.env ?? process.env
  const country = internationalSmsCountry(e164, internationalSmsCountryCodes(env[SMS_INTERNATIONAL_ENV]))
  if (!country) return { allowed: false, error: SMS_REGION_ERROR, message: SMS_REGION_MESSAGE }
  // Fail closed: a subscription read that throws is "not paid", never "paid".
  const paid = await opts.isPaid().catch(() => false)
  if (!paid) return { allowed: false, error: SMS_INTERNATIONAL_NEEDS_PLAN_ERROR, message: SMS_INTERNATIONAL_NEEDS_PLAN_MESSAGE }
  return { allowed: true, scope: "international", country }
}

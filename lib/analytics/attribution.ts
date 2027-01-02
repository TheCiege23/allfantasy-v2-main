/**
 * Governed social/campaign attribution.
 *
 * ONE module owns how a campaign touch is parsed, normalized, and represented.
 * Before this existed, UTM handling was ad-hoc `urlParams.get('utm_source')` inside
 * individual page components (app/af-legacy/page.tsx, app/components/EarlyAccessUpsell.tsx),
 * which meant attribution existed only on the pages someone remembered to wire, was
 * client-supplied (therefore forgeable), and was lost across OAuth redirects.
 *
 * Everything here is pure and dependency-free so the SAME logic runs in edge middleware,
 * in Node route handlers, and in unit tests. No Prisma, no next/headers, no node:crypto.
 *
 * THREAT MODEL — deliberately stated rather than overclaimed:
 * touches are captured server-side in middleware and stored in httpOnly cookies, so
 * page scripts and request bodies cannot set them. A determined user can still craft
 * their own cookie jar or simply visit a tracked link; attribution is business
 * analytics, not an authorization input, and nothing may gate access on it.
 */

/** Canonical platforms. `direct` = no campaign/referrer signal; `other` = a real but unmapped source. */
const ATTRIBUTION_PLATFORMS = [
  "tiktok",
  "instagram",
  "facebook",
  "x",
  "youtube",
  "discord",
  "reddit",
  "email",
  "direct",
  "other",
] as const

type AttributionPlatform = (typeof ATTRIBUTION_PLATFORMS)[number]

export type AttributionTouch = {
  platform: AttributionPlatform
  source: string | null
  medium: string | null
  campaign: string | null
  content: string | null
  term: string | null
  /** Opaque campaign id from `af_cid` — lets one campaign span several utm_content values. */
  campaignId: string | null
  /** Referral code (`ref`), when the link carries one. */
  referralCode: string | null
  /** Path the visitor landed on, query stripped. */
  landingPath: string
  /** Document referrer host only — never the full URL, which can carry PII in its query. */
  referrerHost: string | null
  /** ISO timestamp of this touch. */
  at: string
}

/** Query keys that constitute a campaign signal. A URL with none of these is not a touch. */
const CAMPAIGN_QUERY_KEYS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "utm_term",
  "af_cid",
  "ref",
] as const

/**
 * utm_source values (and referrer hosts) that map to each canonical platform.
 * Matching is exact on the normalized token, plus host-suffix matching for referrers,
 * so `m.tiktok.com` resolves but an unrelated `nottiktok.example` never does.
 */
const PLATFORM_ALIASES: Record<Exclude<AttributionPlatform, "direct" | "other">, string[]> = {
  tiktok: ["tiktok", "tik_tok", "tt"],
  instagram: ["instagram", "ig", "insta"],
  facebook: ["facebook", "fb", "meta"],
  x: ["x", "twitter", "tw"],
  youtube: ["youtube", "yt", "shorts"],
  discord: ["discord", "dc"],
  reddit: ["reddit"],
  email: ["email", "newsletter", "mail", "resend"],
}

const REFERRER_HOST_ALIASES: Record<Exclude<AttributionPlatform, "direct" | "other">, string[]> = {
  // A link tapped inside an Android app arrives as `android-app://<package>/`, so the package is the host.
  tiktok: ["tiktok.com", "com.zhiliaoapp.musically"],
  instagram: ["instagram.com", "l.instagram.com", "com.instagram.android"],
  facebook: ["facebook.com", "l.facebook.com", "fb.me", "fb.com", "com.facebook.katana"],
  x: ["x.com", "twitter.com", "t.co", "com.twitter.android"],
  youtube: ["youtube.com", "youtu.be", "m.youtube.com", "com.google.android.youtube"],
  discord: ["discord.com", "discord.gg", "discordapp.com", "com.discord"],
  reddit: ["reddit.com", "old.reddit.com", "out.reddit.com", "com.reddit.frontpage"],
  email: ["com.google.android.gm"],
}

/**
 * Hosts that send people BACK to us, and so never say where someone came from.
 *
 *   - Sign-in and payment pages. The browser names them as the referrer on the way back, so anyone with no
 *     earlier source was filed as having come from "accounts.google.com". `accounts.youtube.com` is a hop
 *     inside Google sign-in, and read as YouTube traffic.
 *   - Our own site under another name: the bare Railway address, and the Android app (`ai.allfantasy.app`).
 */
const RETURN_HOSTS = [
  "accounts.google.com",
  "accounts.youtube.com",
  "appleid.apple.com",
  "accounts.spotify.com",
  "login.yahoo.com",
  "checkout.stripe.com",
  "billing.stripe.com",
  "allfantasy.ai",
  "ai.allfantasy.app",
  "allfantasy-v2-main-production-5897.up.railway.app",
]

/** True for a host that is never a source. Also used to read rows stored before this rule existed. */
export function isReturnHost(host: string | null | undefined): boolean {
  const value = canonicalHost(host)
  return value !== null && (value === "localhost" || RETURN_HOSTS.some((h) => hostMatches(value, h)))
}

/**
 * A League Health report somebody sent to their league (`/league-health/<league id>`). The link carries no
 * tracking tag, because a commissioner pastes it into their group chat: the address itself says how the
 * visitor got here. Which league it was is not kept.
 */
export const SHARED_REPORT_SOURCE = "league_share"
const SHARED_REPORT_PATH = /^\/league-health\/\d{6,24}\/?$/
const SHARED_REPORT_LANDING = "/league-health/shared"

/** Cap every stored field so a hostile or accidental mega-query can't bloat the cookie or a DB row. */
const MAX_FIELD_LENGTH = 120

function clean(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null
  const trimmed = value.trim()
  if (!trimmed) return null
  return trimmed.slice(0, MAX_FIELD_LENGTH)
}

function normalizeToken(value: string | null): string | null {
  if (!value) return null
  return value.toLowerCase().replace(/[\s_-]+/g, "")
}

function hostMatches(host: string, suffix: string): boolean {
  return host === suffix || host.endsWith(`.${suffix}`)
}

/**
 * Resolve the canonical platform. An explicit utm_source always wins over the referrer,
 * because that is what the founder controls when building the link.
 *
 * Returns `other` — never `direct` — when there IS a signal we simply don't recognize.
 * Collapsing an unmapped real source into `direct` would silently understate campaign
 * traffic and overstate organic, so the two are kept distinguishable.
 */
export function normalizePlatform(
  utmSource: string | null | undefined,
  referrerHost?: string | null,
): AttributionPlatform {
  const token = normalizeToken(clean(utmSource))
  if (token) {
    for (const [platform, aliases] of Object.entries(PLATFORM_ALIASES)) {
      if (aliases.includes(token)) return platform as AttributionPlatform
    }
    return "other"
  }

  const host = clean(referrerHost)?.toLowerCase().replace(/^www\./, "")
  if (host) {
    for (const [platform, hosts] of Object.entries(REFERRER_HOST_ALIASES)) {
      if (hosts.some((h) => hostMatches(host, h))) return platform as AttributionPlatform
    }
    return "other"
  }

  return "direct"
}

/**
 * Every spelling of "this machine". `NextURL` rewrites `127.0.0.1` and `[::1]` to
 * `localhost` when it parses a request, so on a dev server bound to 127.0.0.1
 * `request.nextUrl.hostname` reads `localhost` while the browser's Referer still names
 * `127.0.0.1`. A plain string compare then calls our own page an external referrer.
 */
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]", "0.0.0.0"])

/** Lower-cased, `www.`-stripped, port-stripped host with every loopback alias folded to one value. */
function canonicalHost(value: string | null | undefined): string | null {
  const host = clean(value)
    ?.toLowerCase()
    .replace(/^www\./, "")
    // A `Host` header carries the port; a URL hostname does not.
    .replace(/:\d+$/, "")
  if (!host) return null
  return LOOPBACK_HOSTS.has(host) ? "localhost" : host
}

/**
 * Referrer host only. Returns null for same-origin, empty, or unparseable referrers.
 *
 * `selfHost` may list several names for this origin — the parsed URL's hostname plus the
 * request's `Host` / `X-Forwarded-Host` — because a proxied deploy and a loopback dev
 * server each know themselves by more than one.
 */
export function extractReferrerHost(
  referrer: string | null | undefined,
  selfHost?: string | null | Array<string | null | undefined>,
): string | null {
  const raw = clean(referrer)
  if (!raw) return null
  try {
    const host = new URL(raw).hostname.toLowerCase().replace(/^www\./, "")
    if (!host) return null
    const selves = (Array.isArray(selfHost) ? selfHost : [selfHost])
      .map(canonicalHost)
      .filter((value): value is string => Boolean(value))
    const candidate = canonicalHost(host)
    if (candidate && selves.includes(candidate)) return null
    if (isReturnHost(host)) return null
    return host.slice(0, MAX_FIELD_LENGTH)
  } catch {
    return null
  }
}

/** Did one of our own pages lead here? */
function isOwnPage(referrer: string | null | undefined, selves: Array<string | null | undefined>): boolean {
  const raw = clean(referrer)
  if (!raw) return false
  try {
    const host = canonicalHost(new URL(raw).hostname)
    return host !== null && selves.some((self) => canonicalHost(self) === host)
  } catch {
    return false
  }
}

/**
 * Build a touch from a request URL. Returns null when there is no campaign signal AND no
 * external referrer — an ordinary internal navigation must not overwrite a real touch.
 */
export function parseAttributionTouch(input: {
  url: URL
  referrer?: string | null
  now: Date
  /** Extra names this origin answers to (request `Host`, `X-Forwarded-Host`). */
  selfHosts?: Array<string | null | undefined>
}): AttributionTouch | null {
  const { url, referrer, now, selfHosts } = input
  const params = url.searchParams

  const hasCampaignSignal = CAMPAIGN_QUERY_KEYS.some((key) => clean(params.get(key)) !== null)
  const selves = [url.hostname, ...(selfHosts ?? [])]
  const referrerHost = extractReferrerHost(referrer, selves)
  const isSharedReport = SHARED_REPORT_PATH.test(url.pathname)
  // Walking there from one of our own pages is not arriving by a shared link.
  const arrivedByShare = isSharedReport && !isOwnPage(referrer, selves)

  if (!hasCampaignSignal && !referrerHost && !arrivedByShare) return null

  const source = clean(params.get("utm_source")) ?? (arrivedByShare ? SHARED_REPORT_SOURCE : null)

  return {
    platform: normalizePlatform(source, referrerHost),
    source,
    medium: clean(params.get("utm_medium")),
    campaign: clean(params.get("utm_campaign")),
    content: clean(params.get("utm_content")),
    term: clean(params.get("utm_term")),
    campaignId: clean(params.get("af_cid")),
    referralCode: clean(params.get("ref")),
    landingPath: isSharedReport ? SHARED_REPORT_LANDING : url.pathname.slice(0, MAX_FIELD_LENGTH) || "/",
    referrerHost,
    at: now.toISOString(),
  }
}

/**
 * Compact wire form. Short keys keep the cookie well under the 4KB limit even with
 * every field populated, which matters because first-touch and latest-touch are two
 * separate cookies carried on every request.
 */
type EncodedTouch = {
  p: string
  s?: string
  m?: string
  c?: string
  ct?: string
  t?: string
  ci?: string
  rc?: string
  lp?: string
  rh?: string
  at?: string
}

export function encodeTouch(touch: AttributionTouch): string {
  const encoded: EncodedTouch = { p: touch.platform }
  if (touch.source) encoded.s = touch.source
  if (touch.medium) encoded.m = touch.medium
  if (touch.campaign) encoded.c = touch.campaign
  if (touch.content) encoded.ct = touch.content
  if (touch.term) encoded.t = touch.term
  if (touch.campaignId) encoded.ci = touch.campaignId
  if (touch.referralCode) encoded.rc = touch.referralCode
  if (touch.landingPath) encoded.lp = touch.landingPath
  if (touch.referrerHost) encoded.rh = touch.referrerHost
  encoded.at = touch.at
  return encodeURIComponent(JSON.stringify(encoded))
}

/** Bounded — enough for the observed double-encoding plus one margin; never unbounded. */
const MAX_DECODE_PASSES = 3

/**
 * Parse a stored touch, tolerating however many percent-encoding layers the transport
 * applied.
 *
 * This is not defensive padding — it is load-bearing. `encodeTouch` percent-encodes, and
 * `NextResponse.cookies.set()` encodes AGAIN, so the wire value is double-encoded. Readers
 * then see different layer counts depending on how they access the cookie:
 *   - `request.cookies.get()` / `next/headers` cookies() decode once → one layer left
 *   - parsing the raw `Cookie` header decodes nothing        → two layers left
 * A fixed single decode works for the first and silently fails for the second, which made
 * /api/analytics/track record every event with no campaign fields — indistinguishable from
 * genuine direct traffic. Decoding until it parses makes every reader agree.
 */
export function decodeTouch(raw: string | null | undefined): AttributionTouch | null {
  if (!raw) return null
  try {
    let candidate = raw
    let parsed: EncodedTouch | null = null

    for (let pass = 0; pass < MAX_DECODE_PASSES; pass += 1) {
      try {
        parsed = JSON.parse(candidate) as EncodedTouch
        break
      } catch {
        const next = decodeURIComponent(candidate)
        // No progress means further passes cannot help; stop rather than spin.
        if (next === candidate) return null
        candidate = next
      }
    }

    if (!parsed || typeof parsed !== "object") return null

    const platform = ATTRIBUTION_PLATFORMS.includes(parsed.p as AttributionPlatform)
      ? (parsed.p as AttributionPlatform)
      : "other"

    return {
      platform,
      source: clean(parsed.s),
      medium: clean(parsed.m),
      campaign: clean(parsed.c),
      content: clean(parsed.ct),
      term: clean(parsed.t),
      campaignId: clean(parsed.ci),
      referralCode: clean(parsed.rc),
      landingPath: clean(parsed.lp) ?? "/",
      referrerHost: clean(parsed.rh),
      at: clean(parsed.at) ?? new Date(0).toISOString(),
    }
  } catch {
    return null
  }
}

/** Does a stored touch say where someone came from, or only that a sign-in page sent them back? */
export function namesASource(touch: {
  source?: unknown
  campaign?: unknown
  referralCode?: unknown
  referrerHost?: unknown
}): boolean {
  if (touch.source || touch.campaign || touch.referralCode) return true
  return typeof touch.referrerHost === "string" && touch.referrerHost !== "" && !isReturnHost(touch.referrerHost)
}

/** The link itself named a campaign, rather than the browser naming a referrer. */
export function hasCampaign(touch: AttributionTouch): boolean {
  return Boolean(touch.source || touch.campaign || touch.campaignId)
}

/**
 * The touch's own tags as a query string, for a link that leaves this browser for another one (an ad opens
 * inside YouTube's app, and the person moves to Safari to sign up). Cookies do not travel; the address does.
 * Empty when the link that brought them carried no tags: a referrer is never turned into a campaign.
 */
export function campaignQuery(touch: AttributionTouch | null): string {
  if (!touch) return ""
  const out = new URLSearchParams()
  const tags: Array<[string, string | null]> = [
    ["utm_source", touch.source],
    ["utm_medium", touch.medium],
    ["utm_campaign", touch.campaign],
    ["utm_content", touch.content],
    ["utm_term", touch.term],
    ["af_cid", touch.campaignId],
    ["ref", touch.referralCode],
  ]
  for (const [key, value] of tags) if (value) out.set(key, value)
  return out.toString()
}

/**
 * Should a newly parsed touch replace the stored latest-touch?
 *
 * A bare external referrer (platform resolved purely from the referrer, no UTM at all)
 * does NOT displace a real tracked campaign — otherwise a visitor who arrives via a
 * tracked TikTok link, then returns from a Google search, loses the campaign that
 * actually earned them. An explicit campaign signal always wins.
 */
export function shouldReplaceLatestTouch(
  existing: AttributionTouch | null,
  incoming: AttributionTouch,
): boolean {
  if (!existing) return true
  if (hasCampaign(incoming)) return true
  return !hasCampaign(existing)
}

/** Flat, DB/analytics-friendly projection. `prefix` distinguishes first vs latest touch. */
export function touchToMeta(touch: AttributionTouch, prefix: "first" | "latest"): Record<string, string> {
  const meta: Record<string, string> = {
    [`${prefix}_platform`]: touch.platform,
    [`${prefix}_at`]: touch.at,
  }
  if (touch.source) meta[`${prefix}_source`] = touch.source
  if (touch.medium) meta[`${prefix}_medium`] = touch.medium
  if (touch.campaign) meta[`${prefix}_campaign`] = touch.campaign
  if (touch.content) meta[`${prefix}_content`] = touch.content
  if (touch.term) meta[`${prefix}_term`] = touch.term
  if (touch.campaignId) meta[`${prefix}_campaign_id`] = touch.campaignId
  if (touch.referralCode) meta[`${prefix}_referral_code`] = touch.referralCode
  if (touch.landingPath) meta[`${prefix}_landing_path`] = touch.landingPath
  if (touch.referrerHost) meta[`${prefix}_referrer_host`] = touch.referrerHost
  return meta
}

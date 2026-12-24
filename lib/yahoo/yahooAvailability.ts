/**
 * Is Yahoo import open to customers right now? One answer, read from the import config.
 *
 * 🛑 THE YAHOO ENTRY POINTS USED TO IGNORE `available: false`. The import preview/commit routes
 * refuse a coming-soon provider, but the three routes that START a Yahoo connection
 * (`/api/auth/yahoo`, `/api/league/yahoo-auth`) and LIST Yahoo leagues (`/api/yahoo/leagues`) never
 * asked. So the legacy importer's "Connect Yahoo Account" button sent a manager through Yahoo's
 * consent screen and into a 403 Yahoo returns to every unapproved app — an error nothing on their side
 * could fix, on a platform every marketing page calls "coming soon".
 *
 * These routes now refuse BEFORE the round trip, with the same sentence the rest of the product uses.
 * Flipping `yahoo.available` in `lib/league-import/provider-ui-config.ts` reopens all of them at once.
 */

import { NextResponse } from 'next/server'
import {
  getImportPlatformStatus,
  importComingSoonMessage,
  isImportProviderAvailable,
} from '@/lib/league-import/provider-ui-config'
import type { ImportProvider } from '@/lib/league-import/types'

/** The `yahoo_error` value a redirecting entry point uses; ImportV4 renders it as a friendly notice. */
export const YAHOO_COMING_SOON_ERROR = 'coming_soon'

export function isYahooImportLive(): boolean {
  return getImportPlatformStatus('yahoo') === 'live'
}

export function yahooComingSoonMessage(): string {
  return importComingSoonMessage('yahoo')
}

/**
 * Owner preview: app user ids allowed through the whole Yahoo import (connect, league list, preview,
 * commit) while Yahoo is still coming soon for everyone else. Comma-separated, whitespace ignored.
 *
 * WHY. Yahoo's approval is a precondition nobody here controls, and the switch above is all or
 * nothing — so there was no way to connect a real account, import a real league, and only THEN open
 * Yahoo to every manager.
 *
 * ⚠ UNSET MEANS EXACTLY THE OLD BEHAVIOUR. With no list configured, the entry points refuse before
 * reading a session, as they always have — the "coming soon" path costs nothing and asks nobody to
 * sign in. The session is read only when there is a list to check it against.
 *
 * The import screen cannot read a server env var, so `app/import/page.tsx` asks `isYahooOpenForUser`
 * and passes the answer down. That only decides what is drawn: the discover, preview and commit
 * routes each check `isImportProviderOpenForUser` themselves.
 */
export const YAHOO_PREVIEW_USER_IDS_ENV = 'YAHOO_PREVIEW_USER_IDS'

export function yahooPreviewUserIds(): ReadonlySet<string> {
  const raw = process.env[YAHOO_PREVIEW_USER_IDS_ENV] ?? ''
  return new Set(
    raw
      .split(',')
      .map((id) => id.trim())
      .filter((id) => id.length > 0),
  )
}

/**
 * Is this account on the preview list? While Yahoo is open to everyone, this decides one thing: whether
 * the sports still in preview (`previewSports` in provider-ui-config.ts) are open to them.
 */
export function isYahooPreviewUser(userId: string | null | undefined): boolean {
  return Boolean(userId) && yahooPreviewUserIds().has(userId!)
}

/** True when an allowlist is configured at all — i.e. it is worth reading the session. */
export function isYahooPreviewConfigured(): boolean {
  return yahooPreviewUserIds().size > 0
}

/**
 * May this user connect Yahoo and import from it right now?
 * Live → everyone (the callers keep their own sign-in checks). Coming soon → allowlisted users only.
 */
export function isYahooOpenForUser(userId: string | null | undefined): boolean {
  if (isYahooImportLive()) return true
  if (!userId) return false
  const open = yahooPreviewUserIds().has(userId)
  if (open) {
    // Id prefix only: enough to tell whose preview it was, without writing a full user id to logs.
    console.info('[Yahoo] owner-preview bypass user=%s', userId.slice(0, 8))
  }
  return open
}

/** May this user import from this provider's API right now? Live for everyone, or Yahoo in owner preview. */
export function isImportProviderOpenForUser(provider: ImportProvider, userId: string | null | undefined): boolean {
  return isImportProviderAvailable(provider) || (provider === 'yahoo' && isYahooOpenForUser(userId))
}

/**
 * Pasted-league (snapshot) import — `lib/league-import/yahoo/snapshot/`. Needs no Yahoo API access at
 * all, so it is NOT tied to Yahoo's approval or to `yahoo.available`.
 *
 * OPEN TO EVERY SIGNED-IN USER since 2026-12-23 (owner decision, the day the API import reopened). It
 * rolled out allowlist first (2026-11-14) because each pasted page costs an AI call. What bounds that
 * cost now is the snapshot route's per-user hourly and daily page limits and the site-wide daily
 * ceiling below, all under the global AI spend switch (lib/ai/aiSpendGuard.ts).
 *
 * `YAHOO_SNAPSHOT_IMPORT_OPEN=0` closes it back to the preview list without a code change. Any other
 * value, or none, leaves it open.
 */
export const YAHOO_SNAPSHOT_IMPORT_OPEN_ENV = 'YAHOO_SNAPSHOT_IMPORT_OPEN'

export function isYahooSnapshotImportOpenFor(userId: string | null | undefined): boolean {
  if (!userId) return false
  if (process.env[YAHOO_SNAPSHOT_IMPORT_OPEN_ENV]?.trim() === '0') return yahooPreviewUserIds().has(userId)
  return true
}

/**
 * The SITE-WIDE ceiling on pasted pages per UTC day, across every account (owner decision 2026-12-23).
 *
 * The per-account limits bound one account; they do not bound the bill, which grows with the number
 * of accounts pasting. This does: once this many pages have been read in a day, no more are, for
 * anyone, until midnight UTC, and the owner is emailed once (yahooSnapshotSiteLimitAlert.ts).
 *
 * WHY 500. A page is not a cheap call: it goes to Chimmy's main model (lib/ai/chimmyClaudeConfig.ts),
 * with up to 200,000 characters in, up to 20,000 tokens out, and a second read on the fallback chain
 * if the first fails. A full 14-team league is 17 pages, so 500 is about 29 full leagues a day, set
 * when the site had seen one pasted league in total. It is a ceiling on a bad day, not a forecast.
 *
 * `YAHOO_SNAPSHOT_SITE_DAILY_PAGES` replaces the default with a whole number (commas, underscores and
 * spaces between digits are ignored, so "2,000" is 2000). `0` pauses pasting: no page is read.
 * Anything that is not a whole number leaves the default in place: a typo must not remove the ceiling.
 */
export const YAHOO_SNAPSHOT_SITE_DAILY_PAGES_ENV = 'YAHOO_SNAPSHOT_SITE_DAILY_PAGES'
export const YAHOO_SNAPSHOT_SITE_DAILY_PAGES_DEFAULT = 500
/** The counter's column is a 32-bit integer; a larger limit would make every write to it fail. */
export const YAHOO_SNAPSHOT_SITE_DAILY_PAGES_MAX = 1_000_000

export function yahooSnapshotSiteDailyPages(): number {
  const raw = process.env[YAHOO_SNAPSHOT_SITE_DAILY_PAGES_ENV]?.replace(/[,_\s]/g, '') ?? ''
  if (!/^\d+$/.test(raw)) return YAHOO_SNAPSHOT_SITE_DAILY_PAGES_DEFAULT
  const pages = Number(raw)
  if (!Number.isSafeInteger(pages)) return YAHOO_SNAPSHOT_SITE_DAILY_PAGES_DEFAULT
  return Math.min(pages, YAHOO_SNAPSHOT_SITE_DAILY_PAGES_MAX)
}

/**
 * The JSON answer for a Yahoo data route while Yahoo is coming soon.
 *
 * 409, not 5xx: nothing is broken, and a 5xx would page someone and count against the error rate.
 * Not 200 either: a caller expecting `leagues` or `teams` would render an empty list and the manager
 * would read "you have no Yahoo leagues", which is the silent failure this replaces. `connected:false`
 * keeps the legacy page's on-mount check (`if (data?.connected)`) on its not-connected branch.
 */
export function yahooComingSoonJson(): NextResponse {
  return NextResponse.json(
    {
      error: yahooComingSoonMessage(),
      code: YAHOO_COMING_SOON_ERROR,
      availability: 'coming_soon',
      connected: false,
    },
    { status: 409 },
  )
}

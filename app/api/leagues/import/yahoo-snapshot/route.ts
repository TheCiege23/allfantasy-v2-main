/**
 * Pasted Yahoo league — build a snapshot one page at a time.
 *
 *   GET    ?league=<url|id>   { enabled, checklist?, existing? } — is this open to me, what is still missing,
 *                                                        and the league when this account already has it
 *   POST   multipart: league, and text OR image        — read one page, fold it in, return the checklist
 *   DELETE ?league=<url|id>                            — throw the snapshot away and start over
 *
 * Importing is NOT done here. Once the checklist is ready, the client sends
 * `{ provider: 'yahoo', sourceId: 'yahoo-snapshot:<id>' }` to the ordinary preview and commit routes,
 * which read the snapshot back through the pipeline — see lib/league-import/yahoo/snapshot/.
 *
 * ⚠ NO YAHOO CALL HAPPENS ANYWHERE ON THIS PATH. The commissioner opens their own pages; we only read
 * what they hand us. It began as the way in while Yahoo's API access was unapproved, and stays as the
 * way in for a commissioner who cannot or would rather not connect a Yahoo account.
 */
import { createHash } from 'node:crypto'
import { NextResponse, type NextRequest } from 'next/server'
import { withApiUsage } from '@/lib/telemetry/usage'
import { requireAgeConfirmedUser } from '@/lib/auth-guard'
import { consumeRateLimit } from '@/lib/rate-limit'
import { consumeDailyLimit } from '@/lib/rate-limit-daily'
import {
  isImportProviderOpenForUser,
  isYahooSnapshotImportOpenFor,
  yahooSnapshotSiteDailyPages,
} from '@/lib/yahoo/yahooAvailability'
import {
  extractYahooSnapshotPage,
  YAHOO_SNAPSHOT_IMAGE_TYPES,
  YAHOO_SNAPSHOT_MAX_IMAGE_BYTES,
  YAHOO_SNAPSHOT_MAX_TEXT_CHARS,
} from '@/lib/league-import/yahoo/snapshot/extractYahooSnapshotPage'
import { alertOwnerYahooSnapshotSiteLimitReached } from '@/lib/league-import/yahoo/snapshot/yahooSnapshotSiteLimitAlert'
import {
  mergeYahooSnapshotPage,
  parseYahooLeagueId,
  yahooLeagueIdsPrintedOn,
  yahooSnapshotChecklist,
  yahooSnapshotSourceId,
} from '@/lib/league-import/yahoo/snapshot/yahooSnapshotModel'
import {
  deleteYahooSnapshot,
  loadOrStartYahooSnapshot,
  saveYahooSnapshot,
  yahooSnapshotExisting,
} from '@/lib/league-import/yahoo/snapshot/yahooSnapshotStore'
import type { YahooLeagueSnapshot } from '@/lib/league-import/yahoo/snapshot/yahooSnapshotTypes'

/**
 * Pages one account may have read per UTC day. Each page is an AI call, and this is open to every
 * signed-in user, so the hourly limit alone (40, in memory, reset by every deploy) is not a ceiling.
 * A full 14-team league is 17 pages (settings, standings, draft, one roster per team); this leaves
 * room for several leagues and re-pastes. Counted in Postgres, so it survives a restart.
 *
 * It bounds one account, not the bill: see the site-wide ceiling in the POST handler for that.
 */
const DAILY_PAGES = 120

const BAD_LEAGUE = 'Paste your Yahoo league link (it looks like football.fantasysports.yahoo.com/f1/123456) or the league ID.'

/** How long until the day's count starts again, rounded UP so nobody is sent back too early. */
function reopensIn(seconds: number): string {
  if (seconds < 3600) {
    const minutes = Math.max(1, Math.ceil(seconds / 60))
    return minutes === 1 ? 'about a minute' : `about ${minutes} minutes`
  }
  const hours = Math.ceil(seconds / 3600)
  return hours === 1 ? 'about an hour' : `about ${hours} hours`
}

/** Where a league stands: which pages are in, and the league itself when this account already has it. */
async function progress(userId: string, snapshot: YahooLeagueSnapshot) {
  return {
    enabled: true,
    sourceId: yahooSnapshotSourceId(snapshot.leagueId),
    checklist: yahooSnapshotChecklist(snapshot),
    // Only spares them questions they have answered before; the import checks all of it again.
    existing: await yahooSnapshotExisting(userId, snapshot).catch(() => null),
  }
}

function closed(): NextResponse {
  return NextResponse.json({ enabled: false, error: 'Pasting a Yahoo league is not available on your account yet.' }, { status: 403 })
}

export const GET = withApiUsage({ endpoint: '/api/leagues/import/yahoo-snapshot', tool: 'YahooSnapshot' })(
  async (req: NextRequest) => {
    const auth = await requireAgeConfirmedUser()
    if (!auth.ok) return auth.response
    // 200 with enabled:false, not 403: the panel asks this on every load to decide whether to render.
    if (!isYahooSnapshotImportOpenFor(auth.userId)) return NextResponse.json({ enabled: false })

    const raw = req.nextUrl.searchParams.get('league')
    if (!raw) return NextResponse.json({ enabled: true })
    const leagueId = parseYahooLeagueId(raw)
    if (!leagueId) return NextResponse.json({ enabled: true, error: BAD_LEAGUE }, { status: 400 })

    return NextResponse.json(await progress(auth.userId, await loadOrStartYahooSnapshot(auth.userId, leagueId)))
  },
)

export const POST = withApiUsage({ endpoint: '/api/leagues/import/yahoo-snapshot', tool: 'YahooSnapshot' })(
  async (req: NextRequest) => {
    const auth = await requireAgeConfirmedUser()
    if (!auth.ok) return auth.response
    if (!isYahooSnapshotImportOpenFor(auth.userId)) return closed()

    let form: FormData
    try {
      form = await req.formData()
    } catch {
      return NextResponse.json({ error: 'Send the page as a form upload.' }, { status: 400 })
    }

    const leagueId = parseYahooLeagueId(String(form.get('league') ?? ''))
    if (!leagueId) return NextResponse.json({ error: BAD_LEAGUE }, { status: 400 })

    const textValue = form.get('text')
    const imageValue = form.get('image')
    const text = typeof textValue === 'string' ? textValue.trim() : ''
    // Duck-typed, not `instanceof File`: a multipart File can come from a different realm's
    // constructor (undici vs the global), and `instanceof` then silently reads it as "no image".
    const image =
      imageValue && typeof imageValue === 'object' && typeof (imageValue as File).arrayBuffer === 'function' && (imageValue as File).size > 0
        ? (imageValue as File)
        : null

    if (!text && !image) {
      return NextResponse.json({ error: 'Paste the page text, or add a screenshot.' }, { status: 400 })
    }
    if (text && text.length > YAHOO_SNAPSHOT_MAX_TEXT_CHARS) {
      return NextResponse.json({ error: 'That paste is too long to be one league page. Copy a single page at a time.' }, { status: 413 })
    }
    /* A mistyped link would file this league under somebody else's number, and connecting Yahoo later would then
       find a stranger's league there. The page is the only thing that can say so, and only while it is text. */
    const printed = yahooLeagueIdsPrintedOn(text)
    if (printed.length > 0 && !printed.includes(leagueId)) {
      return NextResponse.json(
        {
          error: `That page is from league ${printed[0]}, but the link you gave is league ${leagueId}. Check the number: press Start over to use a different link.`,
          code: 'league_mismatch',
        },
        { status: 422 },
      )
    }
    if (image) {
      if (!(YAHOO_SNAPSHOT_IMAGE_TYPES as readonly string[]).includes(image.type)) {
        return NextResponse.json({ error: 'Screenshots must be PNG, JPEG or WebP.' }, { status: 415 })
      }
      if (image.size > YAHOO_SNAPSHOT_MAX_IMAGE_BYTES) {
        return NextResponse.json({ error: 'That screenshot is over 5 MB. Try a smaller one.' }, { status: 413 })
      }
    }

    /*
     * The site-wide daily page limit, read once for this request. 0 pauses pasting for everyone, and a
     * paused request is refused here, before any counter, so it uses nobody's allowance.
     */
    const siteLimit = yahooSnapshotSiteDailyPages()
    // Connecting reads no pages, so it is the way in when pasting is shut; only offered to someone who can use it.
    const connectInstead = isImportProviderOpenForUser('yahoo', auth.userId)
    if (siteLimit === 0) {
      return NextResponse.json(
        {
          error: `Copy-paste import is paused right now.${connectInstead ? ' You can still import by connecting your Yahoo account.' : ''}`,
          code: 'site_paused',
        },
        { status: 503 },
      )
    }

    // Checked after validation so a malformed request does not spend the user's allowance.
    const limit = consumeRateLimit({
      scope: 'yahoo_snapshot',
      action: 'extract',
      sleeperUsername: auth.userId,
      maxRequests: 40,
      windowMs: 60 * 60 * 1000,
    })
    if (!limit.success) {
      return NextResponse.json(
        { error: `You've pasted a lot of pages in the last hour. Try again in ${Math.ceil(limit.retryAfterSec / 60)} minutes.` },
        { status: 429, headers: { 'Retry-After': String(limit.retryAfterSec) } },
      )
    }

    /*
     * Fails OPEN on a database error, like the trade-screenshot reader: a limiter outage must not
     * take the import down with it, and the hourly limit above still holds.
     */
    const daily = await consumeDailyLimit({
      provider: 'yahoo_snapshot',
      endpoint: `extract:${createHash('sha256').update(auth.userId).digest('hex').slice(0, 20)}`,
      callsLimit: DAILY_PAGES,
    }).catch(() => ({ success: true, retryAfterSec: 0 }))
    if (!daily.success) {
      return NextResponse.json(
        { error: `You've pasted ${DAILY_PAGES} pages today, which is the daily limit. Import what you have, or add the rest tomorrow.` },
        { status: 429, headers: { 'Retry-After': String(daily.retryAfterSec) } },
      )
    }

    /*
     * The SITE-WIDE ceiling (lib/yahoo/yahooAvailability.ts): one count for every account, taken before
     * the page is read so the ceiling cannot be overshot. A page the reader then fails on still counts.
     *
     * AFTER the per-account limit, on purpose. An account past its own limit is refused above and
     * never reaches this counter, so one account cannot spend everyone's day on requests that were
     * going to be refused anyway. The price is that a page refused HERE has already used one of the
     * account's own 120, which costs nothing: both counts start again at the same UTC midnight.
     *
     * Its own counter key (`yahoo_snapshot_site`), so the admin rate view, which sums a provider's
     * rows, never adds the per-account rows to it.
     *
     * Fails CLOSED, unlike the per-account limit. This is the number that bounds the AI bill: if it
     * cannot be counted, the page is not read. The snapshot is stored in the same database, so a read
     * we could not count is one we could not have saved either.
     */
    const site = await consumeDailyLimit({ provider: 'yahoo_snapshot_site', endpoint: 'extract', callsLimit: siteLimit }).catch(
      () => null,
    )
    if (!site) {
      console.warn('[YahooSnapshot] site-wide page counter unavailable, page not read')
      return NextResponse.json({ error: 'Reading pages is unavailable right now. Try again in a few minutes.' }, { status: 503 })
    }
    if (!site.success) {
      const reopens = reopensIn(site.retryAfterSec)
      console.warn('[YahooSnapshot] site-wide daily page limit reached limit=%d', siteLimit)
      // One email to the owner per day; it never throws and does not wait for the mail provider.
      await alertOwnerYahooSnapshotSiteLimitReached({ limit: siteLimit, reopensIn: reopens })
      return NextResponse.json(
        {
          error:
            `Copy-paste import has reached its daily limit and reopens in ${reopens}. ` +
            `Pages you've already pasted are saved.${connectInstead ? ' You can still import now by connecting your Yahoo account.' : ''}`,
          code: 'site_daily_limit',
        },
        { status: 429, headers: { 'Retry-After': String(site.retryAfterSec) } },
      )
    }

    // The account goes with the page so the spend meter can say who each read was for.
    const result = await extractYahooSnapshotPage(text ? { text } : { image: image! }, { userId: auth.userId })
    if (result.status === 'disabled' || result.status === 'unavailable') {
      return NextResponse.json({ error: 'Reading pages is unavailable right now. Try again in a few minutes.' }, { status: 503 })
    }
    if (result.status === 'invalid') {
      return NextResponse.json(
        { error: "We couldn't read that page cleanly. Copy the whole page (Ctrl+A, then Ctrl+C) and paste it again." },
        { status: 422 },
      )
    }
    if (result.status === 'unrecognized') {
      return NextResponse.json(
        { error: `That isn't one of the pages we need: ${result.reason}`, code: 'unrecognized' },
        { status: 422 },
      )
    }

    const snapshot = mergeYahooSnapshotPage(await loadOrStartYahooSnapshot(auth.userId, leagueId), result.page)
    await saveYahooSnapshot(auth.userId, snapshot)
    console.info('[YahooSnapshot] user=%s league=%s page=%s', auth.userId.slice(0, 8), leagueId, result.page.kind)

    return NextResponse.json({
      ...(await progress(auth.userId, snapshot)),
      page: result.page.kind,
      ...(result.page.kind === 'roster' ? { team: result.page.teamName } : {}),
    })
  },
)

export const DELETE = withApiUsage({ endpoint: '/api/leagues/import/yahoo-snapshot', tool: 'YahooSnapshot' })(
  async (req: NextRequest) => {
    const auth = await requireAgeConfirmedUser()
    if (!auth.ok) return auth.response
    if (!isYahooSnapshotImportOpenFor(auth.userId)) return closed()
    const leagueId = parseYahooLeagueId(req.nextUrl.searchParams.get('league'))
    if (!leagueId) return NextResponse.json({ error: BAD_LEAGUE }, { status: 400 })
    await deleteYahooSnapshot(auth.userId, leagueId)
    return NextResponse.json({ ok: true })
  },
)

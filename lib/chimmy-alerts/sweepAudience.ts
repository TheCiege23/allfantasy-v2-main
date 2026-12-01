/**
 * Who the injured-starter sweep evaluates, what it links to, and the key that
 * stops it repeating itself — pure, so the cron route stays a thin shell.
 *
 * ⚠ WHY THE AUDIENCE CHANGED (2026-09-06). The sweep evaluated only users with
 * a web-push subscription, on the argument that evaluating the unreachable is
 * pure cost. Measured on production: ZERO push subscriptions, ever; 22 users
 * with a claimed 2026 team, all 22 with an email on file; ZERO injured-starter
 * notifications ever created, across 592 successful sweeps in the last seven
 * days. The sweep was healthy and reached nobody. Email is the channel that
 * exists, so the audience is now everyone with a claimed team in the current
 * season — the dispatcher still gates each of them on category preference,
 * contact availability and quiet hours.
 *
 * ⚠ WHY THE DEDUPE KEY EXISTS. The sweep runs every five minutes and calls the
 * detector directly, not through the alert engine, so the engine's repeat
 * cooldown never applies here; and the dispatcher's email path sends whenever
 * it is called — it never checks the in-app row's sourceKey. Widening the
 * audience without a pre-dispatch check would have emailed 22 people every
 * five minutes for as long as a starter stayed flagged. One message per
 * player, per designation, per day: a fresh downgrade (Questionable → Out)
 * is news and goes out; the same fact again does not.
 */

type SweepTopAlert = {
  title: string
  leagueId?: string | null
  metadata?: Record<string, unknown>
  /** His lock — the detector's `urgencyDeadlineAt`, which is his own kickoff when the schedule has one. */
  urgencyDeadlineAt?: string | null
}

/** yyyy-mm-dd in America/New_York. */
export function easternDay(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
}

function slug(s: string): string {
  return s
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
}

/** The player the alert is about — from the detector's metadata, else parsed from the title it writes. */
export function alertPlayerName(top: SweepTopAlert): string | null {
  const m = top.metadata?.playerName
  if (typeof m === 'string' && m.trim()) return m.trim()
  const fromTitle = top.title.split(' is ')[0]?.trim()
  return fromTitle && fromTitle !== top.title ? fromTitle : null
}

/**
 * `injured-starter:<player>:<designation>:<yyyy-mm-dd | game-yyyy-mm-dd>` — the sourceKey prefix; the dispatcher appends `:<userId>`.
 *
 * ⚠ THE DAY IS THE US EASTERN DATE, NOT THE UTC ONE (2026-10-08). With every sport on the sweep, a
 * 7:30pm ET tip-off is told at 6pm ET — and at 8pm ET the UTC date rolls over, so a UTC-day key
 * said the same Out about the same game twice in one evening. Game days are Eastern days.
 */
export function injuredStarterDedupeKey(top: SweepTopAlert, now: Date): string {
  const name = alertPlayerName(top)
  const designation = typeof top.metadata?.designation === 'string' ? (top.metadata.designation as string) : 'flagged'
  /*
   * 🛑 ONCE PER GAME, NOT ONCE PER DAY, WHEN WE KNOW THE GAME (owner report, 2026-11-29: alerts "when
   * there is no status update"). A starter ruled Out on Wednesday for Sunday's game was told again on
   * Thursday, Friday, Saturday and Sunday — the same fact five times, because the key rolled over
   * with the calendar. Keyed on his kickoff's Eastern date, the same designation for the same game is
   * said once; a change of designation is a new key and goes out, and the near-lock final call
   * (`<key>:final`) is untouched. Without a kickoff the day bucket stands, as before.
   */
  const kickoff = top.urgencyDeadlineAt ? new Date(top.urgencyDeadlineAt) : null
  const day =
    kickoff && Number.isFinite(kickoff.getTime()) && kickoff.getTime() > now.getTime()
      ? `game-${easternDay(kickoff)}`
      : easternDay(now)
  return `injured-starter:${name ? slug(name) : (top.leagueId ?? 'all')}:${slug(designation)}:${day}`
}

/**
 * Where a tap lands: the Player Finder card for that player, which leads with
 * the game-day banner and the verified Open-lineup buttons for every league he
 * starts in — one tap from the notification to the platform's lineup screen.
 *
 * ⚠ `q=` ALONE DID NOT OPEN THE CARD. The finder opens a card only for `player=<sport:externalId>`;
 * with just a name it showed search results over the home list, one tap short of what this promised.
 * The sweep resolves the ref from the alert's Sleeper id and passes it; the name search stays as
 * the fallback when no ref resolves.
 */
export function injuredStarterHref(top: SweepTopAlert, playerRef?: string | null): string {
  const name = alertPlayerName(top)
  if (name && playerRef) return `/core/players?q=${encodeURIComponent(name)}&player=${encodeURIComponent(playerRef)}`
  if (name) return `/core/players?q=${encodeURIComponent(name)}`
  return top.leagueId ? `/league/${top.leagueId}` : '/my-players'
}

/** Push-capable users first (they get both channels), then everyone else with a team; unique; capped. */
export function mergeAudience(subscribed: string[], claimed: string[], limit: number): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const id of [...subscribed, ...claimed]) {
    if (!id || seen.has(id)) continue
    seen.add(id)
    out.push(id)
    if (out.length >= limit) break
  }
  return out
}

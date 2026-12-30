import { LeagueProgress } from '@/components/core-app/LeagueProgress'
import Link from 'next/link'
import { availableImportPlatformsPhrase } from '@/lib/league-import/provider-ui-config'
import OpenCommsButton from '@/components/core-app/comms/OpenCommsButton'
import { Dash34Countdown, Dash34Img, Dash34Time } from './Dashboard34Live'
import '@/components/core-app/af-dash34.css'

/**
 * Dashboard 34a — the post-sign-in home, desktop (1360×1080) and mobile (390×844).
 *
 * ⚠ THIS IS THE VISUAL LAYER ONLY. It renders from `Dash34Data` and reads
 * nothing itself, so the loader can be built and swapped without touching a
 * single style. Every field on that type is optional or nullable for one
 * reason: most of what this screen shows does not exist in the data yet — live
 * scores, projections, exposure deltas, league chatter and the 24-hour deadline
 * feed all need work that has not happened, and sync has never run for any
 * imported league. A card with nothing behind it is omitted or states why;
 * nothing is filled with the mock's numbers.
 *
 * ⚠ ROWS RESERVE THEIR HEIGHT. The handoff sets CLS 0.02 with live scores
 * streaming into the list, so `.af-d34-row` carries a min-height and the score
 * and projection cells are fixed-width with tabular figures. A score arriving
 * must never reflow the rows beneath it.
 *
 * ⚠ THE ASSISTANT IS CHIMMY. The 34a README says "Ask Chimmy Intelligence" and
 * "Chimmy tokens" throughout; the "Ask AO" buttons in the older screenshot are
 * stale. It is also the only thing that spends tokens, which is why the meter
 * belongs in the chrome and not here.
 *
 * The 76px rail and 62px top bar belong to AfCoreShell and are not re-rendered.
 */

type Dash34Platform = 'sleeper' | 'espn' | 'yahoo' | 'allfantasy' | string

export type Dash34StateChip = {
  label: string
  tone?: 'bad' | 'warn' | 'good' | 'live' | null
}

export type Dash34League = {
  id: string
  name: string
  platform: Dash34Platform
  /** Platform league avatar; falls back to initials. */
  imageUrl?: string | null
  /** "2026 12-Team Dynasty PPR" */
  formatLabel?: string | null
  /** League sport (NFL / NBA / NHL …). Carried so a sport filter can be real
   *  rather than decorative — the loader already selects it. */
  sport?: string | null
  /** Your handle IN THAT LEAGUE — per-league identity, not the AF account name. */
  usernameInLeague?: string | null
  chips?: Dash34StateChip[]
  /** The viewer commissions it — the same test as the "YOU COMMISH" chip; draws the blue C. */
  isCommissioner?: boolean
  /** Set on an Exile Island league: the id of the Survivor league it belongs to. */
  exileOf?: string
  /**
   * The facts `leagueStanding` (lib/core-app/leagueStanding.ts) needs that only the loader holds:
   * is this a guillotine league, are you out of it, and is a season being played. Optional so a
   * row from an older payload simply shows no standing.
   */
  survival?: { guillotine: boolean; eliminated: boolean; inSeason: boolean }
  /** Where its season is: still to be drafted, being drafted, being played, or finished. */
  stage?: 'before' | 'drafting' | 'season' | 'over'
  /** Every starting spot that scores nothing as it stands, most urgent first (lib/core-app/lineupFixes.ts). */
  fixes?: import('@/lib/core-app/lineupFixes').LineupFix[]
  /** Where the lineup is changed: the platform's own lineup screen, or our team page in an AllFantasy league. */
  fixHref?: string | null
  /** Null until live scoring exists for this league. */
  score?: { you: number; opponent: number; opponentName: string } | null
  /** Kickoff/opponent line shown when there is no live score yet. */
  matchupNote?: string | null
  /** AF projection in that league's own scoring. `unit` carries "final proj",
   *  "cats won", "Chimmy pick" — the handoff switches it by league type. */
  projection?: { value: string; unit: string } | null
  /** Drives the accent fill on the action and the row border. */
  priority?: 'urgent' | 'draft' | null
  /**
   * Starting slots this league's lineup has left unfilled. A guaranteed zero,
   * and therefore worse than an injured starter who might still play.
   */
  emptyStarters?: number
  /**
   * Starters in this league carrying a designation that says they cannot
   * play. Distinct from `emptyStarters`: both make a league urgent, and they
   * are different problems with different fixes.
   */
  hurtStarters?: number
  bestBallMissing?: string[]
  needsWaivers?: boolean
  lineupVerification?: import('@/lib/core-app/lineupVerification').LineupVerification | null
  flaggedStarters?: Array<{ playerId: string; name: string; status: string; slot: string; index: number }>
  /**
   * The soonest kickoff among the starters `hurtStarters` counts — ISO, NFL only.
   *
   * ⚠ A KICKOFF, NOT A LEAGUE LOCK RULE. We hold no lock rule for any league (the same caveat
   * `nextKickoffAt` carries below, and `lib/core-app/lineupLock.ts` states in full): every launch
   * platform locks a player at his own kickoff by default, but a league configured to lock the
   * whole lineup at the week's first game locks EARLIER than this. So this is the last instant we
   * can defend, not a promise that the slot is editable until then.
   *
   * Null means we hold no kickoff for him — a non-NFL league, or a club the table could not
   * resolve — never that there is no deadline.
   */
  hurtStarterKickoffAt?: string | null
  href: string
  actionLabel?: string
}

/**
 * Chimmy's brief — the hero card, assembled from the priorities engine.
 *
 * ⚠ THERE IS NO MODEL BEHIND THIS TYPE. Every field is filled from Postgres reads
 * the home loader already performs, and nothing on this path calls an LLM. The
 * signed-in home had three per-league Anthropic call sites removed in PR #433
 * because they billed on every page view; a brief written on load would be the
 * same charge under a new name. `askLabel` is the click that spends, and the user
 * has to press it.
 *
 * ⚠ `lines` IS SPARSE BY DESIGN. Each entry has a real operand behind it, and a
 * line whose input is missing is never emitted with a default. The design's point
 * deltas, score gaps and win probabilities are all absent for that reason — there
 * is no projection, no result and no win model on this database.
 */
export type Dash34Brief = {
  /** Mono eyebrow. Deliberately carries no weekday — see the loader's note. */
  label: string
  headline: string
  lines: Array<{
    key: string
    text: string
    /**
     * An instant the line ends with, localised on the client. Kept as an ISO
     * string rather than folded into `text` because the server cannot know the
     * reader's time zone, and a kickoff shown in the wrong one is the one value
     * on this card someone might act on.
     */
    atIso?: string | null
    tone?: 'bad' | 'warn' | 'plain' | null
    /** What `text` was built from, so the home can say it in Spanish (lib/core-app/homeBandsCopy.ts). */
    parts?: Dash34BriefLineParts | null
  }>
  /** What `headline` was built from — same reason. */
  headlineParts?: { kind: 'urgent' | 'drafting' | 'flagged'; count: number } | { kind: 'quiet' } | null
  /** The real next kickoff, when one is scheduled. `initial` is the server paint. */
  countdown?: { initial: string; to: string; label: string } | null
  /** What the brief did not read. Always present — a confident card must say. */
  caveat: string
  /** What `caveat` was built from — same reason. */
  caveatParts?: { everSynced: boolean; totalActive: number } | null
  askLabel: string
  moreHref: string
  moreLabel: string
}

/**
 * The values a brief line's English `text` was built from (2026-10-04). The English stays exactly as
 * the loader writes it; these let the /core home rebuild the sentence in Spanish at render. A line
 * without parts renders its English whole.
 */
export type Dash34BriefLineParts =
  | {
      kind: 'concentration'
      name: string
      position: string | null
      status: string
      exposureCount: number
      totalActive: number
      startingIn: number
    }
  | { kind: 'kickoff'; name: string }
  | { kind: 'empty-slots'; totalEmpty: number; leagueCount: number; names: string[]; more: number }
  | { kind: 'flagged'; count: number }

export type Dash34Data = {
  firstLock?: {
    /** Pre-formatted "1:04:12" — the server's paint, and the ticker's starting value. */
    countdown: string
    /** ISO target. When set, `Dash34Countdown` ticks from it after hydration. */
    countdownTo?: string | null
    /**
     * What the countdown is counting to.
     *
     * ⚠ NOT ALWAYS "FIRST LOCK". A lineup lock is a per-league rule we hold for no
     * league, so the loader labels this "FIRST KICKOFF" — a real deadline, and a
     * different claim from the one the handoff's mock makes.
     */
    countdownLabel?: string | null
    kickoffLabel: string
    headline: string
    /** Away/home club for the band's club marks. NFL only; null renders the text alone. */
    awayClub?: string | null
    homeClub?: string | null
    slots: Array<{ key?: string | null; label: string; tone?: 'bad' | 'warn' | null }>
    openHref: string
    openLabel: string
    /**
     * What `kickoffLabel`, `headline` and `openLabel` were built from, so the /core home can say them
     * in Spanish (lib/core-app/homeBandsCopy.ts). The English fields are unchanged.
     */
    parts?: {
      sport: string | null
      slate: 'pre' | 'post' | null
      week: number | null
      away: string | null
      home: string | null
      /** The league `openLabel` names ("Check <league>"); null for "Open Player Finder". */
      leagueName: string | null
    } | null
  } | null
  today?: { wins: number; losses: number; health?: { score: number; label: string } | null } | null
  /** `time` is an ISO timestamp; `Dash34Time` localises it after hydration. */
  next24?: Array<{ text: string; time: string; tone?: 'warn' | 'accent' | null }> | null
  leagues: Dash34League[]
  /** Uncapped ranked list for the v2 left panel. `leagues` above stays capped. */
  allLeagues?: Dash34League[]
  /** Leagues with nothing needing attention, collapsed to the footnote row. */
  quiet?: { count: number; sample?: string | null } | null
  /**
   * Leagues that DO need attention but did not fit the cap.
   *
   * ⚠ NOT THE SAME NUMBER AS `quiet`, AND THEY WERE ADDED TOGETHER ONCE. That
   * printed "53 leagues are quiet — nothing needs you" over an account where
   * nearly all 53 had a flagged starter. An overflowed league is hidden by a list
   * limit; a quiet one has been looked at and cleared.
   */
  overflow?: number
  totalLeagues: number
  brief?: { title: string; headline: string; body: string; time?: string | null; avatarUrl?: string | null } | null
  /**
   * The DETERMINISTIC brief — see `Dash34Brief`. Distinct from `brief` above,
   * which is the model-written shape and stays null on this path.
   */
  chimmyBrief?: Dash34Brief | null
  book?: Array<{
    initials: string
    name: string
    /** Player headshot when SportsPlayer carries one. */
    imageUrl?: string | null
    /** The leagues carrying this player — names an exposure count cannot. */
    leagues?: Array<{ id: string; name: string; platform: string; imageUrl: string | null }>
    note: string
    /**
     * `note` split back into its parts, because the badge and the status line
     * need them separately. Both may be null — the feed carries rows with no
     * position, and an empty badge is omitted rather than filled with "—".
     */
    position?: string | null
    team?: string | null
    /** NFL gate for the club mark beside the code — codes collide across sports. */
    sport?: string | null
    status?: string | null
    /** Human form, e.g. "7 of 61". */
    exposure?: string | null
    /** Same fact as numbers, so a share bar does not parse the string above. */
    exposureCount?: number | null
    exposureTotal?: number | null
    /** Of those leagues, how many have them in the lineup rather than rostered. */
    startingIn?: number | null
    /**
     * When the DESIGNATION was reported — `SportsInjury.date`, the provider's own
     * stamp, never our poll time and never `now`. Null means we hold no date, and
     * the row then shows no freshness at all.
     */
    reportedAt?: string | null
    /** The server's rendering of `reportedAt`; `Dash34Ago` re-derives it client-side. */
    reportedAgo?: string | null
    /**
     * The player's club's next scheduled game. NFL only — club codes collide
     * across sports and `lib/team-abbrev.ts` is an NFL table.
     *
     * ⚠ A KICKOFF, NOT A LINEUP LOCK. We hold no lock rule for any league.
     */
    nextKickoffAt?: string | null
    tone?: 'bad' | 'warn' | null
  }> | null
  chatUnread?: number
  /**
   * One account-wide fact stated once, above the list.
   *
   * ⚠ THIS IS THE 604-ROW FIX. The old home derived one "League data is stale"
   * issue per league and rendered 604 of them for a real account — the same
   * sentence, 604 times, burying everything that actually needed a decision.
   * "Sync has never run" is one fact about the connection, not N facts about N
   * leagues, so it is said once and carries the action the rows carried.
   */
  notice?: {
    title: string
    body: string
    href?: string | null
    label?: string | null
    /** What `body` was built from (the /core home's Spanish, lib/core-app/homeBandsCopy.ts). */
    parts?: { totalActive: number } | null
  } | null
  /**
   * What this screen is NOT watching.
   *
   * Carried over from the old home deliberately. A dashboard with no warnings on
   * it reads as "everything is fine", which is only true if everything is being
   * checked — and most of this is not. Naming the gaps is what stops a quiet
   * screen from being a lie.
   */
  coverage?: Array<{
    label: string
    reason: string
    /** The one label built from values (the ambiguous injury names) — the rest are fixed text. */
    parts?: { kind: 'ambiguous-injury'; names: string[]; more: number } | null
  }> | null
  /**
   * AF Legacy board rows kept out of the list — historical season snapshots from
   * the career import, not leagues you play. Stated, never silently dropped.
   */
  legacyCount?: number
}

/*
 * ⚠ EVERY ONE OF THESE POINTS AT A SCREEN THAT EXISTS. Rankings and Commissioner
 * HQ used to point at `/core/rankings` and `/core/commissioner`, which are listed
 * in the route's SCREEN_KEYS but render the "not built yet" apology — a nav link
 * whose only job is to say sorry. They go to `/rankings` and `/commissioner-os`,
 * which are real, even though both leave the /core shell.
 *
 * Trade lab and Waiver plan are league-scoped: without a `?league=` they land on
 * a screen that asks which league, which is honest but is a wasted click, so the
 * loader's league context is threaded through when there is one.
 */
const TOOLS: ReadonlyArray<{ href: string; glyph: string; name: string; leagueScoped?: boolean }> = [
  { href: '/core/players', glyph: '●', name: 'Player finder' },
  { href: '/core/trades', glyph: '⇄', name: 'Trade lab', leagueScoped: true },
  { href: '/core/waivers', glyph: '◷', name: 'Waiver plan', leagueScoped: true },
  { href: '/core/rankings?scope=league', glyph: '↑', name: 'Power rankings' },
  { href: '/core/career', glyph: '★', name: 'Career & Legacy' },
  { href: '/commissioner-os', glyph: '⚑', name: 'Commissioner HQ' },
]

/*
 * ⚠ CHIMMY OPENS THE DRAWER HERE, IT DOES NOT NAVIGATE. Both entry points on
 * this screen used to be `<Link href="/chimmy/chat">` — including a floating
 * bubble whose own comment said "Chat is a floating bubble, not a tab". It read
 * as a bubble and behaved as a page: one click and you were off /core, having
 * lost whatever you were looking at. That is the exact failure handoff 23a is
 * built to prevent.
 *
 * `/chimmy/chat` remains a real page and is still reachable directly; it is
 * simply no longer where a bubble inside /core sends you.
 */

function toolHref(t: { href: string; leagueScoped?: boolean }, leagueId: string | null): string {
  if (!t.leagueScoped || !leagueId) return t.href
  return `${t.href}?league=${encodeURIComponent(leagueId)}`
}

/**
 * League initials for the avatar fallback.
 *
 * ⚠ THIS BROKE HYDRATION, NOT JUST THE GLYPH. Real league names start with emoji
 * — "🪓 Elimination Station 2", "$20 Pirate League". The first cut did
 * `parts[0][0]`, which is a UTF-16 code UNIT, so it cut "🪓" in half and emitted a
 * lone surrogate. The server and the client serialise that differently, React saw
 * "E" against "�E", and the mismatch took down hydration for the whole
 * document — "the server HTML was replaced with client content". A cosmetic-looking
 * string bug that cost the entire page its server render.
 *
 * So: iterate CODE POINTS, and prefer letters and digits, which is what a monogram
 * is for. A name with nothing alphanumeric in it keeps its first whole code point
 * rather than falling back to "??" — an emoji tile is a better handle than a shrug.
 */
const ALNUM = /[\p{L}\p{N}]/u

function initials(name: string): string {
  const trimmed = name.trim()
  if (!trimmed) return '??'

  const words = trimmed.split(/\s+/).filter(Boolean)
  const firstAlnum = words
    .map((w) => Array.from(w).find((ch) => ALNUM.test(ch)))
    .filter((ch): ch is string => Boolean(ch))

  if (firstAlnum.length >= 2) return (firstAlnum[0] + firstAlnum[1]).toUpperCase()

  if (firstAlnum.length === 1) {
    const word = words.find((w) => Array.from(w).some((ch) => ALNUM.test(ch))) ?? ''
    const chars = Array.from(word).filter((ch) => ALNUM.test(ch))
    return chars.slice(0, 2).join('').toUpperCase()
  }

  return Array.from(trimmed)[0] ?? '??'
}

function LeagueTile({ l }: { l: Dash34League }) {
  return (
    <span className="af-d34-tile" data-platform={l.platform} aria-hidden="true">
      {l.imageUrl ? <Dash34Img src={l.imageUrl} fallback={initials(l.name)} /> : initials(l.name)}
    </span>
  )
}

function isExternal(href: string): boolean {
  return /^https?:\/\//i.test(href)
}

function priorityAttr(p: Dash34League['priority']): string | undefined {
  if (p === 'urgent') return 'true'
  if (p === 'draft') return 'draft'
  return undefined
}

/* ── Desktop ─────────────────────────────────────────────────────────────── */

function Desktop({ data, leagueId }: { data: Dash34Data; leagueId: string | null }) {
  const { firstLock, today, next24, leagues, quiet, brief, book, notice, coverage } = data

  return (
    <div className="af-d34">
      <div className="af-d34-main">
        {/* First-lock band — the single most time-critical thing. */}
        {firstLock ? (
          <section className="af-d34-lock" aria-label="Most urgent">
            <div className="af-d34-lockcard">
              <div className="af-d34-count">
                <span className="af-d34-count-l">{firstLock.countdownLabel ?? 'FIRST LOCK'}</span>
                <span className="af-d34-count-v">
                  {firstLock.countdownTo ? (
                    <Dash34Countdown to={firstLock.countdownTo} initial={firstLock.countdown} />
                  ) : (
                    firstLock.countdown
                  )}
                </span>
                <span className="af-d34-count-sub">{firstLock.kickoffLabel}</span>
              </div>
              <span className="af-d34-lockrule" aria-hidden="true" />
              <div className="af-d34-lockbody">
                <div className="af-d34-lockhead">
                  <h2 className="af-d34-lockh">{firstLock.headline}</h2>
                </div>
                {firstLock.slots.length ? (
                  <div className="af-d34-slots">
                    {firstLock.slots.map((s) => (
                      <span key={`${s.key ?? ''}${s.label}`} className="af-d34-slot" data-tone={s.tone ?? undefined}>
                        {s.key ? <span className="af-d34-slot-k">{s.key}</span> : null}
                        {s.label}
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>
              <div className="af-d34-lockcta">
                {/*
                  ⚠ `target="_blank"` ONLY WHEN THE LINK ACTUALLY LEAVES. The handoff's
                  CTA opens Sleeper, but the loader points this at an AF screen
                  whenever it has no platform deep link — and opening our own page
                  in a new tab, with an "↗" claiming it left, is a small lie the
                  reader notices immediately.
                */}
                <Link
                  className="af-d34-open"
                  href={firstLock.openHref}
                  {...(isExternal(firstLock.openHref)
                    ? { target: '_blank', rel: 'noopener noreferrer' }
                    : {})}
                >
                  {firstLock.openLabel}
                  {isExternal(firstLock.openHref) ? ' ↗' : ''}
                </Link>
                {/* AF is read-only. The promise belongs under a CTA that leaves. */}
                {isExternal(firstLock.openHref) ? (
                  <p className="af-d34-ro">AF reads your league. Lineups change on the platform.</p>
                ) : null}
              </div>
            </div>

            <div className="af-d34-bandside">
              {today ? (
                <div className="af-d34-card">
                  <div className="af-d34-cardhead">
                    <span>TODAY&apos;S RECORD</span>
                    {today.health ? <span>HEALTH</span> : null}
                  </div>
                  <div className="af-d34-recrow">
                    <span className="af-d34-rec">
                      <b>{today.wins}</b> – <i>{today.losses}</i>
                    </span>
                    <span className="af-d34-rec-l">live</span>
                    {today.health ? (
                      <>
                        <span className="af-d34-health">{today.health.score}</span>
                        <span className="af-d34-health-l">{today.health.label.toUpperCase()}</span>
                      </>
                    ) : null}
                  </div>
                </div>
              ) : null}

              {next24 && next24.length ? (
                <div className="af-d34-card">
                  <div className="af-d34-cardhead"><span>NEXT 24 HOURS</span></div>
                  <div className="af-d34-feed">
                    {next24.map((n, i) => (
                      <div className="af-d34-feedrow" key={`${n.time}-${i}`}>
                        <span className="af-d34-feeddot" data-tone={n.tone ?? undefined} />
                        <span className="af-d34-feedtxt">{n.text}</span>
                        <span className="af-d34-feedtime">
                          <Dash34Time iso={n.time} />
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          </section>
        ) : null}

        {/* Your leagues — the primary list. */}
        <section aria-label="Your leagues">
          <div className="af-d34-lhead">
            <h1 className="af-d34-h1">Your leagues</h1>
            <span className="af-d34-lsub">
              {data.totalLeagues} {data.totalLeagues === 1 ? 'league' : 'leagues'} · sorted by what needs you first.
            </span>
            <Link className="af-d34-llink" href="/core/portfolio">Portfolio view →</Link>
          </div>

          {notice ? (
            <div className="af-d34-notice" role="status">
              <div className="af-d34-notice-b">
                <strong className="af-d34-notice-t">{notice.title}</strong>
                <p className="af-d34-notice-p">{notice.body}</p>
              </div>
              {notice.href ? (
                <Link className="af-d34-jumpbtn" href={notice.href}>{notice.label ?? 'Fix this'}</Link>
              ) : null}
            </div>
          ) : null}

          <div className="af-d34-cols" aria-hidden="true">
            <span>LEAGUE</span><span>MATCHUP</span><span>AF PROJ</span><span />
          </div>

          <div className="af-d34-rows">
            {leagues.map((l) => (
              <article className="af-d34-row" key={l.id} data-priority={priorityAttr(l.priority)}>
                <div className="af-d34-lg">
                  <LeagueTile l={l} />
                  <div className="af-d34-lgbody">
                    <div className="af-d34-lgtop">
                      <h3 className="af-d34-lgname">{l.name}</h3><LeagueProgress id={l.id} />
                      {(l.chips ?? []).map((c) => (
                        <span key={c.label} className="af-d34-chip" data-tone={c.tone ?? undefined}>{c.label}</span>
                      ))}
                    </div>
                    <div className="af-d34-lgtop">
                      <span className="af-d34-chip" data-platform={l.platform}>{l.platform.toUpperCase()}</span>
                      {l.formatLabel ? <span className="af-d34-lgmeta">{l.formatLabel}</span> : null}
                    </div>
                  </div>
                </div>

                <div className="af-d34-mu">
                  {l.score ? (
                    <>
                      <span className="af-d34-mu-you">
                        <span className="af-d34-mu-name">{l.usernameInLeague ?? 'You'}</span>
                        <span className="af-d34-mu-score">{l.score.you.toFixed(2)}</span>
                      </span>
                      <span className="af-d34-mu-vs">vs.</span>
                      <span className="af-d34-mu-you">
                        <span className="af-d34-mu-name af-d34-mu-opp-name">{l.score.opponentName}</span>
                        <span className="af-d34-mu-score">{l.score.opponent.toFixed(2)}</span>
                      </span>
                    </>
                  ) : (
                    <>
                      {l.usernameInLeague ? <span className="af-d34-mu-name">{l.usernameInLeague}</span> : null}
                      <span className="af-d34-mu-none">{l.matchupNote ?? 'No live scoring yet'}</span>
                    </>
                  )}
                </div>

                <div className="af-d34-proj">
                  {l.projection ? (
                    <>
                      <span className="af-d34-proj-v">{l.projection.value}</span>
                      <span className="af-d34-proj-l">{l.projection.unit}</span>
                    </>
                  ) : (
                    /* Not a projection of zero — we do not have one. */
                    <span className="af-d34-proj-none">not set</span>
                  )}
                </div>

                <Link className="af-d34-ask" href={l.href} data-priority={priorityAttr(l.priority)}>
                  {l.actionLabel ?? 'Ask Chimmy'}
                </Link>
              </article>
            ))}
          </div>

          {/*
            The empty state is two different sentences, because they are two
            different situations. "You have no leagues" is an onboarding problem
            with an import button; "all of your leagues are quiet" is a good
            outcome and must not be dressed up as a failure.
          */}
          {leagues.length === 0 ? (
            <div className="af-d34-empty">
              <strong className="af-d34-notice-t">
                {data.totalLeagues === 0 ? 'No leagues connected yet' : 'Nothing needs you right now'}
              </strong>
              <p className="af-d34-notice-p">
                {data.totalLeagues === 0
                  ? `Connect ${availableImportPlatformsPhrase()} and your leagues appear here. Read-only, about a minute.`
                  : `Across ${data.totalLeagues} ${data.totalLeagues === 1 ? 'league' : 'leagues'}, nothing we can currently detect is waiting on a decision.`}
              </p>
              <Link className="af-d34-open" href={data.totalLeagues === 0 ? '/import' : '/core/portfolio'}>
                {data.totalLeagues === 0 ? 'Connect a platform' : 'Open Portfolio'}
              </Link>
            </div>
          ) : null}

          {data.overflow && data.overflow > 0 ? (
            <div className="af-d34-quiet" style={{ marginTop: 10 }}>
              <span className="af-d34-quiet-t">
                {data.overflow} more {data.overflow === 1 ? 'league' : 'leagues'} also {data.overflow === 1 ? 'has' : 'have'} something
                flagged — this list shows the {leagues.length} that need you most.
              </span>
              <Link className="af-d34-llink" href="/core/portfolio">Show all {data.totalLeagues} →</Link>
            </div>
          ) : null}

          {quiet && quiet.count > 0 ? (
            <div className="af-d34-quiet" style={{ marginTop: 10 }}>
              <span className="af-d34-quiet-t">
                {quiet.sample
                  ? `${quiet.sample} — nothing needs you.`
                  : `${quiet.count} ${quiet.count === 1 ? 'league is' : 'leagues are'} quiet — nothing needs you.`}
              </span>
              <Link className="af-d34-llink" href="/core/portfolio">Show all {data.totalLeagues} →</Link>
            </div>
          ) : null}

          {/*
            The AF Legacy tail, named rather than dropped. These are past-season
            snapshots from the career import — 543 of them on one production
            account — and putting them in a list headed "what needs you first"
            is exactly how that list became unreadable.
          */}
          {data.legacyCount && data.legacyCount > 0 ? (
            <div className="af-d34-quiet" style={{ marginTop: 8 }}>
              <span className="af-d34-quiet-t">
                {data.legacyCount} past {data.legacyCount === 1 ? 'season' : 'seasons'} imported from your
                history — not leagues you play now.
              </span>
              <Link className="af-d34-llink" href="/core/career">Career &amp; Legacy →</Link>
            </div>
          ) : null}
        </section>

        {/* Tool nav, under the league list. */}
        <section aria-label="Tools">
          <h2 className="af-d34-cols" style={{ padding: '0 0 8px' }}>EVERYTHING ELSE</h2>
          <div className="af-d34-tools">
            {TOOLS.map((t) => (
              <Link key={t.href} className="af-d34-tool" href={toolHref(t, leagueId)}>
                <span className="af-d34-tool-g" aria-hidden="true">{t.glyph}</span>
                <span className="af-d34-tool-n">{t.name}</span>
              </Link>
            ))}
          </div>
        </section>

        {/*
          What is NOT being watched.

          Carried over from the screen this replaces, and the one thing from it
          worth keeping wholesale. A home page showing no problems reads as an
          all-clear; it has only earned that if every category is actually being
          checked, and most are not. Collapsed by default so it informs without
          competing with the list.
        */}
        {coverage && coverage.length ? (
          <details className="af-d34-cov">
            <summary className="af-d34-cov-s">
              Not yet watched: {coverage.length} {coverage.length === 1 ? 'thing' : 'things'}
            </summary>
            <ul className="af-d34-cov-l">
              {coverage.map((c) => (
                <li key={c.label}>
                  <b>{c.label}</b>
                  <span>{c.reason}</span>
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </div>

      {/* Right column */}
      <aside className="af-d34-side" aria-label="Briefing and activity">
        {brief ? (
          <section className="af-d34-card af-d34-brief">
            <div className="af-d34-briefhead">
              {brief.avatarUrl ? (
                <Dash34Img
                  className="af-d34-avatar"
                  src={brief.avatarUrl}
                  fallback={<span className="af-d34-avatar" aria-hidden="true" />}
                />
              ) : (
                <span className="af-d34-avatar" aria-hidden="true" />
              )}
              <span className="af-d34-briefname">{brief.title.toUpperCase()}</span>
              {brief.time ? <span className="af-d34-brieftime">{brief.time}</span> : null}
            </div>
            <h2 className="af-d34-briefh">{brief.headline}</h2>
            <p className="af-d34-briefb">{brief.body}</p>
            <div className="af-d34-briefcta">
              <OpenCommsButton className="af-d34-open">Ask Chimmy</OpenCommsButton>
            </div>
          </section>
        ) : null}

        {book && book.length ? (
          <section className="af-d34-card">
            <div className="af-d34-cardhead"><span>MOVING YOUR BOOK</span></div>
            <div className="af-d34-book">
              {book.map((b) => (
                <div className="af-d34-bookrow" key={b.name}>
                  <span className="af-d34-bookav" data-tone={b.tone ?? undefined}>{b.initials}</span>
                  <div className="af-d34-bookbody">
                    <div className="af-d34-bookname">{b.name}</div>
                    <p className="af-d34-booksub">{b.note}</p>
                  </div>
                  {b.exposure ? <span className="af-d34-bookcount">{b.exposure}</span> : null}
                </div>
              ))}
            </div>
          </section>
        ) : null}

        <section className="af-d34-card">
          <div className="af-d34-cardhead"><span>JUMP BACK IN</span></div>
          <div className="af-d34-jump">
            <Link className="af-d34-jumpbtn" href={toolHref({ href: '/core/trades', leagueScoped: true }, leagueId)}>
              <span aria-hidden="true">⇄</span>Trade lab
            </Link>
            <Link className="af-d34-jumpbtn" href={toolHref({ href: '/core/waivers', leagueScoped: true }, leagueId)}>
              <span aria-hidden="true">◈</span>Waiver plan
            </Link>
          </div>
        </section>

        {/*
          ⚠ LEAGUE CHATTER WAS REMOVED, NOT HIDDEN. The handoff's card is fed by a
          Discord ingest that does not exist, and its only control — "Open
          communications →" — pointed at `/core/communications`, which is not a
          route: the catch-all would have swallowed it and quietly re-rendered
          this same home page. A card that can never hold data, whose one button
          goes nowhere, is not worth carrying. It comes back when there is an
          ingest and a destination.
        */}
      </aside>
    </div>
  )
}

/* ── Mobile ──────────────────────────────────────────────────────────────── */

function Mobile({ data, leagueId }: { data: Dash34Data; leagueId: string | null }) {
  const { firstLock, leagues, quiet, notice } = data
  // Three leagues, rest behind "Show all" — the handoff's mobile delta.
  const shown = leagues.slice(0, 3)

  return (
    <div className="af-d34m">
      <div className="af-d34m-rail">
        {leagues.slice(0, 10).map((l) => (
          <Link key={l.id} href={l.href} className="af-d34m-railtile" data-platform={l.platform}
            aria-label={l.name}>
            {initials(l.name)}
          </Link>
        ))}
      </div>

      {firstLock ? (
        <section className="af-d34m-lock" aria-label="Most urgent">
          <div className="af-d34m-lockrow">
            <span className="af-d34m-count">
              {firstLock.countdownTo ? (
                <Dash34Countdown to={firstLock.countdownTo} initial={firstLock.countdown} />
              ) : (
                firstLock.countdown
              )}
            </span>
            <span className="af-d34m-lockl">{firstLock.countdownLabel ?? 'FIRST LOCK'}</span>
          </div>
          <h2 className="af-d34m-lockh">{firstLock.headline}</h2>
          {firstLock.slots.length ? (
            <div className="af-d34-slots">
              {firstLock.slots.map((s) => (
                <span key={`${s.key ?? ''}${s.label}`} className="af-d34-slot" data-tone={s.tone ?? undefined}>
                  {s.key ? <span className="af-d34-slot-k">{s.key}</span> : null}
                  {s.label}
                </span>
              ))}
            </div>
          ) : null}
          <Link
            className="af-d34m-rowask"
            data-priority="true"
            href={firstLock.openHref}
            {...(isExternal(firstLock.openHref) ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
          >
            {firstLock.openLabel}
            {isExternal(firstLock.openHref) ? ' ↗' : ''}
          </Link>
          {isExternal(firstLock.openHref) ? (
            <p className="af-d34-ro" style={{ maxWidth: 'none', textAlign: 'left' }}>
              AF reads your league. Lineups change on the platform.
            </p>
          ) : null}
        </section>
      ) : null}

      <h1 className="af-d34-h1" style={{ fontSize: 20 }}>Your leagues</h1>

      {notice ? (
        <div className="af-d34-notice" role="status">
          <div className="af-d34-notice-b">
            <strong className="af-d34-notice-t">{notice.title}</strong>
            <p className="af-d34-notice-p">{notice.body}</p>
          </div>
          {notice.href ? (
            <Link className="af-d34-jumpbtn" href={notice.href}>{notice.label ?? 'Fix this'}</Link>
          ) : null}
        </div>
      ) : null}

      {shown.map((l) => (
        <article className="af-d34m-row" key={l.id} data-priority={priorityAttr(l.priority)}>
          <div className="af-d34m-rowtop">
            <LeagueTile l={l} />
            <h3 className="af-d34m-rowname">{l.name}</h3><LeagueProgress id={l.id} />
          </div>
          <span className="af-d34m-rowmeta">
            {l.usernameInLeague ? `${l.usernameInLeague} · ` : ''}{l.formatLabel ?? l.platform.toUpperCase()}
          </span>
          <div className="af-d34m-rowsc">
            {l.score ? (
              <>
                <span>{l.score.you.toFixed(2)}</span>
                <span className="af-d34-mu-vs">vs.</span>
                <span>{l.score.opponent.toFixed(2)}</span>
              </>
            ) : (
              <span className="af-d34-mu-none">{l.matchupNote ?? 'No live scoring yet'}</span>
            )}
            <span style={{ flex: 1 }} />
            {l.projection ? (
              <span className="af-d34-proj-v">{l.projection.value}</span>
            ) : (
              <span className="af-d34-proj-none">not set</span>
            )}
          </div>
          <Link className="af-d34m-rowask" href={l.href} data-priority={priorityAttr(l.priority)}>
            {l.actionLabel ?? 'Ask Chimmy'}
          </Link>
        </article>
      ))}

      {leagues.length === 0 ? (
        <div className="af-d34-empty">
          <strong className="af-d34-notice-t">
            {data.totalLeagues === 0 ? 'No leagues connected yet' : 'Nothing needs you right now'}
          </strong>
          <p className="af-d34-notice-p">
            {data.totalLeagues === 0
              ? `Connect ${availableImportPlatformsPhrase()} and your leagues appear here. Read-only, about a minute.`
              : `Across ${data.totalLeagues} ${data.totalLeagues === 1 ? 'league' : 'leagues'}, nothing we can currently detect is waiting on a decision.`}
          </p>
          <Link className="af-d34-open" href={data.totalLeagues === 0 ? '/import' : '/core/portfolio'}>
            {data.totalLeagues === 0 ? 'Connect a platform' : 'Open Portfolio'}
          </Link>
        </div>
      ) : null}

      {leagues.length > shown.length || (data.overflow ?? 0) > 0 || (quiet && quiet.count > 0) ? (
        <div className="af-d34-quiet">
          <span className="af-d34-quiet-t">
            {(() => {
              // Mobile shows three rows, so its hidden count is the desktop
              // overflow PLUS the rows this frame trimmed — otherwise the number
              // under the list contradicts the list above it.
              const hidden = leagues.length - shown.length + (data.overflow ?? 0)
              if (hidden > 0 && quiet && quiet.count > 0) return `${hidden} more flagged · ${quiet.count} quiet`
              if (hidden > 0) return `${hidden} more ${hidden === 1 ? 'league' : 'leagues'} flagged`
              return `${quiet!.count} quiet — nothing needs you.`
            })()}
          </span>
          <Link className="af-d34-llink" href="/core/portfolio">Show all →</Link>
        </div>
      ) : null}

      {data.legacyCount && data.legacyCount > 0 ? (
        <div className="af-d34-quiet">
          <span className="af-d34-quiet-t">
            {data.legacyCount} past {data.legacyCount === 1 ? 'season' : 'seasons'} from your history.
          </span>
          <Link className="af-d34-llink" href="/core/career">Career &amp; Legacy →</Link>
        </div>
      ) : null}

      <div className="af-d34m-chips">
        {TOOLS.map((t) => (
          <Link key={t.href} className="af-d34m-chiplink" href={toolHref(t, leagueId)}>{t.name}</Link>
        ))}
      </div>
    </div>
  )
}

export function Dashboard34({ data }: { data: Dash34Data }) {
  /*
   * League context for the league-scoped tools. The list is already sorted by
   * what needs you first, so the top row is the league a manager is most likely
   * to be acting on — better than dropping them on a screen that asks which one.
   * Null when there are no leagues, and the links then go to the unscoped screen
   * rather than to `?league=undefined`.
   */
  const leagueId = data.leagues[0]?.id ?? null

  return (
    <>
      <Desktop data={data} leagueId={leagueId} />
      <Mobile data={data} leagueId={leagueId} />
      {/*
        The floating bubble is gone from this screen, deliberately.
        `CommsDock` mounts one launcher in the shell for EVERY /core screen, so
        keeping this one produced two bubbles stacked in the same corner on the
        home screen alone — and only one of them opened the drawer. Its unread
        count is not lost: it is passed to the shell's launcher as `comms.unread`.
      */}
    </>
  )
}

export default Dashboard34

import { INJURY_PRIOR_SEASON_AFTER_HOURS } from '@/lib/injuries/injuryRecency'
import { rosterBadgeStatus } from '@/lib/injuries/injuryStatusDisplay'

import { injuryReason, type InjuryReason } from './reason'

/**
 * What the injury report says about a player today. Pure.
 *
 * 🛑 AN OLD REPORT DATE IS NOT AN OLD ANSWER WHEN THE FEED STILL LISTS HIM. `InjuryFact.stale` measures the
 * report date: a week for the NFL, 36 hours elsewhere. Someone on injured reserve since October has an
 * October date and is still on injured reserve, so reading `stale` as "no injury" would tell a visitor he
 * is playing. Measured 2026-12-29: 245 of the 337 NFL players Rolling Insights lists on injured reserve,
 * and 34 of the 92 NBA players ESPN lists as out, were past that age and re-listed the same day.
 *
 * So a designation stands while the feed keeps listing him. When it is both old and short-lived by nature
 * ("Questionable" from last week), the answer is `unsure`, never "healthy".
 */
export type StandingKind =
  | 'out'
  | 'ir'
  | 'suspended'
  | 'doubtful'
  | 'questionable'
  | 'probable'
  | 'clear'
  /** On the club's books but not its active roster, and not on the injury report. */
  | 'inactive'
  /** No feed reports injuries for this sport. */
  | 'noFeed'
  /** The report was unreadable, too old, or names two players we cannot tell apart. */
  | 'unsure'

export type Standing = {
  kind: StandingKind
  /** How the feed words a "not certain" status, so "day-to-day" is not printed as "questionable". */
  wording: 'questionable' | 'dayToDay' | 'gameTime' | null
  reason: InjuryReason
  /** ISO time the provider reported it. */
  reportedAt: string | null
}

/** The part of `InjuryFact` this reads. */
export type StandingFact = {
  status: string | null
  type: string | null
  reportedAt: Date
  fetchedAt: Date
  ageHours: number
  stale: boolean
}

/** A feed that has not re-listed him in this long is not listing him any more. */
const STILL_LISTED_HOURS = 36
/** A "not certain" status older than this describes a game that has been played. */
const SHORT_LIVED_HOURS = 7 * 24

const HURT: ReadonlySet<StandingKind> = new Set(['out', 'ir', 'suspended', 'doubtful', 'questionable'])

/** The report says he will miss the game, or may. */
export const isHurt = (standing: Standing): boolean => HURT.has(standing.kind)

const wordOf = (status: string): string =>
  status
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim()

/**
 * What the report's own word means for playing, whatever its age. The one reading of injury words for start and
 * sit advice: `standingFor` uses it here, and the Player Finder uses it for its cards (leagueCardAdvice.ts). A
 * word that names no problem is `clear`.
 */
export function statusKind(status: string | null | undefined): Extract<StandingKind, 'out' | 'ir' | 'suspended' | 'doubtful' | 'questionable' | 'probable' | 'clear'> {
  const word = wordOf(status ?? '')
  if (word === 'PROBABLE') return 'probable'
  const badge = rosterBadgeStatus(status)
  if (badge === 'healthy') return 'clear'
  if (badge === 'ir') return 'ir'
  if (badge === 'out') return /\bSUS|SSPD/.test(word) ? 'suspended' : 'out'
  return /DOUBTFUL/.test(word) ? 'doubtful' : 'questionable'
}

const bare = (kind: StandingKind): Standing => ({ kind, wording: null, reason: { kind: 'none' }, reportedAt: null })

export function standingFor(args: {
  sport: string
  sourceAvailable: boolean
  /** The whole feed stopped, or could not be read. */
  feedStale: boolean
  fact: StandingFact | null | undefined
  ambiguous: boolean
  /** Sleeper's roster word for an NFL player: "Active" or "Inactive" in every row on 2026-12-30. */
  rosterStatus?: string | null
  now: Date
}): Standing {
  const { fact, now } = args
  if (!args.sourceAvailable) return bare('noFeed')
  if (args.feedStale || (args.ambiguous && !fact)) return bare('unsure')

  // Sleeper also has words for the reserve lists. None was stored when this was written, but none of them means he plays.
  const notListed = bare(/inactive|reserve|unable to perform/i.test(args.rosterStatus ?? '') ? 'inactive' : 'clear')
  if (!fact?.status) return notListed

  const word = wordOf(fact.status)
  const kind = statusKind(fact.status)
  if (kind === 'clear') return notListed
  // Past this age it is last season's news, whatever day we fetched it.
  if (fact.ageHours > INJURY_PRIOR_SEASON_AFTER_HOURS) return notListed

  if (fact.stale) {
    const stillListed = (now.getTime() - fact.fetchedAt.getTime()) / 3_600_000 <= STILL_LISTED_HOURS
    if (!stillListed) return bare('unsure')
    const shortLived = kind === 'doubtful' || kind === 'questionable' || kind === 'probable' || ((kind === 'out' || kind === 'suspended') && args.sport === 'NFL')
    if (shortLived && fact.ageHours > SHORT_LIVED_HOURS) return bare('unsure')
  }

  const said = { reason: injuryReason(fact.type), reportedAt: fact.reportedAt.toISOString() }
  if (kind !== 'questionable') return { kind, wording: null, ...said }
  const wording = /DAY TO DAY|\bDTD\b/.test(word) ? 'dayToDay' : /\bGTD\b|GAME TIME/.test(word) ? 'gameTime' : 'questionable'
  return { kind, wording, ...said }
}

/**
 * The landing page's guest "Is he playing?" answer — pure, so it is tested without a database.
 *
 * A signed-out visitor searches a player and sees ONE thing: the latest word on him. Seeing which of
 * their leagues he is in is what signing up unlocks (docs/simplify/PLAN.md, Phase 1).
 *
 * ⚠ FOUR DIFFERENT ANSWERS THAT MUST NOT COLLAPSE INTO EACH OTHER:
 *  - `unknown` — no feed we carry publishes injuries for this sport (`injuryCoverageFor`). College
 *    sports and soccer. Saying "no injury report" here would claim "nobody is hurt" about a sport we
 *    cannot see at all.
 *  - `unclear` — the sport IS covered, but the report names more than one player with this name and
 *    his team and position could not tell them apart (`resolveInjuryFacts` refused the match). Saying
 *    "no injury report" here would claim he is fine when one of his namesakes, possibly him, is not.
 *  - `none`    — the sport IS covered and the player has no current, fresh designation.
 *  - a status  — `out` / `questionable` / `ir` from the shared badge vocabulary
 *    (`rosterBadgeStatus`), so the landing words a status exactly the way the roster board does.
 *
 * A STALE row is `none`, never its old word: a two-week-old "Out" shown as current is a confident
 * false statement, which `InjuryFact.stale` exists to prevent.
 */
import { rosterBadgeStatus } from '@/lib/injuries/injuryStatusDisplay'

export type GuestStatusKind = 'out' | 'ir' | 'questionable' | 'none' | 'unknown' | 'unclear'

/** The player page's own answer ("Yes", "No", "No game tonight"), with the game in it. */
export interface GuestAnswer {
  tone: 'bad' | 'warn' | 'good' | 'none'
  verdict: string
  lines: string[]
}

export interface GuestPlayerStatus {
  player: { id: string; name: string; sport: string; position: string | null; team: string | null }
  status: {
    kind: GuestStatusKind
    /** The designation word as reported ("Out", "Day-To-Day"), only when kind is a status. */
    designation: string | null
    /** Body part or short reason ("Ankle"), only when kind is a status. */
    detail: string | null
    /** ISO time the provider reported it, only when kind is a status. */
    reportedAt: string | null
  }
  /** Null for a sport with no player pages (college, soccer), or when the page's facts could not be read. */
  answer?: GuestAnswer | null
}

/** The subset of `InjuryFact` this needs — kept structural so the test needs no server module. */
export interface GuestInjuryFact {
  status: string | null
  type: string | null
  reportedAt: Date
  stale: boolean
}

export function toGuestPlayerStatus(args: {
  player: GuestPlayerStatus['player']
  sourceAvailable: boolean
  fact: GuestInjuryFact | null | undefined
  /** The injury report has same-name players this one could not be told apart from. */
  ambiguous?: boolean
}): GuestPlayerStatus {
  const { player, sourceAvailable, fact } = args
  const empty = { designation: null, detail: null, reportedAt: null }

  if (!sourceAvailable) return { player, status: { kind: 'unknown', ...empty } }
  if (args.ambiguous && !fact) return { player, status: { kind: 'unclear', ...empty } }
  if (!fact || fact.stale || !fact.status) return { player, status: { kind: 'none', ...empty } }

  const badge = rosterBadgeStatus(fact.status)
  // `healthy` covers Probable and anything unrecognised: expected to play, so not an alert.
  if (badge === 'healthy') return { player, status: { kind: 'none', ...empty } }

  return {
    player,
    status: {
      kind: badge === 'q' ? 'questionable' : badge,
      designation: fact.status,
      detail: fact.type,
      reportedAt: fact.reportedAt.toISOString(),
    },
  }
}

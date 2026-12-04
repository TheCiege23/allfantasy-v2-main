/**
 * Mirror the PROVIDER's chops onto `RedraftRoster.isEliminated` for an imported chopped league.
 *
 * 🛑 THE GAP THIS CLOSES (2026-11-29). AllFantasy never chops an imported league
 * (lib/guillotine/importedLeagueGuard.ts) — the provider does, and we only mirror it. But nothing
 * mirrored it: no writer of `isEliminated` runs on an imported league, so in production the Sleeper
 * Chopped league "$20 Guillotine/Chopped 2026" had 11 of 18 teams chopped on Sleeper and 0 of 18
 * marked eliminated here. Every reader of the flag (waiver phase gate, autopilot trades, weekly
 * checklist, standings grounding) treated chopped teams as alive.
 *
 * ⚠ THE SIGNAL IS SLEEPER'S OWN `roster.settings.eliminated` (the chop week), carried through the
 * mapper as `NormalizedRoster.eliminated_week`. It is NOT inferred from an empty roster: during a
 * draft a team can legitimately hold nobody yet, and calling that a chop would knock a live team out.
 * The same field is what `lib/league-import/sleeper/survivalEvidence.ts` reads for native Chopped.
 *
 * ⚠ NOT GATED ON `coverage.currentRosters === 'full'`. A chopped league's released rosters are empty,
 * so its coverage reads `partial` on every sync once the first chop lands — gating on it would mean
 * the mirror never runs in exactly the leagues it exists for. Each flag rests on its own roster's
 * positive evidence instead.
 *
 * ⚠ ONE-WAY: it only ever sets `true`. The playoff runtime and Survivor also write this flag, and a
 * roster that is absent from a response or lacks the field has told us nothing about un-chopping.
 */
import type { NormalizedRoster } from '@/lib/league-import/types'

export interface ChopMirrorRoster {
  /** `Roster.playerData.source_team_id`. */
  sourceTeamId: string
  redraftRosterId: string | null
}

export interface ChopMirrorPlan {
  /** Redraft rosters the provider has chopped that are not yet marked. */
  redraftRosterIdsToMark: string[]
  /** Chopped by the provider, but the team has no redraft link to write to. */
  unlinkedSourceTeamIds: string[]
}

/** Pure: which redraft rosters a sync response says are chopped. */
export function planImportedChops(args: {
  rosters: ReadonlyArray<Pick<NormalizedRoster, 'source_team_id' | 'eliminated_week' | 'fetch_status'>>
  stored: ReadonlyArray<ChopMirrorRoster>
  /** Redraft rosters already marked eliminated. */
  alreadyEliminated: ReadonlySet<string>
  /** Source team ids AllFantasy runs (a switched team) — never touched by the old platform. */
  skipSourceTeamIds?: ReadonlySet<string>
}): ChopMirrorPlan {
  const linkBySource = new Map(args.stored.map((r) => [r.sourceTeamId, r.redraftRosterId]))
  const toMark = new Set<string>()
  const unlinked: string[] = []
  for (const r of args.rosters) {
    if (r.fetch_status === 'failed') continue
    const week = r.eliminated_week
    if (typeof week !== 'number' || !Number.isInteger(week) || week < 1) continue
    if (args.skipSourceTeamIds?.has(r.source_team_id)) continue
    const redraftId = linkBySource.get(r.source_team_id) ?? null
    if (!redraftId) {
      unlinked.push(r.source_team_id)
      continue
    }
    if (!args.alreadyEliminated.has(redraftId)) toMark.add(redraftId)
  }
  return { redraftRosterIdsToMark: [...toMark], unlinkedSourceTeamIds: unlinked }
}

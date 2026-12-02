/**
 * 2026-11-29, area 3 (mock drafts): the AI opponents draft by per-sport position targets. On a 10-team mock of
 * each sport's default redraft roster, MLB left 3 teams with no legal lineup (SP and RP were one bucket, so a
 * team could end with no relievers) and soccer 4 (old 4-4-2 targets; the feed's "Defender"/"Goalkeeper"… matched
 * no target, so nothing stopped a team going without a keeper). Every team must be able to start a lineup.
 */
import { describe, expect, it } from 'vitest'

import { makeAIPick } from '@/lib/mock-draft-simulator/DraftAIManager'
import { resolveFormatRosterDefaults } from '@/lib/league/roster-defaults'
import { getRedraftSportConfig } from '@/lib/redraft/sportConfig'

// Each pool is in the positions that sport's feed uses, in a rough ADP mix.
const MIX: Record<string, string[]> = {
  NFL: ['RB', 'WR', 'WR', 'RB', 'QB', 'TE', 'WR', 'RB', 'WR', 'QB', 'TE', 'K', 'DST'],
  NCAAF: ['RB', 'WR', 'QB', 'WR', 'RB', 'TE', 'WR', 'QB', 'K'],
  NBA: ['PG', 'SG', 'SF', 'PF', 'C', 'PG', 'SF', 'C', 'SG', 'PF'],
  NCAAB: ['G', 'F', 'G', 'C', 'F', 'G', 'F', 'C', 'G', 'F'],
  MLB: ['OF', 'SP', 'SS', '1B', 'OF', 'SP', '2B', '3B', 'RP', 'C', 'OF', 'SP', 'RP'],
  NHL: ['C', 'LW', 'RW', 'D', 'C', 'D', 'G', 'RW', 'LW', 'D'],
  SOCCER: ['Forward', 'Midfielder', 'Defender', 'Midfielder', 'Forward', 'Defender', 'Midfielder', 'Defender', 'Goalkeeper', 'Forward'],
}

type P = { name: string; position: string; team: string; adp: number }

async function mock(sport: string, teams = 10): Promise<P[][]> {
  const d = resolveFormatRosterDefaults({ sport, formatId: 'redraft' })
  const rounds = Object.values(d.starterSlots).reduce((a, b) => a + b, 0) + d.benchSlots
  let avail: P[] = Array.from({ length: teams * rounds * 2 }, (_, i) => ({ name: `P${i}`, position: MIX[sport][(i * 7 + (i >> 3)) % MIX[sport].length], team: 'X', adp: i + 1 }))
  const rosters: P[][] = Array.from({ length: teams }, () => [])
  for (let r = 1; r <= rounds; r++) {
    for (let k = 0; k < teams; k++) {
      const slot = r % 2 ? k : teams - 1 - k
      const pick = (await makeAIPick({ sport, managerName: 't', rosterSoFar: rosters[slot], availablePlayers: avail, round: r, overall: 0, slot, numTeams: teams, draftType: 'snake', useMeta: false })) as P
      rosters[slot].push(pick)
      avail = avail.filter((p) => p !== pick)
    }
  }
  return rosters
}

/** Can this roster fill every starter slot the lineup rules enforce? (Greedy, in the rules' slot order.) */
function fieldsLineup(sport: string, roster: P[]): boolean {
  const cfg = getRedraftSportConfig(sport as never) as { starterSlots: string[]; flexPositions?: Record<string, string[]> }
  const left = [...roster]
  for (const slot of cfg.starterSlots) {
    const accepts = [slot, ...(cfg.flexPositions?.[slot] ?? [])].map((x) => x.toUpperCase())
    const i = left.findIndex((p) => accepts.includes(p.position.toUpperCase() === 'DST' ? 'DEF' : p.position.toUpperCase()))
    if (i < 0) return false
    left.splice(i, 1)
  }
  return true
}

describe('mock draft AI opponents draft a legal lineup in every sport', () => {
  it.each(Object.keys(MIX))('%s: all 10 teams can start a full lineup', async (sport) => {
    const rosters = await mock(sport)
    expect(rosters.filter((r) => fieldsLineup(sport, r)).length).toBe(10)
  })

  it('soccer: every team takes a goalkeeper, and not three', async () => {
    for (const r of await mock('SOCCER')) {
      const keepers = r.filter((p) => p.position === 'Goalkeeper').length
      expect(keepers).toBeGreaterThanOrEqual(1)
      expect(keepers).toBeLessThanOrEqual(2)
    }
  })
})

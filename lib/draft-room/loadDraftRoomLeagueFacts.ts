import 'server-only'

/**
 * Room v2 league notes and slot salaries, read once per draft page load. Every read is one indexed
 * lookup, only for the concept that needs it, and READ-ONLY: `getGuillotineConfig` and
 * `getSalaryCapConfig` fall back to settings without writing a row.
 *
 * A failed read gives no note, never a broken room — this is decoration on the board.
 */
import { prisma } from '@/lib/prisma'
import type { LeagueConceptType } from '@/lib/league/leagueConceptOptions'
import { getGuillotineConfig } from '@/lib/guillotine/GuillotineLeagueConfig'
import { readPirateRules } from '@/lib/pirate/rules'
import { getSalaryCapConfig } from '@/lib/salary-cap/SalaryCapLeagueConfig'
import { loadRookieContractTerms } from '@/lib/salary-cap/RookieContractService'
import { countKeeperYears } from '@/lib/keeper/keeperPlayerKey'
import { NO_LEAGUE_FACTS, type DraftRoomLeagueFacts, type LeagueNote, type SlotSalary } from './leagueNote'

function positiveInt(value: unknown): number | null {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : null
}

async function readNote(leagueId: string, concept: LeagueConceptType): Promise<LeagueNote | null> {
  // The format's own rule, true of every league of the type: nothing to read.
  if (concept === 'best_ball') return { kind: 'best_ball' }
  if (concept === 'big_brother') return { kind: 'big_brother' }
  if (concept === 'guillotine' || concept === 'survivor_guillotine') {
    const config = await getGuillotineConfig(leagueId)
    const startWeek = positiveInt(config?.eliminationStartWeek)
    const perChop = positiveInt(config?.teamsPerChop)
    return startWeek && perChop ? { kind: 'guillotine', startWeek, perChop } : null
  }
  if (concept === 'pirate') {
    const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true } })
    return league ? { kind: 'pirate', protect: readPirateRules(league.settings).protectionLimit } : null
  }
  if (concept === 'salary_cap') {
    const cap = positiveInt((await getSalaryCapConfig(leagueId))?.startupCap)
    return cap ? { kind: 'salary_cap', cap } : null
  }
  if (concept === 'zombie') {
    const row = await prisma.zombieLeague.findUnique({
      where: { leagueId },
      select: { universe: { select: { name: true } }, level: { select: { name: true, tierLabel: true } } },
    })
    const universe = row?.universe?.name?.trim() || null
    const level = row?.level?.tierLabel?.trim() || row?.level?.name?.trim() || null
    return universe || level ? { kind: 'zombie', universe, level } : null
  }
  if (concept === 'tournament') {
    const row = await prisma.tournamentLeague.findUnique({
      where: { leagueId },
      select: { conference: { select: { name: true } }, round: { select: { roundLabel: true } } },
    })
    const conference = row?.conference?.name?.trim() || null
    const round = row?.round?.roundLabel?.trim() || null
    return conference || round ? { kind: 'tournament', conference, round } : null
  }
  return null
}

/**
 * A snake salary-cap draft's slot salaries. Gated exactly as `submitPick` gates
 * `assignRookieContract` (a cap config whose startup draft is snake), so the board shows a salary
 * only where a pick is signed to one, and through the same `termsFor`.
 */
async function readSlotSalaries(leagueId: string, totalSlots: number, rounds: number, rookieDraft: boolean): Promise<Record<number, SlotSalary> | null> {
  if (totalSlots <= 0) return null
  const terms = await loadRookieContractTerms(leagueId, rounds, rookieDraft)
  if (!terms || (!rookieDraft && terms.startupDraftType !== 'snake')) return null
  const out: Record<number, SlotSalary> = {}
  for (let overall = 1; overall <= totalSlots; overall++) out[overall] = terms.termsFor(overall)
  return out
}

/**
 * A stage 2/3 season tournament seats each pool by its previous-stage seed. The frozen manifest
 * lists members in seat order and `loadSeasonDraftContext` maps them to roster ids in that order;
 * stage 1 has no seeds. The loader verifies the manifest's checksum and throws on any mismatch —
 * which here means no seeds, never a guess.
 */
async function readSeeds(leagueId: string): Promise<Record<string, number> | null> {
  const { loadSeasonDraftContext } = await import('@/lib/tournament/seasonDraftRuntime')
  const context = await loadSeasonDraftContext(leagueId)
  if (!context || context.stage === 1) return null
  const out: Record<string, number> = {}
  context.pool.members.forEach((member, i) => {
    const rosterId = context.rosterIds[i]
    if (rosterId && typeof member.previousSeed === 'number' && member.previousSeed > 0) out[rosterId] = member.previousSeed
  })
  return Object.keys(out).length ? out : null
}

/**
 * A kept player's year as a keeper, counted from the league's locked keeper records — the count the
 * eligibility engine's max-years rule uses (`countKeeperYears`), never `KeeperRecord.yearsKept`,
 * which is written as a constant 1. Only players kept 2+ seasons are returned.
 */
async function readKeeperYears(leagueId: string): Promise<Record<string, number> | null> {
  const locked = await prisma.keeperRecord.findMany({
    where: { leagueId, status: 'locked' },
    select: { playerId: true, playerName: true, position: true },
  })
  if (locked.length === 0) return null
  const out: Record<string, number> = {}
  for (const [key, years] of countKeeperYears(locked)) if (years >= 2) out[key] = years
  return Object.keys(out).length ? out : null
}

export async function loadDraftRoomLeagueFacts(input: {
  leagueId: string
  concept: LeagueConceptType
  draftType: string
  rounds: number
  teamCount: number
  rookieDraft?: boolean
}): Promise<DraftRoomLeagueFacts> {
  const totalSlots = Math.max(0, Math.floor(input.rounds) * Math.floor(input.teamCount))
  const [note, slotSalaryByOverall, seedByRosterId, keeperYearsByPlayer] = await Promise.all([
    readNote(input.leagueId, input.concept).catch(() => null),
    // No concept gate: `submitPick` signs a contract for ANY league with a snake cap config.
    input.draftType === 'auction'
      ? Promise.resolve(null)
      : readSlotSalaries(input.leagueId, totalSlots, input.rounds, input.rookieDraft === true).catch(() => null),
    input.concept === 'tournament' ? readSeeds(input.leagueId).catch(() => null) : Promise.resolve(null),
    // Keepers are locked in keeper leagues; any league with locked records shows their year.
    readKeeperYears(input.leagueId).catch(() => null),
  ])
  if (!note && !slotSalaryByOverall && !seedByRosterId && !keeperYearsByPlayer) return NO_LEAGUE_FACTS
  return { note, slotSalaryByOverall, seedByRosterId, keeperYearsByPlayer }
}

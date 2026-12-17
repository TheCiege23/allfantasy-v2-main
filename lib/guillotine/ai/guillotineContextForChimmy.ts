/**
 * Chimmy's short context for a Guilly league: the rules, who has been chopped, and where the asker stands. The war
 * room block (lib/guillotine-war-room/guillotineChimmyGrounding.ts) adds the deeper team facts for a league that
 * plays here. Deterministic data only; Chimmy never decides eliminations or chop outcomes.
 *
 * 🛑 TWO GAPS (Guilly audit, 2026-12-15).
 *   - The week came from `matchupFact`, which a Guilly league (no matchups) never writes, so every answer was about
 *     week 1. It is now the week being played (../guillotineCurrentWeek.ts), with the live danger tiers the war
 *     room reads, so the two blocks cannot give different numbers.
 *   - Only `guillotineMode` counted, so an imported Guilly league got nothing and Chimmy answered as if it were a
 *     head-to-head league with playoffs. It now gets its own short block: the provider runs the chop, and who is out
 *     is what the provider's scores show, or "not known".
 */

import { prisma } from '@/lib/prisma'
import { isGuillotineLeague } from '@/lib/core-app/teamElimination'
import { platformLabel } from '@/lib/core-app/platformLinks'
import { resolveWriteAuthority } from '@/lib/league/write-authority'
import { getGuillotineConfig } from '../GuillotineLeagueConfig'
import { getLiveDangerTiers } from '../chopWatchLoad'
import { readEliminatedTeams } from '../eliminatedTeams'
import { findViewerRosterId, resolveGuillotineLiveWeek } from '../guillotineCurrentWeek'
import { readGuillotineBestBall } from '../guillotineBestBall'
import { tiebreakLabel } from '../guillotineRules'
import { resolveRosterDisplayNames } from '../rosterDisplayNames'
import { readGuillotineMode } from '../wipeout'

const HEADER = '[GUILLY MODE CONTEXT — explanation only; you never decide eliminations or chop outcomes.]'
const CHOP_RULES = 'The lowest team is chopped each chop week and its players go to the teams left. There are no playoffs and no head-to-head record: the last team standing wins.'
const WIPEOUT_RULES = 'Wipeout: nobody leaves the league. The lowest teams lose every player to waivers each chop week and rebuild, and the most points over the season wins. There are no playoffs and no head-to-head record.'
const FACTS_ONLY = 'Always use the facts here; never invent chop outcomes.'

export async function buildGuillotineContextForChimmy(leagueId: string, userId: string): Promise<string> {
  try {
    const league = await prisma.league.findUnique({
      where: { id: leagueId },
      select: { guillotineMode: true, leagueVariant: true, leagueType: true, settings: true, sport: true, platform: true },
    })
    if (!league || !isGuillotineLeague(league)) return ''
    const lines = resolveWriteAuthority(league) === 'NATIVE'
      ? await nativeLines(leagueId, userId, league)
      : await importedLines(leagueId, userId, league)
    const rules = readGuillotineMode(league.settings) === 'wipeout' ? WIPEOUT_RULES : CHOP_RULES
    return lines.length ? [HEADER, ...lines, rules, FACTS_ONLY].join('\n') : ''
  } catch {
    return ''
  }
}

async function nativeLines(leagueId: string, userId: string, league: { sport: unknown; settings: unknown }): Promise<string[]> {
  const config = await getGuillotineConfig(leagueId)
  if (!config) return []
  const [week, myRosterId, chopped] = await Promise.all([
    resolveGuillotineLiveWeek(leagueId, config),
    findViewerRosterId(leagueId, userId),
    prisma.guillotineRosterState.findMany({
      where: { leagueId, choppedAt: { not: null } },
      orderBy: { choppedInPeriod: 'desc' },
      select: { rosterId: true, choppedInPeriod: true },
    }),
  ])
  const [{ rows, live }, names] = await Promise.all([
    getLiveDangerTiers({ leagueId, weekOrPeriod: week }),
    resolveRosterDisplayNames(leagueId, chopped.map((c) => c.rosterId)),
  ])
  const gone = new Set(chopped.map((c) => c.rosterId))
  const alive = rows.filter((r) => !gone.has(r.rosterId))
  const mine = alive.find((r) => r.rosterId === myRosterId)
  const myChop = chopped.find((c) => c.rosterId === myRosterId)
  const chopLabel = (c: (typeof chopped)[number]) => `${names.get(c.rosterId) ?? 'a team'}${c.choppedInPeriod != null ? ` (week ${c.choppedInPeriod})` : ''}`
  const firstTie = config.tiebreakerOrder?.[0]
  return [
    `League: Guilly, played on AllFantasy. Sport: ${String(league.sport)}. Week: ${week}. Chops start week ${config.eliminationStartWeek}; ${config.teamsPerChop} per chop.`,
    firstTie ? `First tiebreak rule: ${tiebreakLabel(firstTie)}.` : '',
    readGuillotineBestBall(league.settings) ? 'Best ball: lineups set themselves, so never tell anyone to set or check a lineup.' : '',
    alive.length ? `Teams still in: ${alive.length}.` : '',
    chopped.length
      ? `Chopped so far, latest first: ${chopped.map(chopLabel).join(', ')}.`
      : readGuillotineMode(league.settings) === 'wipeout' ? '' : 'Nobody has been chopped yet.',
    myChop ? `The asker's team has been chopped${myChop.choppedInPeriod != null ? ` (week ${myChop.choppedInPeriod})` : ''}. It sets no lineup and makes no claims; do not give it lineup or bidding advice.` : '',
    mine ? `The asker's team is in the ${mine.tier.replace('_', ' ')} tier, ${mine.pointsFromChopZone.toFixed(1)} points from the chop${live ? ' in this week’s live scores' : ' by the last scored week'}.` : '',
  ].filter(Boolean)
}

async function importedLines(leagueId: string, userId: string, league: { sport: unknown; platform: string | null }): Promise<string[]> {
  const host = platformLabel(league.platform)
  const [teams, gone] = await Promise.all([
    prisma.leagueTeam.findMany({ where: { leagueId }, select: { id: true, teamName: true, ownerName: true, claimedByUserId: true } }),
    readEliminatedTeams(leagueId),
  ])
  const out = teams.filter((t) => gone.teamIds?.has(t.id))
  const mine = teams.find((t) => t.claimedByUserId === userId)
  const known = gone.eligibilityKnown !== false
  return [
    `League: Guilly, played on ${host}. Sport: ${String(league.sport)}. ${host} runs the chop and the waivers; AllFantasy only reads the results.`,
    out.length ? `Chopped so far: ${out.map((t) => t.teamName?.trim() || t.ownerName?.trim() || 'a team').join(', ')}.` : '',
    known
      ? `Teams still in: ${teams.length - out.length} of ${teams.length}.`
      : `Who ${out.length ? 'else ' : ''}is out is not known from ${host}'s data. Say so if asked; do not guess.`,
    mine && out.includes(mine) ? "The asker's team has been chopped. Do not give it lineup or bidding advice." : '',
    mine && known && !out.includes(mine) ? "The asker's team is still in." : '',
  ].filter(Boolean)
}

import { getDecryptedAuth } from '@/lib/league-sync-core'
import type { EspnImportPayload, EspnImportTeam } from '@/lib/league-import/adapters/espn/types'
import { buildEspnMemberDirectory, resolveEspnOwners, resolveEspnCommissionerTeamIds,
  resolveEspnViewerTeamId, parseEspnSettings, parseEspnScheduleForTest,
  EspnImportConnectionError, EspnImportLeagueNotFoundError, type EspnFetchOptions } from './EspnLeagueFetchService'
import { parseEspnDailySource } from './EspnDailySource'
import { fetchEspnDailyWebConfig, readEspnDailyCalendar } from './espnDailyWebConfig'
import { parseEspnCategoryCalendar } from './espnCategoryCalendar'
import { readEspnCategoryPlayoff } from './espnCategoryPlayoff'
import { readEspnCategoryPitchingQualification } from './espnCategoryPitching'
import { resolveEspnViewerTeamWithCode } from './espnTeamCode'
import { EspnApiResponseError, assertEspnLeagueObject, buildEspnCookieHeader, fetchEspnLeagueJson } from './espnFantasyClient'

// Evidence: contracts/espn/ENDPOINTS.yaml and fantasy-league.MLB.2026 fixture.
export const ESPN_MLB_SLOTS: Record<number, string> = {
  0:'C',1:'1B',2:'2B',3:'3B',4:'SS',5:'OF',6:'MI',7:'CI',8:'LF',9:'CF',10:'RF',11:'DH',
  12:'UTIL',13:'P',14:'SP',15:'RP',16:'BE',17:'IR',19:'IF',
}
export const ESPN_MLB_POSITIONS: Record<number, string> = {
  1:'SP',2:'C',3:'1B',4:'2B',5:'3B',6:'SS',7:'LF',8:'CF',9:'RF',10:'DH',11:'RP',
}
const TEAMS: Record<number, string> = {0:'FA',1:'BAL',2:'BOS',3:'LAA',4:'CWS',5:'CLE',6:'DET',7:'KC',8:'MIL',9:'MIN',10:'NYY',11:'ATH',12:'SEA',13:'TEX',14:'TOR',15:'ATL',16:'CHC',17:'CIN',18:'HOU',19:'LAD',20:'WSH',21:'NYM',22:'PHI',23:'PIT',24:'STL',25:'SD',26:'SF',27:'COL',28:'MIA',29:'ARI',30:'TB'}
const num = (v: unknown, fallback = 0): number => typeof v === 'number' && Number.isFinite(v) ? v : fallback

const NBA_SLOTS: Record<number, string> = {
  0: 'PG', 1: 'SG', 2: 'SF', 3: 'PF', 4: 'C', 5: 'G', 6: 'F', 7: 'SG/SF', 8: 'G/F', 9: 'PF/C', 10: 'F/C', 11: 'UTIL', 12: 'BE', 13: 'IR',
}
const NHL_SLOTS: Record<number, string> = {
  0: 'C', 1: 'LW', 2: 'RW', 3: 'F', 4: 'D', 5: 'G', 6: 'UTIL', 7: 'BE', 8: 'IR', 10: 'SK',
}
const DAILY_ROSTERS = {
  MLB: { slots: ESPN_MLB_SLOTS, positions: ESPN_MLB_POSITIONS, bench: 16, injured: 17 },
  NBA: { slots: NBA_SLOTS, positions: { 1: 'PG', 2: 'SG', 3: 'SF', 4: 'PF', 5: 'C' } as Record<number, string>, bench: 12, injured: 13 },
  NHL: { slots: NHL_SLOTS, positions: { 1: 'C', 2: 'LW', 3: 'RW', 4: 'D', 5: 'G' } as Record<number, string>, bench: 7, injured: 8 },
}

export function parseEspnDailyPayload(raw: any, sourceInput: string, swid: string | null = null, constants: Record<string, unknown> | null = null): EspnImportPayload {
  const { leagueId, season, hostSeason, sport, seasonOffset } = parseEspnDailySource(sourceInput)
  const { slots, positions, bench, injured } = DAILY_ROSTERS[sport]
  const calendar = readEspnDailyCalendar(constants, raw)
  const proTeams = new Map<number, string>()
  if (Array.isArray(constants?.proTeams)) for (const team of constants.proTeams) {
    if (Number.isSafeInteger(team?.id) && typeof team?.abbrev === 'string') proTeams.set(team.id, team.abbrev.toUpperCase())
  }
  if (Number(raw?.seasonId) !== hostSeason || String(raw?.id) !== leagueId || !Array.isArray(raw?.teams))
    throw new EspnImportLeagueNotFoundError('ESPN returned a different league or season.')
  const settings = parseEspnSettings(raw)
  if (settings) {
    settings.lineupSlotCounts = settings.lineupSlotCounts.map(s => ({ ...s, slot: slots[s.slotId] ?? `SLOT_${s.slotId}` }))
    const categoryPlayoff = readEspnCategoryPlayoff(raw)
    const categoryPitchingQualification = sport === 'MLB' ? readEspnCategoryPitchingQualification(raw) : null
    settings.raw = { ...settings.raw,
      ...(raw.status?.isPlayoffMatchupEdited === true ? { playoffMatchupsEdited: true } : {}),
      ...(categoryPlayoff ? { categoryPlayoff: { ...categoryPlayoff, season } } : {}), ...(categoryPitchingQualification ? { categoryPitchingQualification } : {}),
      ...(calendar.length ? { categoryCalendar: calendar, firstMatchupPeriod: calendar[0]!.week } : {}) }
  }
  const members = buildEspnMemberDirectory(raw.members)
  const teams: EspnImportTeam[] = raw.teams.map((t: any) => {
    const ids: string[] = [], starters: string[] = [], reserve: string[] = []
    const playerMap: EspnImportTeam['playerMap'] = {}
    const starterSlotById: Record<string, string> = {}
    for (const entry of t.roster?.entries ?? []) {
      const p = entry.playerPoolEntry?.player
      if (p?.id == null) throw new Error(`ESPN ${sport} roster entry has no player identity.`)
      const id = String(p.id)
      ids.push(id)
      const slot = slots[entry.lineupSlotId]
      if (entry.lineupSlotId === injured) reserve.push(id)
      else if (entry.lineupSlotId !== bench && slot) {
        starters.push(id)
        starterSlotById[id] = slot
      }
      const eligibleSlots = Array.isArray(p.eligibleSlots) ? p.eligibleSlots.flatMap((value: unknown) =>
        typeof value === 'number' && slots[value] ? [slots[value]] : []) : []
      playerMap[id] = { ...(eligibleSlots.length ? { eligibleSlots } : {}), name: p.fullName ?? `${p.firstName ?? ''} ${p.lastName ?? ''}`.trim(),
        position: positions[p.defaultPositionId] ?? 'UNKNOWN',
        team: proTeams.get(p.proTeamId) ?? (sport === 'MLB' ? TEAMS[p.proTeamId] : undefined) ?? 'UNKNOWN' }
    }
    const record = t.record?.overall ?? {}
    return { teamId: String(t.id), ...resolveEspnOwners(t, members),
      teamName: t.name || `${t.location ?? ''} ${t.nickname ?? ''}`.trim() || `Team ${t.id}`,
      logoUrl: t.logo ?? null, wins: num(record.wins), losses: num(record.losses), ties: num(record.ties),
      rank: t.rankCalculatedFinal ?? t.playoffSeed ?? null, pointsFor: num(record.pointsFor), pointsAgainst: record.pointsAgainst ?? null,
      divisionId: t.divisionId == null ? null : String(t.divisionId),
      faabRemaining: settings?.acquisitionBudget == null ? null : Math.max(0, settings.acquisitionBudget - num(t.transactionCounter?.acquisitionBudgetSpent)),
      waiverPriority: t.waiverRank ?? null, rosterPlayerIds: ids, starterPlayerIds: starters, reservePlayerIds: reserve, starterSlotById, playerMap,
      ...(t.valuesByStat && typeof t.valuesByStat === 'object' ? { seasonCategoryTotals: Object.fromEntries(Object.entries(t.valuesByStat)
        .filter((entry): entry is [string, number] => /^\d{1,4}$/.test(entry[0]) && typeof entry[1] === 'number' && Number.isFinite(entry[1]))) } : {}) }
  })
  if (!teams.length) throw new EspnImportLeagueNotFoundError(`No ESPN ${sport} teams were available.`)
  const players = Object.assign({}, ...teams.map(t => t.playerMap)) as EspnImportTeam['playerMap']
  const draftPicks = (raw.draftDetail?.picks ?? []).map((p: any) => ({
    round: num(p.roundId), pickNumber: num(p.roundPickNumber), overallPickNumber: num(p.overallPickNumber),
    teamId: String(p.teamId), playerId: String(p.playerId), playerName: players[String(p.playerId)]?.name ?? null,
    position: players[String(p.playerId)]?.position ?? null, team: players[String(p.playerId)]?.team ?? null,
    sourceDraftId: `${sport}:${leagueId}:${season}`, bidAmount: p.bidAmount ?? null, isKeeper: Boolean(p.keeper),
  }))
  const currentWeek = raw.status?.currentMatchupPeriod ?? null
  return { sourceInput, league: { leagueId: `${sport}:${leagueId}`, name: raw.settings?.name ?? `ESPN ${sport} ${leagueId}`,
    sport, season, size: raw.settings?.size ?? teams.length, currentWeek,
    isFinished: raw.status?.isActive === false || (num(raw.status?.finalScoringPeriod) > 0 && num(raw.scoringPeriodId) > num(raw.status.finalScoringPeriod)),
    playoffTeamCount: settings?.playoffTeamCount ?? null, regularSeasonLength: settings?.regularSeasonMatchupCount ?? null },
    settings, teams, schedule: parseEspnScheduleForTest(raw, season, currentWeek), draftPicks,
    transactions: [], transactionsFetched: false, draftFetched: raw.draftDetail != null,
    previousSeasons: (Array.isArray(raw.status?.previousSeasons) ? raw.status.previousSeasons : [])
      .filter((year: unknown): year is number => Number.isInteger(year) && Number(year) >= 2010 + seasonOffset && Number(year) < hostSeason)
      .map((year: number) => ({ season: String(year - seasonOffset), sourceLeagueId: `${sport}:${leagueId}` })),
    viewerTeamId: resolveEspnViewerTeamId(raw, swid), commissionerTeamIds: resolveEspnCommissionerTeamIds(raw) }
}

export const parseEspnMlbPayload = parseEspnDailyPayload

export async function fetchEspnDailyLeagueForImport(userId: string, input: string, options: EspnFetchOptions = {}, includeCalendar = true): Promise<EspnImportPayload> {
  const source = parseEspnDailySource(input)
  const { leagueId, season, hostSeason, game, sport } = source
  const auth = await getDecryptedAuth(userId, 'espn')
  const cookieHeader = buildEspnCookieHeader({ swid: auth?.espnSwid ?? null, espnS2: auth?.espnS2 ?? null })
  // Exactly the captured view combination; no unverified activity/history fan-out.
  let raw: unknown
  try {
    raw = await fetchEspnLeagueJson(
      { game, season: hostSeason, leagueId, views: ['mTeam', 'mRoster', 'mSettings', 'mMatchup', 'mDraftDetail'] },
      { cookieHeader, userAgent: null },
    )
    assertEspnLeagueObject(raw)
  } catch (error) {
    if (error instanceof EspnApiResponseError) {
      if (error.status === 401 || error.status === 403)
        throw new EspnImportConnectionError('Connect or reconnect ESPN in Settings > Connected Accounts using a desktop browser to import this private league.')
      if (error.status === 404) throw new EspnImportLeagueNotFoundError(`ESPN ${sport} league was not found for ${season}.`)
    }
    throw error
  }
  let payload = parseEspnDailyPayload(raw, input, auth?.espnSwid ?? null)
  if (includeCalendar && !payload.league.isFinished && payload.settings && /ROTO|CATEGOR|H2H_POINTS/i.test(payload.settings.scoringType ?? '')) {
    const constants = await fetchEspnDailyWebConfig(source)
    if (constants) payload = parseEspnDailyPayload(raw, input, auth?.espnSwid ?? null, constants)
  }
  if (includeCalendar && !payload.league.isFinished && payload.settings && !payload.settings.raw.categoryCalendar && /ROTO|CATEGOR|H2H_POINTS/i.test(payload.settings.scoringType ?? '')) {
    const schedule = await fetchEspnLeagueJson({ game, season: hostSeason, leagueId, views: ['proTeamSchedules_wl'] },
      { cookieHeader, userAgent: null }).catch(() => null)
    const dates = parseEspnCategoryCalendar(schedule, raw)
    if (dates.length) payload.settings.raw = { ...payload.settings.raw, categoryCalendar: dates }
  }
  // Same order as NFL: the SWID cookie, then the phone-friendly team code (`espnTeamCode.ts`).
  const viewer = resolveEspnViewerTeamWithCode({ raw, swidTeamId: payload.viewerTeamId ?? null, userId, espnLeagueId: leagueId })
  payload.viewerTeamId = viewer.teamId
  payload.viewerTeamProof = viewer.proof
  payload.viewerEspnConnected = cookieHeader !== null
  payload.previousSeasons = options.includePreviousSeasons === false ? [] : payload.previousSeasons.filter(p=>Number(p.season)>=(options.minSeason ?? 2010)).sort((a,b)=>Number(b.season)-Number(a.season)).slice(0,options.maxPreviousSeasons ?? 6)
  return payload
}

export const fetchEspnMlbLeagueForImport = fetchEspnDailyLeagueForImport

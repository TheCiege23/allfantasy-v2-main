import { espnAllPlayEliminationSize, espnKnockoutWeek } from './espnKnockoutWeek'
import { prisma } from '@/lib/prisma'
import { isNativePlatform } from '@/lib/dashboard/platform-label'
import { CONSOLATION_ROUND_OFFSET, playoffRoundWeeks, readChampionshipLength } from '@/lib/playoff-runtime/playoffRoundWeeks'
import { readPlayoffSeriesLengths } from '@/lib/playoff-runtime/playoffSeries'
import { currentSleeperWeek, sleeperRailFeed } from './sleeperRailFeed'
import { storedFantraxPeriod } from '@/lib/league-import/fantrax/fantraxSeasonCalendar'
import { commissionerRemoval, bracket, seasonRecord, scoreCutoff, formatOf, out, progress, record, sleeperBracket, survivor, tournament, weekText, type Game, type Progress } from './leagueProgress'

async function leaguesFor(userId: string, ids: string[]) {
  return prisma.league.findMany({
    where: { id: { in: ids }, OR: [
      { teams: { some: { claimedByUserId: userId } } },
      { redraftSeasons: { some: { rosters: { some: { OR: [{ ownerId: userId }, { managerUserId: userId }] } } } } },
      { userId, platform: 'yahoo' },
      { survivorPlayers: { some: { userId } } },
      { rosters: { some: { OR: [{ platformUserId: userId }, { managerUserId: userId }] } } },
    ] },
    select: {
      id: true, userId: true, status: true, season: true, platform: true, platformLeagueId: true, sport: true, settings: true,
      leagueType: true, leagueVariant: true, guillotineMode: true, bestBallMode: true, isDynasty: true,
      playoffWeeksPerRound: true, bigBrotherConfig: { select: { id: true } },
      survivorConfig: { select: { id: true } }, zombieConfig: { select: { id: true } },
      survivorPlayers: { where: { userId }, select: { playerState: true, eliminatedWeek: true, hasImmunityThisWeek: true, redraftRosterId: true } },
      teams: { where: { claimedByUserId: userId }, select: { id: true, externalId: true, platformUserId: true, teamName: true, wins: true, losses: true, ties: true, eliminatedAt: true } },
      seasons: { where: { championTeam: { claimedByUserId: userId } }, select: { season: true, championTeamId: true } },
      rosters: { where: { OR: [{ platformUserId: userId }, { managerUserId: userId }] }, select: { id: true, redraftRosterId: true } },
      redraftSeasons: { orderBy: [{ season: 'desc' }, { createdAt: 'desc' }], take: 1, select: {
        season: true, status: true, currentWeek: true, playoffStartWeek: true,
        rosters: { where: { OR: [{ ownerId: userId }, { managerUserId: userId }] }, select: { id: true, isEliminated: true } },
        schedule: { where: { isMedianMatchup: false, OR: [{homeRoster: {ownerId: userId}}, {awayRoster: {ownerId: userId}}] },
          select: { week: true, type: true, status: true, homeRosterId: true, awayRosterId: true } },
        playoffRounds: { select: { roundNumber: true, matchups: { select: {
          homeRosterId: true, awayRosterId: true, status: true, metadata: true, winnerRosterId: true,
        } } } },
      } },
    },
  })
}
type League = Awaited<ReturnType<typeof leaguesFor>>[number]

/**
 * The week a league played elsewhere is in. `current_week` is the week of the last sync and stands still when syncing
 * does, so a Fantrax league is read by its own dates, as the league page's header is.
 */
const hostWeek = (l: League) => storedFantraxPeriod(l, l.season) ?? Number(record(l.settings).current_week)

function nativeBracket(l: League, roster: string, format: string) {
  const season = l.redraftSeasons[0]
  if (!season || !season.playoffRounds.length || season.currentWeek < season.playoffStartWeek) return null
  const games: Game[] = []
  let current = 0
  for (const bowl of [false, true]) {
    const rounds = season.playoffRounds.filter(r => (r.roundNumber > CONSOLATION_ROUND_OFFSET) === bowl)
    const offset = bowl ? CONSOLATION_ROUND_OFFSET : 0
    const final = Math.max(0, ...rounds.map(r => r.roundNumber - offset))
    for (const r of rounds) {
      const round = r.roundNumber - offset
      const weeks = playoffRoundWeeks({ playoffStartWeek: season.playoffStartWeek, roundNumber: round,
        weeksPerRound: l.playoffWeeksPerRound, finalRoundNumber: final,
        championshipLength: readChampionshipLength(l.settings), seriesLengths: readPlayoffSeriesLengths(l.settings) })
      if (weeks[0] <= season.currentWeek) current = Math.max(current, round)
      for (const m of r.matchups) {
        if (m.status === 'cancelled') continue
        const third = String(record(m.metadata).bracketType).includes('third')
        games.push({ round, home: m.homeRosterId, away: m.awayRosterId, bowl,
          title: !third && round === final, placement: third ? 3 : undefined,
          winner: m.status === 'final' ? m.winnerRosterId : null, bye: m.status === 'bye', active: m.status === 'active' })
      }
    }
  }
  return bracket(format, roster, games, current)
}

async function imported(l: League, format: string, now: ReturnType<typeof currentSleeperWeek>, saved: Record<string, unknown>, history: History[]) {
  if (l.teams.length !== 1) return null
  const team = l.teams[0]
  if (team.eliminatedAt) return out(format)
  if (l.platform.toLowerCase() !== 'sleeper' || !['NFL','NBA'].includes(l.sport)) return null
  const path = 'league/' + l.platformLeagueId
  if (l.status === 'pre_draft') {
    const phase = record(await sleeperRailFeed(path, 300_000).catch(() => null))
    if (phase.missing === true) {
      const [drafts, users] = await Promise.all(['drafts', 'users'].map(resource =>
        sleeperRailFeed(path + '/' + resource, 300_000).catch(() => null)))
      if (team.platformUserId && Array.isArray(users) && users.some(u => u?.user_id === team.platformUserId) &&
          Array.isArray(drafts) && drafts.length === 1 && drafts[0]?.league_id === l.platformLeagueId &&
          Number(drafts[0].season) === l.season && drafts[0].status === 'pre_draft') {
        return progress(format, 'Pre-Draft', 'active', 'Sleeper draft and membership verified. League feed unavailable.')
      }
      return progress(format, 'Unavailable', 'active', 'League not found on Sleeper')
    }
    if (Number(phase.season) !== l.season) return null
    if (phase.status === 'pre_draft') return progress(format, 'Pre-Draft', 'active')
    if (phase.status === 'drafting') return progress(format, 'Drafting', 'active')
  }
  if (!now || now.season !== l.season) return null
  if (['guillotine','survivor_guillotine','survivor'].includes(format)) {
    const rosters = await sleeperRailFeed(path + '/rosters', 180_000).catch(() => null)
    const mine = Array.isArray(rosters) ? rosters.find(r => String(r?.roster_id) === team.externalId) : null
    const week = Number(mine?.settings?.eliminated)
    if (Number.isInteger(week) && week > 0 && week <= now.week) return out(format, weekText(week))
    if (!mine || week || l.status === 'pre_draft') return null
    if (Array.isArray(mine.players) && mine.players.length > 0)
      return progress(format, format === 'survivor' ? 'Rostered' : 'Still Alive', 'active')
    const empty = mine.players === null || (Array.isArray(mine.players) && mine.players.length === 0)
    if (l.status !== 'in_season' || !empty || !Array.isArray(mine.starters) ||
        mine.starters.some((id: string) => id && id !== '0')) return null
    const cut = scoreCutoff(history.filter(r => r.leagueId === l.platformLeagueId && r.seasonYear === l.season), team.externalId, now.week)
    if (!cut) return null
    if (format !== 'survivor' && cut.lowest) return out(format, weekText(cut.last))
    if (team.platformUserId && mine.owner_id === team.platformUserId) {
      const [games, actions] = await Promise.all(['matchups', 'transactions'].map(resource =>
        sleeperRailFeed(path + '/' + resource + '/' + cut.last, 300_000).catch(() => null)))
      if (commissionerRemoval(games, actions, team.externalId, team.platformUserId, cut.last)) {
        return format === 'survivor' ? progress(format, 'Removed', 'out', weekText(cut.last))
          : out(format, weekText(cut.last))
      }
    }
    return progress(format, 'Empty Roster', 'active', 'Last scored in Week ' + cut.last)
  }
  if (format === 'big_brother') return null
  const local = record(l.settings)
  const settings = [local, record(local.settings), record(local.rawSettings)]
    .find(v => v.playoff_start_week != null || v.playoff_week_start != null || v.playoffWeekStart != null)
  let start = Number(settings?.playoff_start_week ?? settings?.playoff_week_start ?? settings?.playoffWeekStart ?? saved.playoffWeekStart)
  let roundType = Number(settings?.playoff_round_type ?? settings?.playoffRoundType ?? local.playoff_round_type)
  if (!Number.isFinite(start)) {
    const info = record(await sleeperRailFeed(path, 900_000).catch(() => null))
    if (Number(info.season) !== now.season) return null
    start = Number(record(info.settings).playoff_week_start)
    roundType = Number(record(info.settings).playoff_round_type)
  }
  if (!(start > 0 && now.week >= start)) {
    if (l.sport !== 'NBA' || l.status !== 'in_season') return null
    const games = await sleeperRailFeed(path + '/matchups/' + now.week, 180_000).catch(() => null)
    return Array.isArray(games) && games.some(g => String(g?.roster_id) === team.externalId && g.matchup_id != null)
      ? progress(format, 'Week ' + now.week, 'active') : null
  }
  const round = 1 + Math.floor((now.week - start) / (roundType === 2 ? 2 : 1))
  // The import can predate a reseed. Use it only to pick which live bracket to request first.
  const bowlFirst = !!sleeperBracket(format, team.externalId, saved.losersBracket, true, round)
  for (const bowl of [bowlFirst, !bowlFirst]) {
    const games = await sleeperRailFeed(path + (bowl ? '/losers_bracket' : '/winners_bracket'), 180_000).catch(() => null)
    const status = sleeperBracket(format, team.externalId, games, bowl, round)
    if (status) return status
  }
  return null
}

type History = { leagueId: string; seasonYear: number; week: number; rosterId: string; pointsFor: number }

export async function loadLeagueProgress(userId: string, ids: string[]) {
  const [leagues, entries] = await Promise.all([
    leaguesFor(userId, ids),
    prisma.tournamentLeagueParticipant.findMany({
      where: { userId, league: { leagueId: { in: ids } } },
      select: { advancementStatus: true, league: { select: { leagueId: true, round: { select: { roundNumber: true, status: true } } } } },
    }),
  ])
  const results = new Map<string, Progress>()
  // Exile Islands use the parent Survivor membership, without a separate team claim.
  const unmatched = ids.filter(id => !leagues.some(l => l.id === id))
  if (unmatched.length) {
    const islands = await prisma.survivorExileLeague.findMany({
      where: { exileLeagueId: { in: unmatched } }, select: { mainLeagueId: true, exileLeagueId: true },
    })
    if (islands.length) {
      const players = await prisma.survivorPlayer.findMany({
        where: { leagueId: { in: islands.map(row => row.mainLeagueId) }, OR: [{ userId }, { playerState: 'exile' }] },
        select: { leagueId: true, userId: true, playerState: true, tokenBalance: true },
      })
      for (const island of islands) {
        const group = players.filter(p => p.leagueId === island.mainLeagueId)
        const viewer = group.find(p => p.userId === userId)
        if (!viewer || !island.exileLeagueId) continue
        const count = group.filter(p => p.playerState === 'exile').length
        results.set(island.exileLeagueId, viewer.playerState === 'exile'
          ? progress('survivor', 'In Exile', 'playing', String(viewer.tokenBalance) + ' tokens')
          : progress('survivor', count ? count + ' on Island' : 'Island Empty', 'active'))
      }
    }
  }
  const multiple = leagues.filter(l => l.platform.toLowerCase() === 'sleeper' && l.teams.length > 1)
  if (multiple.length) {
    const profile = await prisma.userProfile.findUnique({ where: { userId }, select: { sleeperUserId: true } })
    const owner = profile?.sleeperUserId
    if (owner) await Promise.all(multiple.map(async l => {
      const rows = await sleeperRailFeed('league/' + l.platformLeagueId + '/rosters', 180_000).catch(() => null)
      if (!Array.isArray(rows)) return
      const owned = l.teams.filter(t => rows.some(r => String(r?.roster_id) === t.externalId && r.owner_id === owner))
      if (owned.length === 1) l.teams = owned
    }))
  }
  const sleeperIds = leagues.filter(l => l.teams.length === 1 && l.platform.toLowerCase() === 'sleeper').map(l => l.id)
  // Read only the bracket, not the large embedded matchup histories.
  const stored = sleeperIds.length ? await prisma.$queryRaw<Array<{
    leagueId: string; season: number; platformLeagueId: string; ps: unknown
  }>>`SELECT "leagueId", season, "platformLeagueId", metadata->'playoffStructure' AS ps
      FROM league_dynasty_seasons WHERE provider = 'sleeper' AND "leagueId" = ANY(${sleeperIds}::text[])`
    .catch(() => []) : []
  const native = leagues.filter(l => isNativePlatform(l.platform))
  const byFormat = (...formats: string[]) => native.filter(l => formats.includes(formatOf(l))).map(l => l.id)
  const bb = byFormat('big_brother')
  const chops = byFormat('guillotine', 'survivor_guillotine')
  const zombies = byFormat('zombie')
  const fixtureKeys = leagues.flatMap(l => {
    const week = hostWeek(l)
    if (isNativePlatform(l.platform) || l.teams.length !== 1 || !Number.isInteger(week) || week < 1) return []
    return [{ leagueId: l.platformLeagueId, seasonYear: l.season, week, rosterId: l.teams[0].externalId }]
  })
  const espn = leagues.filter(l => l.platform.toLowerCase() === 'espn' && l.teams.length === 1)
  const fields = leagues.filter(l => l.platform.toLowerCase() === 'sleeper' && l.status === 'in_season' &&
    ['guillotine','survivor_guillotine','survivor'].includes(formatOf(l)))
  const [cycles, cuts, states, infected, now, fixtures, records, nba, history] = await Promise.all([
    bb.length ? prisma.bigBrotherCycle.findMany({ where: { leagueId: { in: bb } }, orderBy: { week: 'desc' },
      select: { leagueId: true, configId: true, week: true, evictedRosterId: true, hohRosterId: true, closedAt: true } }) : [],
    chops.length ? prisma.guillotineElimination.findMany({ where: { leagueId: { in: chops }, eliminatedOwnerId: userId },
      select: { leagueId: true, scoringPeriod: true, season: { select: { season: true } } } }) : [],
    chops.length ? prisma.guillotineRosterState.findMany({ where: { leagueId: { in: chops }, choppedAt: { not: null } },
      select: { leagueId: true, rosterId: true, choppedInPeriod: true } }) : [],
    zombies.length ? prisma.zombieLeagueTeam.findMany({ where: { leagueId: { in: zombies } },
      select: { leagueId: true, rosterId: true, status: true, weekBecameZombie: true, revivedAt: true } }) : [],
    leagues.some(l => l.platform.toLowerCase() === 'sleeper' && l.sport === 'NFL')
      ? sleeperRailFeed('state/nfl', 60_000).then(currentSleeperWeek).catch(() => null) : null,
    fixtureKeys.length ? prisma.weeklyMatchup.findMany({ where: { OR: fixtureKeys },
      select: { leagueId: true, seasonYear: true, week: true, rosterId: true } }) : [],
    espn.length ? prisma.leagueTeam.findMany({ where: { leagueId: { in: espn.map(l => l.id) } },
      select: { leagueId: true, externalId: true, wins: true, losses: true, ties: true, currentRank: true } }) : [],
    leagues.some(l => l.platform.toLowerCase() === 'sleeper' && l.sport === 'NBA')
      ? sleeperRailFeed('state/nba', 60_000).then(s => currentSleeperWeek(s, 'NBA')).catch(() => null) : null,
    fields.length ? prisma.weeklyMatchup.findMany({
      where: { OR: fields.map(l => ({ leagueId: l.platformLeagueId, seasonYear: l.season })) },
      select: { leagueId: true, seasonYear: true, week: true, rosterId: true, pointsFor: true },
    }) : [],
  ])

  function nativeResult(l: League, format: string) {
    const season = l.redraftSeasons[0]
    if (season && season.season !== l.season) return null
    if (l.rosters.length > 1 || (season && season.rosters.length > 1)) return null
    const me = season?.rosters[0]
    const link = l.rosters.find(r => !r.redraftRosterId || r.redraftRosterId === me?.id)
    const mine = (id: string | null) => !!id && (id === me?.id || id === link?.id)
    if (l.status === 'setup' && !season && (me || link || l.teams.length === 1)) return progress(format, 'Setup', 'active')
    if (format === 'survivor') {
      const player = l.survivorPlayers[0]
      if (!player || (player.redraftRosterId && season && player.redraftRosterId !== me?.id &&
          !(me && link?.redraftRosterId === me.id && player.redraftRosterId === link.id))) return null
      return survivor(player) ?? (player.playerState === 'active' && season?.status === 'active' && me
        ? progress(format, 'Still Active', 'active', weekText(season.currentWeek)) : null)
    }
    if (!me && !link) return null
    if (format === 'big_brother') {
      const list = cycles.filter(c => c.leagueId === l.id && c.configId === l.bigBrotherConfig?.id)
      const eviction = list.find(c => mine(c.evictedRosterId))
      if (eviction) return out(format, weekText(eviction.week))
      const latest = list[0]
      return latest && !latest.closedAt && mine(latest.hohRosterId) ? progress(format, 'HOH', 'active', weekText(latest.week)) : null
    }
    if (chops.includes(l.id)) {
      const cut = cuts.find(c => c.leagueId === l.id && c.season.season === (season?.season ?? l.season))
      const state = states.find(c => c.leagueId === l.id && mine(c.rosterId))
      if (cut || state || me?.isEliminated) return out(format, weekText(cut?.scoringPeriod ?? state?.choppedInPeriod))
      return me && season.currentWeek > 0 ? progress(format, 'Still Alive', 'active') : null
    }
    if (format === 'zombie') {
      const z = infected.find(row => row.leagueId === l.id && mine(row.rosterId))
      if (z?.status.toLowerCase() === 'zombie') return progress(format, 'Infected', 'active', weekText(z.weekBecameZombie))
      if (z?.revivedAt) return progress(format, 'Revived', 'active')
    }
    if (!me) return null
    if (season.status === 'complete' && l.status === 'offseason') return progress(format, 'Offseason', 'active')
    const game = season.schedule?.find(m => m.week === season.currentWeek && m.status !== 'cancelled'
      && (m.homeRosterId === me.id || m.awayRosterId === me.id))
    if (game && !game.awayRosterId && (game.type === 'bye' || game.status === 'bye')) return progress(format, 'Bye Week', 'bye')
    const playoff = nativeBracket(l, me.id, format)
    if (playoff) return playoff
    if (game && game.type === 'regular' && game.awayRosterId && season.currentWeek < season.playoffStartWeek) {
      return progress(format, 'Week ' + game.week, 'active')
    }
    return null
  }
  async function resolveLeague(l: League) {
    const format = formatOf(l)
    if (l.platform === 'yahoo' && l.userId === userId && !l.teams.length && !l.rosters.length &&
        !l.redraftSeasons[0]?.rosters.length && record(record(l.settings).yahoo_settings).source === 'yahoo_paste_snapshot') {
      results.set(l.id, progress(format, 'Team Unlinked', 'active'))
      return
    }
    if (l.status === 'pre_draft' && l.teams.length === 1 &&
        (isNativePlatform(l.platform) || l.platform.toLowerCase() === 'fantrax')) {
      results.set(l.id, progress(format, 'Pre-Draft', 'active'))
      return
    }
    const season = Math.max(l.season, l.redraftSeasons[0]?.season ?? 0)
    if (l.teams.length === 1 && l.seasons?.some(s => s.season === season && s.championTeamId === l.teams[0].id)) {
      results.set(l.id, progress(format, 'Champion', 'won'))
      return
    }
    let result = isNativePlatform(l.platform) ? nativeResult(l, format) : l.teams.length === 1 && l.teams[0].eliminatedAt ? out(format) : null
    if (!result && l.platform.toLowerCase() === 'fantrax' && l.teams.length) {
      const complete = l.status === 'complete'
      const week = hostWeek(l)
      if (l.teams.length > 1) {
        // Several clubs can belong to one manager. Never select an arbitrary first team.
        const detail = l.teams.map(t => t.teamName + ' ' + seasonRecord(t)).join(' · ')
        const stage = complete ? 'Final' : Number.isInteger(week) && week > 0 ? 'W' + week : ''
        result = progress(format, [stage, l.teams.length + ' Teams'].filter(Boolean).join(' · '), 'active', detail)
      } else if (complete) {
        const recordText = seasonRecord(l.teams[0])
        result = progress(format, recordText ? 'Final ' + recordText : 'Complete', 'active')
      }
    }
    const saved = stored.find(s => s.leagueId === l.id && s.season === l.season && s.platformLeagueId === l.platformLeagueId)
    const ps = record(saved?.ps)
    if (!result && ((l.sport !== 'NFL' && l.sport !== 'NBA') || (l.sport === 'NFL' && now && l.season < now.season)) && !['survivor','guillotine','big_brother','survivor_guillotine'].includes(format) && l.platform.toLowerCase() === 'sleeper' && l.teams.length === 1) {
      const id = l.teams[0].externalId
      const width = Number(record(l.settings).playoff_round_type) === 2 ? 2 : 1
      const week = Number(record(l.settings).current_week)
      const current = Math.floor((week - Number(ps.playoffWeekStart)) / width) + 1
      if (id && ps.bracketPlacementVersion === 2 && String(ps.championRosterId) === id)
        result = progress(format, 'Champion', 'won')
      else if (current > 0 && Number(ps.playoffWeekStart) > 0)
        result = sleeperBracket(format, id, ps.winnersBracket, false, current) ?? sleeperBracket(format, id, ps.losersBracket, true, current)
    }
    if (!result && l.platform.toLowerCase() === 'espn' && l.teams.length === 1) {
      const espnSettings = record(record(l.settings).espn_settings)
      const scoring = record(espnSettings.scoringSettings)
      const size = espnAllPlayEliminationSize({ scoringType: scoring.scoringType,
        enhancement: scoring.scoringEnhancementType, size: espnSettings.size })
      const league = records.filter(r => r.leagueId === l.id)
      const me = league.find(r => r.externalId === l.teams[0].externalId)
      const week = size && me ? espnKnockoutWeek({ size, me, league }) : null
      if (week) result = out(format, weekText(week))
    }
    if (!result && !isNativePlatform(l.platform)) result = await imported(l, format, l.sport === 'NBA' ? nba : now, ps, history)
    // A recorded fixture proves participation, not playoff qualification or a bye.
    if (!result && !isNativePlatform(l.platform) && l.teams.length === 1) {
      const fixture = fixtures.find(f => f.leagueId === l.platformLeagueId && f.seasonYear === l.season &&
        f.rosterId === l.teams[0].externalId && f.week === hostWeek(l))
      if (fixture && !['guillotine', 'survivor', 'survivor_guillotine', 'big_brother'].includes(format))
        result = progress(format, 'Week ' + fixture.week, 'active')
    }
    if (result) results.set(l.id, result)
  }
  // Keep cold requests within the shared feed queue, including large directories.
  for (let i = 0; i < leagues.length; i += 8) {
    await Promise.all(leagues.slice(i, i + 8).map(resolveLeague))
  }
  for (const { league, advancementStatus } of entries) {
    const status = tournament(advancementStatus, league.round.roundNumber, league.round.status)
    if (league.leagueId && status) results.set(league.leagueId, status)
  }
  return Object.fromEntries(results)
}

import { readGamesPerWeek } from '@/lib/schedule-runtime/gamesPerWeek'
import { loadFantraxNativePresentation } from '@/lib/redraft/fantraxNativePresentation'
import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { assertLeagueCommissioner, assertLeagueMember } from '@/lib/league/league-access'
import { ensurePostDraftFinalized } from '@/lib/post-draft'
import { generateSchedule } from '@/lib/redraft/scheduleEngine'
import { scheduleDivisionsForRosters } from '@/lib/league/divisions/leagueDivisions'
import { leagueSportToConfigSport } from '@/lib/redraft/sportKey'
import { tryGetSportConfig } from '@/lib/sportConfig'
import { parseOptionalRedraftPositiveInteger } from '@/lib/redraft/betaRouteInput'
import { resolveEffectiveRedraftWeek } from '@/lib/season-week'
import { regularSeasonCapApplies, regularSeasonLengthCapRefusal } from '@/lib/redraft/regularSeasonCap'
import { resolveRedraftRosterLookupReadOnly } from '@/lib/redraft/redraftRosterIdentity'
import { isImportedPlatform } from '@/lib/league/isNativeLeague'
import { resolveViewingRoster } from '@/lib/league/viewerTeams'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const seasonId = req.nextUrl.searchParams?.get('seasonId')?.trim()
  const leagueId = req.nextUrl.searchParams?.get('leagueId')?.trim()
  if (!seasonId && !leagueId) {
    return NextResponse.json({ error: 'seasonId or leagueId required' }, { status: 400 })
  }

  const seasonWhere = seasonId ? { id: seasonId } : { leagueId: leagueId! }
  let season = await prisma.redraftSeason.findFirst({
    where: seasonWhere,
    orderBy: seasonId ? undefined : { createdAt: 'desc' },
    include: { rosters: true },
  })
  if (!season && !seasonId && leagueId) {
    const leagueGate = await assertLeagueMember(leagueId, userId)
    if (!leagueGate.ok) return NextResponse.json({ error: 'Forbidden' }, { status: leagueGate.status })

    await ensurePostDraftFinalized(leagueId).catch((error) => {
      console.error('[redraft/season GET] ensurePostDraftFinalized failed', { leagueId, error })
    })

    season = await prisma.redraftSeason.findFirst({
      where: seasonWhere,
      orderBy: { createdAt: 'desc' },
      include: { rosters: true },
    })
  }
  if (!season) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const gate = await assertLeagueMember(season.leagueId, userId)
  if (!gate.ok) return NextResponse.json({ error: 'Forbidden' }, { status: gate.status })

  const { id, leagueId: ownLeagueId, rosters } = season
  /** `viewer=1`: which roster is the reader's, so a screen can open on it. Looked up, never repaired. */
  const viewer = async (platform: string | null | undefined) => {
    if (req.nextUrl.searchParams?.get('viewer') !== '1') return {}
    // A league run here says it itself: the team they last switched to, or the one they co-own.
    const held = isImportedPlatform(platform) ? null : await resolveViewingRoster(ownLeagueId, userId).catch(() => null)
    if (held?.redraftRosterId && rosters.some((row) => row.id === held.redraftRosterId)) return { viewerRosterId: held.redraftRosterId }
    const found = await resolveRedraftRosterLookupReadOnly({ userId, seasonId: id, leagueId: ownLeagueId }).catch(() => null)
    return { viewerRosterId: found?.roster?.id ?? null }
  }

  const imported = await loadFantraxNativePresentation(season)
  if (imported) {
    return NextResponse.json({ season: { ...season, currentWeek: imported.currentWeek ?? season.currentWeek, source: imported.source, playoffStartWeek: imported.playoffStartWeek ?? season.playoffStartWeek, ...(await viewer('fantrax')) } })
  }
  // Every client consumer (RedraftTab's roster, matchup and live-scoring requests) takes its week
  // from here, so an imported season's never-advanced `currentWeek` is resolved once, at the source.
  const league = await prisma.league.findUnique({ where: { id: season.leagueId }, select: { platform: true } })
  const currentWeek = await resolveEffectiveRedraftWeek(season, league?.platform)
  return NextResponse.json({ season: { ...season, currentWeek, ...(await viewer(league?.platform)) } })
}

export async function POST(req: NextRequest) {
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  let body: {
    leagueId?: string
    sport?: string
    season?: number
    totalWeeks?: number
    playoffStartWeek?: number
    playoffTeams?: number
    medianGame?: boolean
    waiverType?: string
    waiverBudget?: number
  }
  try {
    body = (await req.json()) as typeof body
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  const leagueId = body.leagueId?.trim()
  if (!leagueId) return NextResponse.json({ error: 'leagueId required' }, { status: 400 })

  /*
   * 🛑 ANY MEMBER COULD CREATE A SEASON (2026-11-15). This only checked membership, and nothing refused a second season
   * for the same year — the newest season is the league's current one, so any manager could replace the live
   * season, its rosters and its schedule with a fresh empty one. Creating a season is now the commissioner's, and a
   * year that already has a season is refused.
   */
  const gate = await assertLeagueCommissioner(leagueId, userId, 'league')
  if (!gate.ok) return NextResponse.json({ error: 'Forbidden' }, { status: gate.status })

  const league = await prisma.league.findFirst({
    where: { id: leagueId },
    include: { teams: true },
  })
  if (!league) return NextResponse.json({ error: 'League not found' }, { status: 404 })

  const sportKey = body.sport
    ? leagueSportToConfigSport(body.sport)
    : leagueSportToConfigSport(String(league.sport))
  const cfg = tryGetSportConfig(sportKey)
  const parsedSeason = parseOptionalRedraftPositiveInteger(body.season, 'season')
  if (!parsedSeason.ok) return NextResponse.json({ error: parsedSeason.error }, { status: 400 })
  const parsedTotalWeeks = parseOptionalRedraftPositiveInteger(body.totalWeeks, 'totalWeeks')
  if (!parsedTotalWeeks.ok) return NextResponse.json({ error: parsedTotalWeeks.error }, { status: 400 })
  const parsedPlayoffStartWeek = parseOptionalRedraftPositiveInteger(body.playoffStartWeek, 'playoffStartWeek')
  if (!parsedPlayoffStartWeek.ok) return NextResponse.json({ error: parsedPlayoffStartWeek.error }, { status: 400 })

  const seasonYear = parsedSeason.value ?? league.season
  const totalWeeks = parsedTotalWeeks.value ?? cfg?.defaultSeasonWeeks ?? 17
  const playoffStartWeek = parsedPlayoffStartWeek.value ?? cfg?.defaultPlayoffStartWeek ?? 15
  // A redraft or keeper regular season is at most 24 weeks (lib/redraft/regularSeasonCap.ts): the
  // schedule below is generated through the week before the playoffs, or the whole season without them.
  if (regularSeasonCapApplies({ leagueType: league.leagueType, sport: sportKey })) {
    const refusal = regularSeasonLengthCapRefusal(Math.min(totalWeeks, playoffStartWeek - 1), sportKey)
    if (refusal) return NextResponse.json({ error: refusal }, { status: 400 })
  }
  const medianGame = body.medianGame ?? league.medianGame ?? false
  const existingSeason = await prisma.redraftSeason.findFirst({ where: { leagueId, season: seasonYear }, select: { id: true } })
  if (existingSeason) {
    return NextResponse.json({ error: `This league already has a ${seasonYear} season.`, code: 'SEASON_EXISTS', seasonId: existingSeason.id }, { status: 409 })
  }

  const redraft = await prisma.$transaction(async (tx) => {
    const rs = await tx.redraftSeason.create({
      data: {
        leagueId,
        sport: sportKey,
        season: seasonYear,
        status: 'setup',
        totalWeeks,
        playoffStartWeek,
        currentWeek: 0,
        medianGame,
      },
    })

    const pendingGuillotine = await tx.guillotineSeason.findFirst({
      where: { leagueId, redraftSeasonId: null, season: seasonYear },
      select: { id: true },
      orderBy: { createdAt: 'desc' },
    })
    if (pendingGuillotine?.id) {
      await tx.guillotineSeason.update({
        where: { id: pendingGuillotine.id },
        data: { redraftSeasonId: rs.id },
      })
    }

    const rosters: { id: string }[] = []
    const rosterTeam: Array<{ rosterId: string; ids: string[] }> = []
    for (const t of league.teams) {
      const ownerId = t.claimedByUserId ?? league.userId
      const r = await tx.redraftRoster.create({
        data: {
          seasonId: rs.id,
          leagueId,
          ownerId,
          ownerName: t.ownerName,
          teamName: t.teamName,
          avatarUrl: t.avatarUrl,
        },
      })
      rosters.push({ id: r.id })
      rosterTeam.push({ rosterId: r.id, ids: [t.id] })
    }

    // The commissioner's divisions: rivals first, and a second meeting when "rivals twice" is on.
    const divisions = scheduleDivisionsForRosters(league.settings, league.teams, rosterTeam)
    const slots = generateSchedule(rosters, totalWeeks, playoffStartWeek, sportKey, {
      medianGame,
      divisionByRoster: divisions?.byRoster ?? null,
      divisionRivalsTwice: divisions?.rivalsTwice === true,
      gamesPerWeek: readGamesPerWeek(league.settings),
    })
    for (const s of slots) {
      if (s.type === 'median') continue
      await tx.redraftMatchup.create({
        data: {
          seasonId: rs.id,
          leagueId,
          week: s.week,
          type: 'regular',
          homeRosterId: s.home,
          awayRosterId: s.away,
          isMedianMatchup: false,
        },
      })
    }

    await tx.league.update({
      where: { id: leagueId },
      data: { season: seasonYear },
    })

    return tx.redraftSeason.findFirst({
      where: { id: rs.id },
      include: { rosters: true, schedule: true },
    })
  })

  return NextResponse.json({ season: redraft })
}


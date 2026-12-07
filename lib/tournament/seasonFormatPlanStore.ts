import 'server-only'
import { prisma } from '@/lib/prisma'
import { buildSeasonFormatPreview, TOURNAMENT_LEAGUE_SIZE, type SeasonFormatPlan } from './seasonFormatPreview'
import { buildSeasonBlueprint, playableSeasonDefaults } from './seasonBlueprint'
import { seasonBlueprintShellFields } from './seasonBlueprintStore'
import { seasonFormatPlanSchema } from './seasonFormatPlanSchema'

const FORMAT = 'season_redraft_plan'

export async function loadSeasonFormatPlan(tournamentId: string, userId: string) {
  const shell = await prisma.tournamentShell.findFirst({
    where: { id: tournamentId, commissionerId: userId, format: FORMAT, status: 'blueprint' },
    select: { id: true, updatedAt: true, formatSettings: true },
  })
  if (!shell) return null
  const config = seasonFormatPlanSchema.safeParse(shell.formatSettings)
  return config.success ? { tournamentId: shell.id, revision: shell.updatedAt.toISOString(), config: config.data } : null
}

export async function saveSeasonFormatPlan(userId: string, input: SeasonFormatPlan, saved?: { tournamentId: string; revision: string }) {
  const config = seasonFormatPlanSchema.parse(input)
  const stages = buildSeasonFormatPreview(config.sport, config.openingLeagues, config.mlbDates)
  const data = {
    name: config.name, sport: config.sport, format: FORMAT, formatSettings: config,
    maxParticipants: stages[0]!.managers, conferenceCount: 1, leaguesPerConference: config.openingLeagues,
    teamsPerLeague: TOURNAMENT_LEAGUE_SIZE, openingWeekStart: stages[0]!.startWeek, totalRounds: stages.length,
    redraftWeek: stages[1]!.redraftWeek, eliteRedraftWeek: stages[2]!.redraftWeek, championshipWeek: stages[2]!.endWeek,
    scoringSystem: 'points', draftType: config.draftType, tradeEnabled: false, bubbleEnabled: false,
  }
  return prisma.$transaction(async tx => {
    let tournamentId: string
    if (saved) {
      const result = await tx.tournamentShell.updateMany({
        where: { id: saved.tournamentId, commissionerId: userId, format: FORMAT, status: 'blueprint', updatedAt: new Date(saved.revision) },
        data: { ...data, updatedAt: new Date(Math.max(Date.now(), Date.parse(saved.revision) + 1)) },
      })
      if (result.count !== 1) return null
      tournamentId = saved.tournamentId
    } else {
      const shell = await tx.tournamentShell.create({ data: { ...data, status: 'blueprint', commissionerId: userId, createdBy: userId }, select: { id: true } })
      tournamentId = shell.id
    }
    await tx.tournamentAuditLog.create({ data: {
      tournamentId, action: saved ? 'season_format_plan_updated' : 'season_format_plan_created',
      actorType: 'commissioner', actorId: userId, targetType: 'tournament', targetId: tournamentId, data: config,
    } })
    return tournamentId
  })
}

export async function activateSeasonFormatPlan(userId: string, input: SeasonFormatPlan, saved: { tournamentId: string; revision: string }) {
  const selection = seasonFormatPlanSchema.parse(input)
  const { config } = buildSeasonBlueprint({ ...playableSeasonDefaults(selection), name: selection.name })
  return prisma.$transaction(async tx => {
    const changed = await tx.tournamentShell.updateMany({
      where: { id: saved.tournamentId, commissionerId: userId, format: FORMAT, status: 'blueprint', updatedAt: new Date(saved.revision) },
      data: { ...seasonBlueprintShellFields(config), format: 'points_race', formatSettings: {}, updatedAt: new Date(Math.max(Date.now(), Date.parse(saved.revision) + 1)) },
    })
    if (changed.count !== 1) return null
    await tx.tournamentAuditLog.create({ data: {
      tournamentId: saved.tournamentId, action: 'season_blueprint_created', actorType: 'commissioner',
      actorId: userId, targetType: 'tournament', targetId: saved.tournamentId, data: config,
    } })
    return saved.tournamentId
  })
}

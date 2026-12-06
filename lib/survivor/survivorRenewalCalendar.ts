import 'server-only'

import { Prisma } from '@prisma/client'
import { withSurvivorSetupTransaction } from './survivorSetupTransaction'
import { buildSurvivorFullSeasonPlan, readSurvivorFullSeasonPlan, type SurvivorFullSeasonPlan } from './survivorFullSeasonPlan'
import { planWeekWindow } from './survivorPlanCalendar'
import { planSGSeason } from '@/lib/survivor-guillotine/createFit'
import { buildSGSchedule } from '@/lib/survivor-guillotine/config'
import type { SGConfig } from '@/lib/survivor-guillotine/types'

type PendingCalendar = { season: number; format: 'survivor' | 'survivor_guillotine'; plan?: SurvivorFullSeasonPlan }

/** Binds renewed rules to verified dates. A fresh draft shell can exist while this is pending. */
export async function prepareRenewedSurvivorCalendar(leagueId: string, now = new Date()) {
  return withSurvivorSetupTransaction(leagueId, async tx => {
    const league = await tx.league.findUniqueOrThrow({ where: { id: leagueId }, select: { settings: true, season: true } })
    const settings = league.settings as Record<string, unknown> | null
    const pending = settings?.survivor_renewal_calendar as PendingCalendar | undefined
    if (!settings || !pending || pending.season !== league.season) return
    const season = pending.season
    if (pending.format === 'survivor' && pending.plan) {
      if (readSurvivorFullSeasonPlan(settings)?.season === season) return
      const { sport, castSize, endWeek, finalistCount, exileReturnWeek, eliminationOverrides } = pending.plan
      const plan = buildSurvivorFullSeasonPlan({ sport, season, castSize, endWeek, finalistCount,
        exileEnabled: exileReturnWeek !== undefined, exileReturnWeek, eliminationOverrides, now })
      await tx.league.update({ where: { id: leagueId },
        data: { settings: { ...settings, survivor_full_season_plan: plan } as unknown as Prisma.InputJsonValue } })
    } else if (pending.format === 'survivor_guillotine') {
      const game = await tx.survivorGuillotineLeague.findUniqueOrThrow({ where: { leagueId } })
      if (game.status !== 'setup' || Object.keys(game.periodCalendar ?? {}).length) return
      const previous = game.config as unknown as SGConfig
      const config: SGConfig = { ...previous,
        immunityDeadline: 'scheduled_ceremony', customImmunityDeadline: null,
        playerPowerDeadline: 'next_game_lock', customPlayerPowerDeadline: null,
      }
      if (config.eliminationPlan) {
        const fit = planSGSeason({ sport: config.sport, teamCount: config.teamCount, tribeCount: config.tribeCount,
          season, endPeriod: config.championshipPeriod, overrides: config.eliminationPlan.overrides, now })
        await tx.survivorGuillotineLeague.update({ where: { leagueId },
          data: { periodCalendar: fit.calendar as Prisma.InputJsonValue,
            config: { ...config, eliminationPlan: fit.config.eliminationPlan } as unknown as Prisma.InputJsonValue, revision: { increment: 1 } } })
      } else {
        const calendar = Object.fromEntries(buildSGSchedule(config).periods.map(row => {
          const window = planWeekWindow(config.sport, season, row.period)
          if (!window) throw new Error('The Survivor Guillotine season calendar has not been verified yet.')
          return [row.period, { scoringStartsAt: window.start.toISOString(), scoringEndsAt: window.end.toISOString(),
            ceremonyAt: new Date(window.end.getTime() + 2 * 3_600_000).toISOString() }]
        }))
        await tx.survivorGuillotineLeague.update({ where: { leagueId },
          data: { periodCalendar: calendar as Prisma.InputJsonValue, config: config as unknown as Prisma.InputJsonValue,
            revision: { increment: 1 } } })
      }
    }
    return true
  })
}

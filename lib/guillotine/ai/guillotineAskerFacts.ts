/**
 * Who is asking the Guilly Chimmy panel, and what their team looks like.
 *
 * 🛑 THE PANEL ASKED FOR LINEUP AND INJURY ADVICE IT HAD NO FACTS FOR (Guilly audit, 2026-12-15). Its prompt wanted
 * start/sit calls and injury warnings, but carried only the league's danger tiers: the asker's team was a raw id the
 * page never sent, and released players were printed as provider ids. A best ball manager was told who to start, and a
 * chopped one how to survive. The team now comes from the server's own read of who is signed in, through the war
 * room's context and engines, so the panel and the war room cannot disagree.
 */
import { buildGuillotineWarRoomContext } from '@/lib/guillotine-war-room/guillotineWarRoomContext'
import { buildGuillotineWarRoomPrompt } from '@/lib/guillotine-war-room/guillotineWarRoomPrompt'
import { evaluateSurvivalRisk } from '@/lib/guillotine-war-room/guillotineSurvivalRiskEngine'
import { evaluateRosterRisk } from '@/lib/guillotine-war-room/guillotineRosterRiskEngine'
import { evaluateLineupSafety } from '@/lib/guillotine-war-room/guillotineLineupSafetyEngine'
import { buildFaabPlan } from '@/lib/guillotine-war-room/guillotineFaabEngine'
import { buildWaiverRecommendations } from '@/lib/guillotine-war-room/guillotineWaiverEngine'
import { evaluateDroppedPlayers } from '@/lib/guillotine-war-room/guillotineDroppedPlayerEngine'
import type { GuillotineWarRoomContext } from '@/lib/guillotine-war-room/types'

export type GuillotineAskerFacts = {
  /**
   * `playing` sets a lineup; `best_ball` does not; `chopped` can do nothing for its team; `watching` has no team here
   * (a commissioner who does not play).
   */
  status: 'playing' | 'best_ball' | 'chopped' | 'watching'
  /** The league's and the team's facts, as the war room prints them. */
  text: string
  /** Released players nobody has claimed yet, by name. */
  releasedPlayers: string[]
}

/** Pure. */
export function guillotineAskerFacts(context: GuillotineWarRoomContext, type: 'survival' | 'waiver'): GuillotineAskerFacts {
  const releasedPlayers = context.droppedPlayers.map((p) => `${p.playerName} (${[p.position, p.team].filter(Boolean).join(', ')})`)
  const rosterId = context.userRosterId
  if (!rosterId) return { status: 'watching', text: buildGuillotineWarRoomPrompt({ context }), releasedPlayers }

  const survival = evaluateSurvivalRisk(context, rosterId)
  const status = survival.riskLevel === 'eliminated' ? 'chopped' : context.bestBallLineups ? 'best_ball' : 'playing'
  const text = type === 'waiver'
    ? buildGuillotineWarRoomPrompt({
        context,
        survival,
        faab: buildFaabPlan(context, rosterId),
        waivers: buildWaiverRecommendations(context, rosterId),
        droppedPlayers: evaluateDroppedPlayers(context, rosterId),
      })
    : buildGuillotineWarRoomPrompt({
        context,
        survival,
        rosterRisk: evaluateRosterRisk(context, rosterId),
        lineupSafety: status === 'playing' ? evaluateLineupSafety(context, rosterId) : null,
      })
  return { status, text, releasedPlayers }
}

/** Null when the team cannot be read; the prompt then leaves team advice out. */
export async function loadGuillotineAskerFacts(leagueId: string, userId: string, type: 'survival' | 'waiver'): Promise<GuillotineAskerFacts | null> {
  try {
    const result = await buildGuillotineWarRoomContext({ leagueId, userId })
    return result.ok ? guillotineAskerFacts(result.context, type) : null
  } catch (error) {
    console.warn('[guillotine/ai] team facts could not be read', error instanceof Error ? error.message : 'unknown error')
    return null
  }
}

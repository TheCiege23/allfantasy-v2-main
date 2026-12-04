import type { BestBallSportTemplate } from '@prisma/client'
import { isBestBallLeagueRow, type BestBallLeagueFields } from '@/lib/core-app/leagueBestBall'
import { bestBallDraftNotes, type BestBallDraftNotes } from '@/lib/bestball/ai/draftAssistant'
import { resolveBestBallTemplate } from '@/lib/bestball/sportTemplates'

/**
 * The draft room's best ball notes for one league (best ball audit item F, 2026-12-04).
 *
 * 🛑 THE ROOM'S DRAFT HELP WAS THE REDRAFT ENGINE IN A BEST BALL LEAGUE, bye-week advice included, while the best ball
 * assistant (`lib/bestball/ai/draftAssistant.ts`) sat behind a route no screen calls. The owner chose to keep the
 * room's ONE pick (`lib/shared-services/draft/pickDecision.ts`: the card, the copilot and Chimmy name the same player)
 * and say the best ball part beside it: which positions are short of their depth target, and late on, a position
 * that has to be taken now. `/api/draft/recommend` returns these and drops the redraft bye note for the league.
 *
 * Null when the league is not best ball, has no template for its sport, or anything fails: the room then shows
 * exactly what it showed before.
 */

type LeagueRow = BestBallLeagueFields & { sport?: string | null }

export type DraftRoomBestBallDeps = {
  league: (leagueId: string) => Promise<LeagueRow | null>
  templateRow: (sport: string, variant: string) => Promise<BestBallSportTemplate | null>
}

async function defaultDeps(): Promise<DraftRoomBestBallDeps> {
  const { prisma } = await import('@/lib/prisma')
  return {
    league: (leagueId) =>
      prisma.league.findUnique({
        where: { id: leagueId },
        select: { sport: true, bestBallMode: true, leagueVariant: true, leagueType: true, settings: true },
      }) as Promise<LeagueRow | null>,
    templateRow: (sport, variant) => prisma.bestBallSportTemplate.findUnique({ where: { sport_variant: { sport, variant } } }),
  }
}

/** A private league reads the private-league template where the sport has one (NFL), else the sport's standard one. */
function templateVariant(sport: string): string {
  return sport === 'NFL' ? 'private_league' : 'standard'
}

export async function bestBallNotesForLeague(
  input: {
    leagueId: string | null | undefined
    /** The drafter's picks so far: position is all the notes read. */
    roster: Array<{ position?: unknown }>
    /** The posted pool; only used to name the top player at a position that must be taken now. */
    available: Array<{ name?: unknown; position?: unknown; team?: unknown; adp?: unknown }>
    rosterSlots: string[]
    /** The draft's round count: the picks this drafter makes. Falls back to the roster's draftable slots. */
    totalRounds?: number | null
  },
  deps: Partial<DraftRoomBestBallDeps> = {},
): Promise<BestBallDraftNotes | null> {
  if (!input.leagueId) return null
  try {
    const d: DraftRoomBestBallDeps =
      deps.league && deps.templateRow ? (deps as DraftRoomBestBallDeps) : { ...(await defaultDeps()), ...deps }
    const league = await d.league(input.leagueId)
    if (!league || !isBestBallLeagueRow(league)) return null
    const sport = String(league.sport ?? '').trim().toUpperCase()
    const template = await resolveBestBallTemplate(sport, templateVariant(sport), d.templateRow)
    if (!template) return null
    return bestBallDraftNotes({
      roster: input.roster.map((p) => ({ pos: String(p?.position ?? '') })).filter((p) => p.pos),
      available: input.available.map((p) => ({
        playerId: `${String(p?.name ?? '')}|${String(p?.position ?? '')}|${String(p?.team ?? '')}`,
        name: String(p?.name ?? ''),
        pos: String(p?.position ?? ''),
        adp: typeof p?.adp === 'number' ? p.adp : undefined,
        team: typeof p?.team === 'string' ? p.team : undefined,
      })),
      template,
      rosterSize:
        Number(input.totalRounds) > 0
          ? Number(input.totalRounds)
          : input.rosterSlots.filter((s) => !/^(IR|INJURED|RESERVE|TAXI|DEVY)/i.test(String(s ?? '').trim())).length || null,
      rosterSlots: input.rosterSlots,
    })
  } catch {
    return null
  }
}

/**
 * Big Brother league bootstrap after creation: draft session shell and default premium engine spec.
 * House chat uses the main league chat (Left panel).
 *
 * 🛑 IT OPENED ROUND 1 TOO, before anyone had a player: the first Head of Household was drawn at random within the hour.
 * The game starts by itself once the league has drafted (./startBigBrotherSeason.ts).
 */

import { prisma } from '@/lib/prisma'
import { getOrCreateDraftSession } from '@/lib/live-draft-engine/DraftSessionService'
import { DEFAULT_BIG_BROTHER_PREMIUM_ENGINE_SPEC } from '@/lib/big-brother/big-brother-premium-engine-spec'

export type BigBrotherBootstrapResult = {
  draftSessionReady: boolean
  /** Round 1 opens after the draft, never at creation. */
  startsAfterDraft: true
  premiumSpecSeeded: boolean
}

export async function runBigBrotherLeagueBootstrap(leagueId: string): Promise<BigBrotherBootstrapResult> {
  await getOrCreateDraftSession(leagueId)

  let premiumSpecSeeded = false
  const cfg = await prisma.bigBrotherLeagueConfig.findUnique({
    where: { leagueId },
    select: { id: true, premiumEngineSpec: true },
  })
  if (cfg && cfg.premiumEngineSpec == null) {
    await prisma.bigBrotherLeagueConfig.update({
      where: { leagueId },
      data: { premiumEngineSpec: DEFAULT_BIG_BROTHER_PREMIUM_ENGINE_SPEC as object },
    })
    premiumSpecSeeded = true
  }

  return {
    draftSessionReady: true,
    startsAfterDraft: true,
    premiumSpecSeeded,
  }
}

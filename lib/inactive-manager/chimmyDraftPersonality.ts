import 'server-only'

import { prisma } from '@/lib/prisma'
import type { NpcDraftPersonalityId } from '@/lib/live-draft-engine/npcDraftPersonalityTypes'
import { readPlayableChimmyLineups } from './chimmyPlayable'
import { isChimmyRunning } from './inactiveManagerMode'
import { resolveManagerProfile } from './managerProfile'

/**
 * Who Chimmy drafts as for this seat (owner, 2026-11-29: "make the draft picks follow the personality"), or null when
 * Chimmy is not drafting for it. A seat Chimmy runs on autopilot for its current owner — and actually PLAYS (without
 * the owner's plan, only the free team) — drafts as the personality the commissioner chose, or, with none chosen,
 * the one the season uses (./managerProfile.ts), so the team drafts and then plays as one manager.
 */
export async function chimmyDraftPersonalityFor(
  leagueId: string,
  leagueSettings: unknown,
  rosterId: string,
): Promise<NpcDraftPersonalityId | null> {
  const playable = await readPlayableChimmyLineups({ id: leagueId, settings: leagueSettings })
  const entry = playable[rosterId]
  if (!entry?.autopilot) return null
  const roster = await prisma.roster.findUnique({ where: { id: rosterId }, select: { platformUserId: true } })
  if (!roster || !isChimmyRunning(playable, rosterId, roster.platformUserId ?? null)) return null
  return resolveManagerProfile({ rosterId, style: entry.autopilot.style, savedPersonality: entry.autopilot.personality }).personality
}

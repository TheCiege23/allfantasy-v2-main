/**
 * Where the prepared replay of a recorded week lives.
 *
 *   demo_league.replay.v1 → StoredReplay
 *
 * Stored in `platform_config` beside the demo's other keys, so this needs no migration.
 *
 * Unlike the frozen week and the recorded frames, the replay in here is ALREADY anonymized: it is
 * saved only as the text `demoJsonBody` returned (service.ts `prepareDemoReplay`), so it holds seat
 * numbers, scores, times and public player names. The envelope adds the source league's id, which is
 * how a replay prepared for one league is refused for another; the id itself is never served.
 */
import 'server-only'
import { prisma } from '@/lib/prisma'
import { parseDemoReplay } from './replayPlayback'
import type { DemoReplay } from './types'

const REPLAY_KEY = 'demo_league.replay.v1'

export type StoredReplay = { v: 1; leagueId: string; builtAt: string; replay: DemoReplay }

export function parseStoredReplay(raw: string | null | undefined): StoredReplay | null {
  if (!raw) return null
  try {
    const p = JSON.parse(raw) as Partial<StoredReplay>
    if (p.v !== 1 || typeof p.leagueId !== 'string' || !p.leagueId || typeof p.builtAt !== 'string') return null
    const replay = parseDemoReplay(p.replay)
    return replay ? { v: 1, leagueId: p.leagueId, builtAt: p.builtAt, replay } : null
  } catch {
    return null
  }
}

export async function getStoredReplay(): Promise<StoredReplay | null> {
  const row = await prisma.platformConfig.findUnique({ where: { key: REPLAY_KEY }, select: { value: true } })
  return parseStoredReplay(row?.value)
}

export async function clearStoredReplay(): Promise<void> {
  await prisma.platformConfig.deleteMany({ where: { key: REPLAY_KEY } })
}

/**
 * Save a replay from the scrubbed text the leak check passed. Takes TEXT, not an object, so the bytes
 * that were checked are the bytes that are stored. Null when that text is not a whole replay.
 */
export async function saveStoredReplay(leagueId: string, checkedText: string, now: Date): Promise<StoredReplay | null> {
  let replay: DemoReplay | null = null
  try {
    replay = parseDemoReplay(JSON.parse(checkedText))
  } catch {
    replay = null
  }
  if (!replay) return null
  const stored: StoredReplay = { v: 1, leagueId, builtAt: now.toISOString(), replay }
  const value = JSON.stringify(stored)
  await prisma.platformConfig.upsert({ where: { key: REPLAY_KEY }, create: { key: REPLAY_KEY, value }, update: { value } })
  return stored
}

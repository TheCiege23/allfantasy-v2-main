import 'server-only'

import { randomUUID } from 'node:crypto'
import { prisma } from '@/lib/prisma'
import { resolveWriteAuthority } from '@/lib/league/write-authority'
import { updateSettingsLocked } from '@/lib/league-health/leagueHealthSummary'

/**
 * "Back next season?" — the league-health meter's offseason question (2026-12-02).
 *
 * Between seasons the meter has no activity to score, and the thing a commissioner actually needs to know is who is
 * coming back. One tap posts a poll to league chat (the same poll managers already vote on); the meter then shows the
 * tally and how many have not answered. AllFantasy-run leagues only: an imported league's chat is on its host.
 *
 * Stored as `health_return_poll` in League.settings under the row lock, claimed BEFORE the chat message is written,
 * so two commissioners pressing at once post one poll, not two.
 */
export const RETURN_POLL_KEY = 'health_return_poll'
export const RETURN_POLL_DAYS = 14
const DAY_MS = 86_400_000

export const RETURN_OPTIONS = [
  { id: 'back', text: 'I’m back' },
  { id: 'maybe', text: 'Not sure yet' },
  { id: 'out', text: 'I’m out' },
] as const

type Stored = { messageId: string | null; startedAt: string; closesAt: string }
export type ReturnPollView = {
  open: boolean
  closesAt: string
  back: number
  maybe: number
  out: number
  /** Managers with an AllFantasy account who have not answered. */
  waiting: number
  messageId: string | null
}

function record(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
}

export function readStoredReturnPoll(settings: unknown): Stored | null {
  const raw = record(record(settings)[RETURN_POLL_KEY])
  if (typeof raw.startedAt !== 'string' || typeof raw.closesAt !== 'string') return null
  if (!Number.isFinite(Date.parse(raw.startedAt)) || !Number.isFinite(Date.parse(raw.closesAt))) return null
  return { messageId: typeof raw.messageId === 'string' ? raw.messageId : null, startedAt: raw.startedAt, closesAt: raw.closesAt }
}

/** The tally from a poll message's metadata. A manager counts once, on the first option they chose. */
export function tallyReturnPoll(metadata: unknown, managerUserIds: readonly string[]): { back: number; maybe: number; out: number; waiting: number } {
  const poll = record(record(metadata).poll)
  const options = Array.isArray(poll.options) ? poll.options.map(record) : []
  const managers = new Set(managerUserIds)
  const seen = new Set<string>()
  const out = { back: 0, maybe: 0, out: 0 }
  for (const opt of options) {
    const id = String(opt.id ?? '') as keyof typeof out
    if (!(id in out)) continue
    for (const v of Array.isArray(opt.votes) ? opt.votes : []) {
      if (typeof v !== 'string' || seen.has(v)) continue
      seen.add(v)
      out[id]++
    }
  }
  const waiting = [...managers].filter((m) => !seen.has(m)).length
  return { ...out, waiting }
}

/** The AllFantasy accounts that play this league's teams (managers, or a native roster's own user). */
async function managerAccounts(leagueId: string): Promise<string[]> {
  const rosters = await prisma.roster.findMany({ where: { leagueId }, select: { managerUserId: true, platformUserId: true } })
  const ids = [...new Set(rosters.map((r: { managerUserId: string | null; platformUserId: string | null }) => r.managerUserId || r.platformUserId || '').filter(Boolean))]
  if (ids.length === 0) return []
  const real = await prisma.appUser.findMany({ where: { id: { in: ids } }, select: { id: true } })
  return real.map((u: { id: string }) => u.id)
}

/** The current poll's tally for the meter, or null when there is none (or the league is not AllFantasy-run). */
export async function readReturnPoll(leagueId: string, settings: unknown, now = new Date()): Promise<ReturnPollView | null> {
  const stored = readStoredReturnPoll(settings)
  if (!stored || !stored.messageId) return null
  const [msg, managers] = await Promise.all([
    prisma.leagueChatMessage.findUnique({ where: { id: stored.messageId }, select: { metadata: true } }).catch(() => null),
    managerAccounts(leagueId).catch(() => [] as string[]),
  ])
  if (!msg) return null
  return { open: Date.parse(stored.closesAt) > now.getTime(), closesAt: stored.closesAt, messageId: stored.messageId, ...tallyReturnPoll(msg.metadata, managers) }
}

export type StartReturnPollResult = { ok: true; started: boolean; poll: ReturnPollView | null } | { ok: false; error: string; status: number }

export async function startReturnPoll(leagueId: string, userId: string, now = new Date()): Promise<StartReturnPollResult> {
  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    select: { id: true, name: true, platform: true, settings: true, leagueType: true, leagueVariant: true, isDynasty: true, bestBallMode: true, guillotineMode: true },
  })
  if (!league) return { ok: false, error: 'League not found.', status: 404 }
  if (resolveWriteAuthority(league) !== 'NATIVE') return { ok: false, error: 'This poll is for leagues AllFantasy runs. Ask on your host’s chat.', status: 400 }

  // Claim the slot under the row lock first: an open poll is reused, never doubled.
  const closesAt = new Date(now.getTime() + RETURN_POLL_DAYS * DAY_MS).toISOString()
  let claimed = false
  await updateSettingsLocked(leagueId, (settings) => {
    const existing = readStoredReturnPoll(settings)
    if (existing && Date.parse(existing.closesAt) > now.getTime()) return null
    claimed = true
    return { ...record(settings), [RETURN_POLL_KEY]: { messageId: null, startedAt: now.toISOString(), closesAt } }
  })
  if (!claimed) {
    const fresh = await prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true } })
    return { ok: true, started: false, poll: await readReturnPoll(leagueId, fresh?.settings, now) }
  }

  const question = 'Are you back next season?'
  const id = `health-return-poll:${randomUUID()}`
  try {
    const { createLeagueChatMessage } = await import('@/lib/league-chat/LeagueChatMessageService')
    await createLeagueChatMessage(leagueId, userId, question, {
      // The idempotency key IS the row id (LeagueChatMessageService), so the poll is findable by it.
      idempotencyKey: id,
      type: 'poll',
      source: null,
      metadata: {
        kind: 'health_return_poll',
        poll: { question, options: RETURN_OPTIONS.map((o) => ({ ...o, votes: [] })), closeAt: closesAt, allowMultiple: false, anonymous: false },
      },
    })
  } catch (e) {
    console.warn('[return-poll] post failed', e instanceof Error ? e.message : e)
    // Release the claim so the commissioner can try again.
    await updateSettingsLocked(leagueId, (settings) => {
      const s = record(settings)
      const cur = readStoredReturnPoll(s)
      if (!cur || cur.messageId) return null
      const { [RETURN_POLL_KEY]: _drop, ...rest } = s
      return rest
    }).catch(() => null)
    return { ok: false, error: 'The poll did not post. Try again.', status: 502 }
  }
  await updateSettingsLocked(leagueId, (settings) => {
    const cur = readStoredReturnPoll(settings)
    if (!cur || cur.messageId) return null
    return { ...record(settings), [RETURN_POLL_KEY]: { ...cur, messageId: id } }
  })
  const fresh = await prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true } })
  return { ok: true, started: true, poll: await readReturnPoll(leagueId, fresh?.settings, now) }
}

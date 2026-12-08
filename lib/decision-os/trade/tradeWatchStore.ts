import 'server-only'

import { prisma } from '@/lib/prisma'
import { evaluateStoredTrade } from './evaluateStoredTrade'
import { resolveCurrentInjuryDesignations } from '@/lib/injuries/currentInjuryDesignations'
import { tradeWatchChanges, tradeWatchSample, tradeWatchSchema, type TradeWatch } from './tradeWatch'

const PREFIX = 'trade-offer-watch:v1:'
const INTERVAL = 6 * 60 * 60 * 1000
const LIFE = 30 * 24 * 60 * 60 * 1000
type Identity = Pick<TradeWatch, 'leagueId' | 'trade' | 'userId'>
const keyFor = ({ leagueId, trade, userId }: Identity) => {
  const id = trade.kind === 'af' ? trade.tradeId : trade.kind === 'redraft' ? trade.proposalId : trade.provider + ':' + trade.providerTradeId
  return PREFIX + [userId, leagueId, trade.kind, id].map(encodeURIComponent).join(':')
}
const dueAt = (now: Date) => new Date(now.getTime() + INTERVAL)

export async function readTradeWatch(identity: Identity): Promise<TradeWatch | null> {
  const row = await prisma.sportsDataCache.findUnique({ where: { cacheKey: keyFor(identity) }, select: { data: true } })
  const parsed = tradeWatchSchema.safeParse(row?.data)
  return parsed.success ? parsed.data : null
}

export function removeTradeWatch(identity: Identity) {
  return prisma.sportsDataCache.deleteMany({ where: { cacheKey: keyFor(identity) } })
}

async function evaluate(identity: Identity) {
  return evaluateStoredTrade({ leagueId: identity.leagueId, ref: identity.trade, userId: identity.userId,
    surface: 'trade-watch', persist: false, includeAdvice: true, includeAlternatives: false })
}

async function readInjuries(trade: Extract<Awaited<ReturnType<typeof evaluateStoredTrade>>, { ok: true }>['trade']) {
  const players = [...trade.sideA.gives, ...trade.sideB.gives]
    .flatMap((asset) => asset.kind === 'player' ? [{ key: asset.playerId, name: asset.name, position: asset.position }] : [])
  if (!players.length) return []
  const designations = await resolveCurrentInjuryDesignations({ sport: trade.sport, players }).catch(() => null)
  return designations ? players.flatMap(({ key, name }) => {
    const status = designations.get(key)?.status
    return status ? [{ key, name, status }] : []
  }) : null
}

export async function startTradeWatch(identity: Identity, now = new Date()) {
  const result = await evaluate(identity)
  if (!result.ok || !result.viewerInTrade || result.trade.status !== 'proposed' || !result.receipt.tradeAdvice) return null
  const sample = tradeWatchSample(result.receipt.tradeAdvice, result.receipt.grade, await readInjuries(result.trade))
  const data: TradeWatch = { ...identity, state: 'watching', startedAt: now.toISOString(), checkedAt: now.toISOString(),
    sample, baseline: sample, changes: [] }
  const cacheKey = keyFor(identity)
  const expiresAt = dueAt(now)
  await prisma.sportsDataCache.upsert({ where: { cacheKey }, create: { cacheKey, data, expiresAt }, update: { data, expiresAt } })
  return data
}

export async function refreshTradeWatches(now = new Date()) {
  const due = await prisma.sportsDataCache.findMany({
    where: { cacheKey: { startsWith: PREFIX }, expiresAt: { lte: now } },
    orderBy: { expiresAt: 'asc' },
    select: { cacheKey: true, data: true, expiresAt: true },
    take: 6,
  })
  await Promise.all(due.map(async (row) => {
    const where = { cacheKey: row.cacheKey, expiresAt: row.expiresAt }
    const parsed = tradeWatchSchema.safeParse(row.data)
    if (!parsed.success || parsed.data.state === 'closed' && now.getTime() - Date.parse(parsed.data.checkedAt) >= LIFE) {
      await prisma.sportsDataCache.deleteMany({ where })
      return
    }
    const current = parsed.data
    if (current.state === 'closed') return
    const write = (data: TradeWatch, expiresAt = dueAt(now)) => prisma.sportsDataCache.updateMany({ where, data: { data, expiresAt } })
    const stop = (message: string) => write({ ...current, state: 'closed', checkedAt: now.toISOString(),
      changes: [message] }, new Date(now.getTime() + LIFE))
    if (now.getTime() - Date.parse(current.startedAt) >= LIFE) {
      await stop('This watch has ended after 30 days.')
      return
    }
    const result = await evaluate(current).catch(() => null)
    if (!result) { await write(current); return }
    if (!result.ok && ['not_member', 'not_party'].includes(result.refusal.code)) {
      await prisma.sportsDataCache.deleteMany({ where })
      return
    }
    if (result.ok && (!result.viewerInTrade || result.trade.status !== 'proposed') || !result.ok && result.refusal.code === 'not_found') {
      await stop('This trade is no longer pending.')
      return
    }
    if (!result.ok || !result.receipt.tradeAdvice) {
      const changes = result.ok ? ['A fresh recommendation could not be verified.'] : [result.refusal.reason]
      await write({ ...current, checkedAt: now.toISOString(), changes })
      return
    }
    const sample = tradeWatchSample(result.receipt.tradeAdvice, result.receipt.grade, await readInjuries(result.trade))
    const previous = current.baseline ?? current.sample
    const changes = tradeWatchChanges(previous, sample)
    const injuries = sample.injuries?.length ? sample.injuries : previous.injuries ?? sample.injuries
    const baseline = { ...(changes.length ? sample : previous), ...(injuries === undefined ? {} : { injuries }) }
    await write({ ...current, sample, baseline, checkedAt: now.toISOString(),
      changes: changes.length ? changes : current.changes })
  }))
  return { examined: due.length }
}

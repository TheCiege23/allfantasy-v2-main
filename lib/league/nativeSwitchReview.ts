import { createHash } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { normalizePlayerName } from '@/lib/team-abbrev'
import { buildFullNflScoringConfig, NFL_STAT_KEYS, NFL_STAT_LABELS } from '@/lib/nfl-scoring/NflScoringPresets'
import { bridgeScoringKey } from '@/lib/nfl-scoring/scoringKeyBridge'
import type { importedNflScoring } from '@/lib/league-creation/canonical/importedNflScoring'
import type { ImportedPlayerTranslation, NativePlayerDetails } from '@/lib/league-creation/canonical/importedIdentityPlan'

type Tx = Prisma.TransactionClient
type Scoring = NonNullable<ReturnType<typeof importedNflScoring>>
export type ReviewCandidate = NativePlayerDetails & { id: string; year?: number | null; espnId?: string | null }
export type ReviewPlayer = {
  sourceId: string; name: string; teamName: string; position?: string | null; club?: string | null
  issue: 'unmatched' | 'ambiguous' | 'duplicate'
  selected?: ReviewCandidate; conflict?: boolean
}
export type ReviewScore = {
  missing: boolean; omitted: string[]; approximated: string[]; accepted: boolean
  originalRules: string[]
  detailRules: string[]
  categories: Array<{ key: string; label: string; points: number; original: number }>
}
export type SwitchReview = {
  version: string; fingerprint: string; players: ReviewPlayer[]; scoring?: ReviewScore
}
export type ReviewInput = {
  version: string
  matches: Array<{ sourceId: string; nativeId: string }>
  scoring?: { accepted: boolean; adjustments: Record<string, number> }
}

export class ReviewError extends Error {}
export const reviewPlatforms = new Set(['espn', 'mfl', 'yahoo', 'fleaflicker', 'sleeper'])
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}

// Search and validation use the same NFL directory. Historical players may only
// exist in Player, while the identity map also includes newly signed players.
export async function reviewCandidates(db: Tx, query: string | string[]): Promise<ReviewCandidate[]> {
  const ids = Array.isArray(query) ? query : null
  const term = typeof query === 'string' ? query.trim() : ''
  if (ids ? !ids.length : term.length < 2 || term.length > 80) return []
  const contains = { contains: term.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' as const }
  const normalized = normalizePlayerName(term)
  const names = normalized ? [{ normalizedName: { contains: normalized } }] : []
  const [registry, players] = await Promise.all([
    db.playerIdentityMap.findMany({
      where: { sport: 'NFL', position: { not: null }, ...(ids ? { sleeperId: { in: ids } } : {
        sleeperId: { not: null }, OR: [{ canonicalName: contains }, { sleeperId: term.toUpperCase() }, ...names],
      }) },
      select: { sleeperId: true, canonicalName: true, currentTeam: true, position: true, espnId: true },
      orderBy: { canonicalName: 'asc' }, ...(!ids ? { take: 30 } : {}),
    }),
    db.player.findMany({
      where: { sport: 'NFL', ...(ids ? { id: { in: ids } } : { OR: [{ name: contains }, { id: term.toUpperCase() }, ...names] }) },
      select: { id: true, name: true, team: true, position: true, birthYear: true, providerIds: true },
      orderBy: { name: 'asc' }, ...(!ids ? { take: 30 } : {}),
    }),
  ])
  const out = new Map<string, ReviewCandidate>()
  for (const p of players) {
    const provider = object(p.providerIds)
    if (!/^(?:[1-9]\d*|[A-Z]{2,3})$/.test(p.id) || !p.position || !p.name ||
        (provider.sleeper != null && String(provider.sleeper) !== p.id)) continue
    out.set(p.id, { id: p.id, name: p.name, team: p.team, position: p.position, year: p.birthYear,
      espnId: provider.espn ? String(provider.espn) : null })
  }
  for (const p of registry) {
    if (!p.sleeperId || !p.position || !p.canonicalName) continue
    const prev = out.get(p.sleeperId)
    out.set(p.sleeperId, { ...prev, id: p.sleeperId, name: p.canonicalName, team: p.currentTeam ?? prev?.team ?? null,
      position: p.position, espnId: p.espnId ?? prev?.espnId })
  }
  return [...out.values()]
}

// Share one value for every group of UI keys that the scoring engine
// combines, e.g. all three two-point conversions. Never offer inert keys.
const groups = new Map<string, string[]>()
for (const key of new Set<string>([...NFL_STAT_KEYS, 'te_premium'])) {
  const engine = bridgeScoringKey(key)
  if (engine) groups.set(engine, [...(groups.get(engine) ?? []), key])
}
const sharedLabels: Record<string, string> = {
  two_pt: 'Two-point conversions', fg_0_39: 'Field goals 0–39 yards', fg_50_plus: 'Field goals 50+ yards',
  fg_miss: 'Missed field goals', def_st_td: 'Return touchdowns', def_ya_450_plus: 'Yards allowed 450+',
}

function scoringReview(source: Scoring | null, stored: Record<string, unknown>, snapshot: unknown): ReviewScore {
  const raw = object(snapshot)
  const originalRules = Array.isArray(raw.rulesDetail) && raw.rulesDetail.length ? raw.rulesDetail.flatMap(entry => {
    const row = object(entry)
    if (typeof row.pointsValue !== 'number') return []
    const positions = Array.isArray(row.positions) && row.positions.length ? ' (' + row.positions.join(', ') + ')' : ''
    return [String(row.statName || row.statKey) + positions + ' · ' + row.pointsValue + (row.conditional ? ' (conditional)' : '')]
  }) : Object.entries(object(raw.rules)).filter(([, value]) => typeof value === 'number').map(([key, value]) => key + ' · ' + value)

  const rules = source?.rules ?? buildFullNflScoringConfig('af_default')
  const adjustments = object(stored.adjustments)
  const categories = [...groups].map(([engine, keys]) => {
    const key = keys[0]!
    const original = keys.reduce((points, k) => rules[k] ?? points, 0)
    const adjusted = adjustments[key]
    const points = typeof adjusted === 'number' && Number.isFinite(adjusted) && Math.abs(adjusted) <= 1000 ? adjusted : original
    const label = keys.length > 1 ? sharedLabels[engine] ?? engine.replace(/_/g, ' ') : NFL_STAT_LABELS[key] ?? key.replace(/_/g, ' ')
    return { key, label, original, points }
  })
  const detailRules: string[] = []
  const imported = (source?.pointRules ?? []).map((rule, i) => {
    const key = 'native_' + i
    const adjusted = adjustments[key]
    const points = typeof adjusted === 'number' && Number.isFinite(adjusted) && Math.abs(adjusted) <= 1000 ? adjusted : rule.points
    if (rule.needsDetail) detailRules.push(rule.label)
    const unit = rule.mode === 'once' ? 'once' : rule.mode === 'play' ? 'per play' : rule.mode === 'yards' ? 'per yard' : 'per unit'
    return { key, label: rule.label + ' · ' + unit, original: rule.points, points }
  })
  return { categories: [...imported, ...categories], detailRules, originalRules, missing: !source, omitted: source?.notScored ?? [], approximated: source?.approximated ?? [],
    accepted: stored.accepted === true }
}

export function reviewedScoring(source: Scoring | null | undefined, review?: ReviewScore): Scoring | null | undefined {
  if (!review?.accepted) return source
  const rules = { ...(source?.rules ?? buildFullNflScoringConfig('af_default')) }
  for (const row of review.categories) {
    const engine = bridgeScoringKey(row.key)
    if (engine) for (const key of groups.get(engine) ?? []) rules[key] = row.points
  }
  // Absent leaves the usual default available if a future commissioner enables the bonus.
  if (!rules.te_premium) delete rules.te_premium
  const pointRules = source?.pointRules?.map((rule, i) => ({
    ...rule, points: review.categories.find(c => c.key === 'native_' + i)?.points ?? rule.points,
  }))
  return { rules, ...(pointRules?.length ? { pointRules } : {}), enableTEPremium: !!rules.te_premium, convertedCount: source?.convertedCount ?? 0,
    notScored: review.omitted, approximated: review.approximated }
}

export async function prepareSwitchReview(db: Tx, args: {
  leagueId: string; platform: string; season: number | null; settings: Record<string, unknown>
  translated: ImportedPlayerTranslation; sourceIds: string[]; describe: (id: string) => Omit<ReviewPlayer, 'issue' | 'selected'>
  scoring?: Scoring | null
}): Promise<SwitchReview | undefined> {
  const { translated, settings, sourceIds, scoring } = args
  const ambiguous = new Set(translated.ambiguous)
  const duplicates = new Set(translated.collisions)
  const players: ReviewPlayer[] = []
  for (const id of sourceIds) {
    const native = translated.idMap.get(id)
    if (!native || ambiguous.has(id) || duplicates.has(native)) {
      players.push({ ...args.describe(id), issue: !native ? 'unmatched' : ambiguous.has(id) ? 'ambiguous' : 'duplicate' })
    }
  }
  players.sort((a, b) => a.sourceId.localeCompare(b.sourceId))
  const needsScore = scoring !== undefined && (!scoring || scoring.notScored.length > 0 || scoring.approximated.length > 0 || !!scoring.pointRules?.length)
  if (!players.length && !needsScore) return
  // A resolution belongs to this roster and rulebook. Reject stale tabs and
  // invalidate old selections when the provider supplies different evidence.
  const fingerprint = hash([args.leagueId, args.platform, args.season, players, [...sourceIds].sort(),
    needsScore ? [settings.scoringSettings, scoring] : null])
  const last = object(settings.nativeSwitchReview)
  const saved: Record<string, unknown> = last.fingerprint === fingerprint ? last : {}
  const choices = new Map<string, string>()
  if (Array.isArray(saved.matches)) for (const raw of saved.matches) {
    const row = object(raw)
    if (typeof row.sourceId === 'string' && typeof row.nativeId === 'string') choices.set(row.sourceId, row.nativeId)
  }
  if (choices.size) {
    const valid = new Map((await reviewCandidates(db, [...choices.values()])).map(p => [p.id, p]))
    for (const row of players) row.selected = valid.get(choices.get(row.sourceId) ?? '')
  }
  return { players, fingerprint, version: hash([fingerprint, saved]), ...(needsScore ? {
    scoring: scoringReview(scoring ?? null, object(saved.scoring), settings.scoringSettings),
  } : {}) }
}

export function checkedReview(input: ReviewInput, current: SwitchReview, userId: string) {
  if (input.version !== current.version) throw new ReviewError('The import or review changed. Check again before saving.')
  const sources = new Set(current.players.map(p => p.sourceId))
  const targets = new Set<string>()
  if (!Array.isArray(input.matches)) throw new ReviewError('Choose players from this import.')
  const matches = input.matches.map(row => {
    if (!row || !sources.delete(row.sourceId) || typeof row.nativeId !== 'string' || !row.nativeId || row.nativeId.length > 80)
      throw new ReviewError('Choose players from this import.')
    if (targets.has(row.nativeId)) throw new ReviewError('Two roster spots cannot use the same player.')
    targets.add(row.nativeId)
    return { sourceId: row.sourceId, nativeId: row.nativeId }
  })
  const adjustments: Record<string, number> = {}
  if (input.scoring) {
    if (!current.scoring || typeof input.scoring.accepted !== 'boolean') throw new ReviewError('Check scoring again.')
    const keys = new Set(current.scoring.categories.map(row => row.key))
    for (const [key, value] of Object.entries(object(input.scoring.adjustments))) {
      if (!keys.has(key) || typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > 1000)
        throw new ReviewError('Choose a supported scoring category and enter a valid point value.')
      adjustments[key] = value
    }
  }
  return { fingerprint: current.fingerprint, matches, scoring: { accepted: input.scoring?.accepted === true, adjustments },
    reviewedBy: userId, reviewedAt: new Date().toISOString() }
}

import 'server-only'

import { prisma } from '@/lib/prisma'
import { lastSyncByLeagueFrom, staleLeagueIds } from './outstandingIssues'
import { leagueDot, type LeagueDot } from './leagueDot'
import { guideReasonLabel, leagueTier } from './myLeaguesGuide'

/**
 * Urgency counts on the Core tabs — "how many of my leagues need me here".
 *
 * User decisions, 2026-09-14: My team (lineup problems), Trades (offers waiting on
 * you), Draft HQ (drafts live or starting within a day) and Sync (stale leagues);
 * every number is LEAGUES AFFECTED; lineup counts cached per user for 10 minutes.
 *
 * ⚠ THESE ARE CHROME, SO THEY RENDER ON EVERY /core PAGE. Each source is chosen for
 * what it costs there:
 *   - Sync and Draft HQ come from data every page already holds (the league list and
 *     the activity snapshot) — free.
 *   - My team reuses the home's own lineup facts (`getDash34Data`: empty starting
 *     slots and starters ruled out). That reads rosters and the injury feed, which
 *     the page deliberately does only on the home — so it is CACHED per user. The
 *     home refreshes the cache for nothing, since it computes those facts anyway;
 *     any other tab recomputes at most once per URGENCY_TTL_MS.
 *   - Trades counts pending Sleeper offers waiting on you. Finding one takes a
 *     provider read, which only surfaces that already scan trades perform — so this
 *     module never reads the provider. It records what those scans found, and a
 *     league whose last scan is older than the TTL simply is not counted. A stale
 *     "1 offer" for an offer already answered is worse than no badge.
 *
 * ⚠ ONE RULE PER BADGE. Stale leagues go through `staleLeagueIds`, the same function
 * the issues queue uses; lineup problems are the same fields the home's brief reads.
 * A badge that disagreed with the screen it links to would train people to ignore it.
 */

export const URGENCY_KEY_PREFIX = 'core-urgency:v1:'
// Lineup and offer writers must not rewrite one another's state. Keep the old
// offer key so rolling deployments and existing pending-offer scans remain readable.
export const LINEUP_URGENCY_KEY_PREFIX = 'core-lineup-urgency:v1:'
export const URGENCY_TTL_MS = 10 * 60_000
export const DRAFT_SOON_MS = 24 * 3_600_000
const CACHE_ROW_TTL_MS = 60 * 60_000

export type LineupLeague = {
  id: string
  emptyStarters?: number | null
  hurtStarters?: number | null
  /** The 34a ranker's own fields, when the caller has them: what /leagues sorts into "Needs you" by. */
  priority?: 'urgent' | 'draft' | null
  chips?: ReadonlyArray<{ label: string; tone?: string | null }> | null
}

/**
 * A league's mark on the league list: the SAME dot /leagues draws (leagueDot.ts over myLeaguesGuide's
 * tier), and the chip label it leads with. The rail and the pager used to decide "Needs you" from the
 * lineup and offer lists alone, so a draft under way or a questionable starter had a dot on /leagues
 * and nothing on the rail (audit, 2026-12-03).
 */
export type LeagueMark = { dot: LeagueDot; reason: string | null }

/** Only leagues that have a dot — the rest need nothing, which is the common case. */
export function leagueMarksOf(leagues: LineupLeague[]): Record<string, LeagueMark> {
  const out: Record<string, LeagueMark> = {}
  for (const l of leagues) {
    const reason = guideReasonLabel(l.chips)
    const dot = leagueDot({ tier: leagueTier(l), priority: l.priority ?? null, chips: l.chips ?? null, reason })
    if (dot) out[l.id] = { dot, reason }
  }
  return out
}

export type UrgencyCache = {
  version: 1
  /** Whole-portfolio lineup read: leagues with an empty starting slot or a starter ruled out. */
  lineup: { at: string; leagueIds: string[]; marks?: Record<string, LeagueMark> } | null
  /** Per league, from the last trade scan that answered for it. */
  offers: Record<string, { at: string; waiting: number }>
}

export type UrgencyBadges = {
  myTeam: number | null
  trades: number | null
  draftHq: number | null
  sync: number | null
  /**
   * WHICH leagues the My team and Trades counts are made of, so the league list can flag each one
   * (a dot on the crest, "Fix lineup" / "Trade offer" on the card). Same facts, same freshness rule
   * as the counts: null when the lineup facts are unknown, never an empty list standing in for one.
   */
  lineupLeagueIds?: string[] | null
  offerLeagueIds?: string[]
  /**
   * Each league's /leagues dot (leagueMarksOf). Null when the lineup facts are unknown OR the cached
   * read predates marks — the shell then falls back to the lineup and offer lists, never to "nothing".
   */
  leagueMarks?: Record<string, LeagueMark> | null
}

export function lineupLeagueIds(leagues: LineupLeague[]): string[] {
  return leagues.filter((l) => (l.emptyStarters ?? 0) > 0 || (l.hurtStarters ?? 0) > 0).map((l) => l.id)
}

export function draftLeagueIds(
  leagues: Array<{ id: string; draftDate?: string | Date | null }>,
  liveDraftLeagueIds: string[],
  now: Date,
): string[] {
  const ids = new Set(liveDraftLeagueIds)
  for (const l of leagues) {
    if (!l.draftDate) continue
    const at = new Date(l.draftDate).getTime()
    if (Number.isFinite(at) && at > now.getTime() && at - now.getTime() <= DRAFT_SOON_MS) ids.add(l.id)
  }
  return [...ids]
}

export function isFresh(at: string | null | undefined, now: Date, ttlMs = URGENCY_TTL_MS): boolean {
  if (!at) return false
  const t = new Date(at).getTime()
  return Number.isFinite(t) && t <= now.getTime() && now.getTime() - t < ttlMs
}

const countOrNull = (n: number): number | null => (n > 0 ? n : null)

function emptyCache(): UrgencyCache {
  return { version: 1, lineup: null, offers: {} }
}

function asCache(value: unknown): UrgencyCache {
  const v = value as Partial<UrgencyCache> | null
  if (!v || v.version !== 1) return emptyCache()
  return {
    version: 1,
    lineup: v.lineup && typeof v.lineup.at === 'string' && Array.isArray(v.lineup.leagueIds) ? v.lineup : null,
    offers: v.offers && typeof v.offers === 'object' ? (v.offers as UrgencyCache['offers']) : {},
  }
}

async function readCache(userId: string, prefix = URGENCY_KEY_PREFIX): Promise<UrgencyCache> {
  const row = await prisma.sportsDataCache
    .findUnique({ where: { cacheKey: `${prefix}${userId}` }, select: { data: true } })
    .catch(() => null)
  return asCache(row?.data)
}

async function writeCache(userId: string, cache: UrgencyCache, now: Date, prefix = URGENCY_KEY_PREFIX): Promise<void> {
  const data = cache as unknown as object
  const expiresAt = new Date(now.getTime() + CACHE_ROW_TTL_MS)
  await prisma.sportsDataCache
    .upsert({
      where: { cacheKey: `${prefix}${userId}` },
      update: { data, expiresAt },
      create: { cacheKey: `${prefix}${userId}`, data, expiresAt },
    })
    .catch(() => undefined)
}

/**
 * Record what a trade scan found. Only leagues whose scan ANSWERED are passed; each
 * replaces that league's entry, and every other league keeps its own timestamp.
 */
export async function recordPendingOffers(
  userId: string,
  scanned: Array<{ leagueId: string; waiting: number }>,
  now: Date,
): Promise<void> {
  if (scanned.length === 0) return
  const cache = await readCache(userId)
  for (const s of scanned) cache.offers[s.leagueId] = { at: now.toISOString(), waiting: Math.max(0, s.waiting) }
  /* Expired entries can never count again; dropping them keeps the row small. */
  for (const [id, entry] of Object.entries(cache.offers)) {
    if (!isFresh(entry.at, now)) delete cache.offers[id]
  }
  await writeCache(userId, cache, now)
}

/**
 * Which leagues need you, READ FROM THE BADGE CACHE ONLY — for a surface that wants the per-league
 * flags (the /league workspace rail) without paying to recompute the lineup facts, which is the home
 * summary's job. Same facts and the same 10-minute freshness rule as the tab badges: an unknown or
 * stale lineup read is null, never an empty list, so a flag is never shown from an old answer.
 */
export async function readUrgencyLeagueIds(
  userId: string,
  now: Date = new Date(),
): Promise<{ lineupLeagueIds: string[] | null; offerLeagueIds: string[]; leagueMarks: Record<string, LeagueMark> | null }> {
  const [cache, lineupCache] = await Promise.all([readCache(userId), readCache(userId, LINEUP_URGENCY_KEY_PREFIX)])
  const lineup = lineupCache.lineup && isFresh(lineupCache.lineup.at, now)
    ? lineupCache.lineup
    : cache.lineup && isFresh(cache.lineup.at, now)
      ? cache.lineup
      : null
  const offerLeagueIds = Object.entries(cache.offers)
    .filter(([, entry]) => entry.waiting > 0 && isFresh(entry.at, now))
    .map(([id]) => id)
  const marks = lineup?.marks
  return { lineupLeagueIds: lineup ? lineup.leagueIds : null, offerLeagueIds, leagueMarks: marks && typeof marks === 'object' ? marks : null }
}

export async function getUrgencyBadges(input: {
  userId: string
  /** The leagues the user plays — every count is scoped to these. */
  leagues: Array<{ id: string; platform?: string | null; draftDate?: string | Date | null; lastSyncedAt?: Date | string | null }>
  liveDraftLeagueIds: string[]
  pausedSyncLeagueIds?: ReadonlySet<string> | null
  now: Date
  /** The home already computed these; passing them refreshes the cache for free. */
  lineupLeagues?: LineupLeague[] | null
  /** Recomputes lineup facts when the cache is stale. Called at most once per TTL per user. */
  loadLineupLeagues: () => Promise<LineupLeague[] | null>
}): Promise<UrgencyBadges> {
  const { userId, leagues, now } = input
  const played = new Set(leagues.map((l) => l.id))
  const [cache, lineupCache] = await Promise.all([
    readCache(userId), readCache(userId, LINEUP_URGENCY_KEY_PREFIX),
  ])
  // A fresh new row wins. During rollout, reuse a still-fresh old lineup row
  // until the first home/recompute writes the dedicated key.
  if (lineupCache.lineup && isFresh(lineupCache.lineup.at, now)) cache.lineup = lineupCache.lineup

  let lineupIds: string[] | null = null
  let marks: Record<string, LeagueMark> | null = null
  if (input.lineupLeagues) {
    lineupIds = lineupLeagueIds(input.lineupLeagues)
    marks = leagueMarksOf(input.lineupLeagues)
    cache.lineup = { at: now.toISOString(), leagueIds: lineupIds, marks }
    await writeCache(userId, { version: 1, lineup: cache.lineup, offers: {} }, now, LINEUP_URGENCY_KEY_PREFIX)
  } else if (cache.lineup && isFresh(cache.lineup.at, now)) {
    lineupIds = cache.lineup.leagueIds
    marks = cache.lineup.marks && typeof cache.lineup.marks === 'object' ? cache.lineup.marks : null
  } else {
    const loaded = await input.loadLineupLeagues().catch(() => null)
    if (loaded) {
      lineupIds = lineupLeagueIds(loaded)
      marks = leagueMarksOf(loaded)
      cache.lineup = { at: now.toISOString(), leagueIds: lineupIds, marks }
      await writeCache(userId, { version: 1, lineup: cache.lineup, offers: {} }, now, LINEUP_URGENCY_KEY_PREFIX)
    }
  }

  const offerLeagueIds = Object.entries(cache.offers)
    .filter(([id, entry]) => played.has(id) && entry.waiting > 0 && isFresh(entry.at, now))
    .map(([id]) => id)
  const offerCount = offerLeagueIds.length

  return {
    /* Unknown (no fresh cache and the reload failed) is null — no badge, not a zero. */
    myTeam: lineupIds ? countOrNull(lineupIds.filter((id) => played.has(id)).length) : null,
    lineupLeagueIds: lineupIds ? lineupIds.filter((id) => played.has(id)) : null,
    offerLeagueIds,
    leagueMarks: marks ? Object.fromEntries(Object.entries(marks).filter(([id]) => played.has(id))) : null,
    trades: countOrNull(offerCount),
    draftHq: countOrNull(draftLeagueIds(leagues, input.liveDraftLeagueIds, now).filter((id) => played.has(id)).length),
    sync: input.pausedSyncLeagueIds === null ? null : countOrNull(staleLeagueIds(
      leagues.filter((l) => !input.pausedSyncLeagueIds?.has(l.id)), lastSyncByLeagueFrom(leagues), now,
    ).length),
  }
}

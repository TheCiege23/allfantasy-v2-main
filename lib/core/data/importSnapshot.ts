import type { weeklyInputs } from './feeds'
import { createHash } from 'node:crypto'
import type { CanonicalImportBundle, NormalizedImportResult } from '@/lib/league-import/types'
import type { ResolutionResult } from '@/lib/shared-services/player-identity/types'

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
      .map(([key, entry]) => [key, canonical(entry)]))
  }
  return value
}

export function rulesVersion(rules: unknown) {
  return createHash('sha256').update(JSON.stringify(canonical(rules))).digest('hex')
}

export function importedPlayerIds(data: NormalizedImportResult) {
  return [...new Set(data.rosters.flatMap(r => [...r.player_ids, ...r.starter_ids,
    ...r.reserve_ids ?? [], ...r.taxi_ids ?? [], ...r.devy_ids ?? []]))].filter(id => id && id !== '0')
}

function timestamp(value?: string) {
  const time = value ? Date.parse(value) : NaN
  return Number.isFinite(time) ? new Date(time).toISOString() : null
}

/** Archive source IDs only. No credentials, owner profiles, private notes or full provider payloads. */
export function importSnapshot(leagueId: string, data: NormalizedImportResult, bundle: CanonicalImportBundle,
  matches: ResolutionResult[], observedAt: Date,
  projections: Awaited<ReturnType<typeof weeklyInputs>> | null = null) {
  const { league, source } = data
  const settings = bundle.settingsSnapshot
  const rules = {
    season: league.season, sport: league.sport.toUpperCase(), teams: league.leagueSize,
    leagueType: bundle.inferredLeagueType, concept: bundle.inferredConcept,
    dynasty: league.isDynasty, keeper: league.is_keeper ?? null,
    scoring: settings.scoringSettings, statRules: data.scoring?.rules ?? [],
    lineup: settings.rosterSettings, startingSlots: league.roster_positions ?? null,
    playoffs: settings.playoffSettings, waivers: settings.waiverSettings,
    regularSeasonLength: league.regular_season_length ?? null,
    playoffReseed: league.playoff_reseed ?? null, playoffRoundType: league.playoff_round_type ?? null,
    minimumBid: league.waiver_bid_min ?? null,
  }
  const players = importedPlayerIds(data).map((id, i) => {
    const result = i < matches.length ? matches[i] : undefined
    const player = result?.player
    // A SportsPlayer catalog hit is useful for display but is not a canonical join.
    const verified = result?.input.sourceId === id && result.input.provider === source.source_provider &&
      player?.sport === rules.sport && !player.canonicalPlayerId.startsWith('sportsplayer:') &&
      result.confidence === 'direct'
    return { id, canonicalId: verified && player ? player.canonicalPlayerId : null,
      sleeperId: verified && rules.sport === 'NFL' ? player?.providerIds.sleeper ?? null : null,
      evidence: result?.source ?? 'unchecked', confidence: result?.confidence ?? 'unresolved' }
  })
  const drafts = new Map((data.drafts ?? []).map(d => [d.source_draft_id, d.start_time]))
  const picks = (data.draft_picks ?? []).map(p => {
    const start = p.source_draft_id ? drafts.get(p.source_draft_id) : null
    return {
      draft: p.source_draft_id ?? null, season: p.season ?? league.season, round: p.round, pick: p.pick_no,
      team: p.source_roster_id, player: p.source_player_id,
      // A draft start is not the player's pick time.
      draftStartedAt: start && Number.isFinite(start) && start > 1e12 && start < 8.64e15 ? new Date(start).toISOString() : null,
    }
  })
  const transactions = (data.transactions ?? []).map(t => ({
    id: t.source_transaction_id, type: t.type, status: t.status, week: t.week ?? null,
    createdAt: timestamp(t.created_at), completedAt: timestamp(t.completed_at),
    updatedAt: timestamp(t.status_updated_at), teams: t.roster_ids, adds: t.adds ?? {}, drops: t.drops ?? {},
    picks: t.draft_picks ?? [], budget: t.waiver_budget ?? [],
  }))
  return {
    version: 1 as const, leagueId, provider: source.source_provider, observedAt: observedAt.toISOString(),
    use: 'league_only' as const, aggregateConsent: false, rules, rulesVersion: rulesVersion(rules),
    players, rosters: data.rosters.map(r => ({
      team: r.source_team_id, players: r.player_ids, starters: r.starter_ids, reserve: r.reserve_ids ?? [],
      taxi: r.taxi_ids ?? [], devy: r.devy_ids ?? [], priority: r.waiver_priority ?? null,
      faab: r.faab_remaining ?? null,
    })),
    // Store the calendar without results. A score must have its own observation time.
    schedule: (data.schedule ?? []).flatMap(w => w.matchups.map(m => ({
      season: w.season, week: w.week, home: m.roster_id_1, away: m.roster_id_2,
    }))),
    picks, transactions, projections,
  }
}

export type ImportSnapshot = ReturnType<typeof importSnapshot>

/** Both ingestion and occurrence must be known by the requested instant. */
export function replayImport(snapshot: ImportSnapshot, completedAt: Date, asOf: Date) {
  const cutoff = asOf.getTime()
  const known = (stamp: string | null) => stamp !== null && Date.parse(stamp) <= cutoff
  if (!(completedAt.getTime() <= cutoff) || !known(snapshot.observedAt) ||
      snapshot.version !== 1 || snapshot.rulesVersion !== rulesVersion(snapshot.rules)) return null
  return {
    ...snapshot,
    projections: snapshot.projections?.filter(row => known(row.asOf) && known(row.fetchedAt)) ?? null,
    transactions: snapshot.transactions.filter(t => known(t.createdAt) &&
      (!t.completedAt || known(t.completedAt)) && (!t.updatedAt || known(t.updatedAt))),
    picks: snapshot.picks.filter(p => !p.draftStartedAt || known(p.draftStartedAt)),
  }
}

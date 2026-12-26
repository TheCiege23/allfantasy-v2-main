import { proveVacancies, type Vacancy } from './SleeperRecoveryEvidence'
import { lateStartWeek } from './SleeperSeasonEvidence'
import type { SleeperRoster, SleeperTransaction } from '@/lib/sleeper-client'
import { historyDigest } from './SleeperHistoryVerification'
import { prisma } from '@/lib/prisma'
import type { SleeperLeague, SleeperMatchup } from '@/lib/sleeper-client'

type Week = { week: number; matchups: SleeperMatchup[] }
type Player = { id: string; bucket: 'starter' | 'bench'; rosterId: string }
type Game = {
  week: number; rosterId: string; matchupId: number | null
  pointsFor: number; pointsAgainst: number; win: number
  /** The commissioner set a score in this game by hand, so a 0 is its result and not a missing one. */
  official: boolean
}
type Snapshot = { week: number; rosterId: string; players: Player[]; starters: Player[]; bench: Player[] }

export function sleeperScore(row: SleeperMatchup) {
  return row.custom_points ?? row.points ?? 0
}

/**
 * Sleeper answered for every week, and its answer has no lineup or no scores (2026-12-25).
 * Nothing on our side can fill these, so the season is saved with its gaps named instead of failing
 * on every refresh. It stays partial and is still retried. A short team list is not one of them.
 */
export function isSourceGap(issue: string) {
  return issue.startsWith('missing roster ') || issue.startsWith('missing week ') || issue === 'no scored weeks'
}

export function hasWeeklyArchive(metadata: unknown, externalId: string) {
  const stamp = (metadata as { sleeperWeeksV1?: { id?: string; complete?: boolean } } | null)?.sleeperWeeksV1
  return stamp?.id === externalId && stamp.complete === true
}

// A matchup is the historical lineup. Today's roster cannot tell us which
// players were benched, traded or dropped during an earlier week.
export function buildWeeklyArchive(league: SleeperLeague, weeks: Week[], vacancies: Vacancy[] = [], openedAt?: number) {
  const games: Game[] = []
  const snapshots: Snapshot[] = []
  const issues: string[] = []
  let eliminatedSlots = 0
  const finished = league.status === 'complete'
  const first = openedAt ?? Math.max(1, Number(league.settings?.start_week) || 1)
  const playoffs = Number(league.settings?.playoff_week_start)
  const last = Math.max(0, ...weeks.filter(w => w.matchups.some(m => sleeperScore(m) !== 0)).map(w => w.week))
  // A guillotine team can stay in the schedule after being cut. Require
  // a real earlier lineup and a continuous empty suffix, even for paired games.
  const active = (m: SleeperMatchup) => sleeperScore(m) !== 0 ||
    [...(m.players ?? []), ...(m.starters ?? [])].some(id => id && id !== '0')
  // Some leagues reset eliminated teams for a consolation week. Only
  // recognize a group return after several separate rounds of cuts.
  const returns = new Set<number>()
  const firstAbsences = new Set<number>()
  const played = new Set<number>()
  let absent = new Set<number>()
  for (const { week, matchups } of [...weeks].sort((a, b) => a.week - b.week)) {
    if (week < first || week > last || !matchups.some(m => sleeperScore(m) !== 0)) continue
    const returning = matchups.filter(m => active(m) && absent.has(m.roster_id))
    if (returning.length >= 3 && firstAbsences.size >= 3) returns.add(week)
    const next = new Set<number>()
    for (const m of matchups) {
      if (active(m)) played.add(m.roster_id)
      else if (played.has(m.roster_id)) {
        next.add(m.roster_id)
        if (!absent.has(m.roster_id)) firstAbsences.add(week)
      }
    }
    absent = next
  }
  const cuts = new Map<number, number>()
  for (const { week, matchups } of weeks) {
    if (week >= first && week <= last && !returns.has(week)) for (const m of matchups) {
      if (active(m)) cuts.set(m.roster_id, Math.max(week, cuts.get(m.roster_id) ?? 0))
    }
  }
  const cutWeeks = new Set([...cuts.values()].filter(w => w < last))
  const elimination = /\b(?:guillotine|guilly|chopping block)\b/i.test(league.name ?? '') || cutWeeks.size >= 4 || returns.size > 0
  const requiredThrough = Math.max(last, finished && playoffs > 1 && playoffs <= 19 ? playoffs - 1 : 0)
  for (let week = first; week <= requiredThrough; week++) {
    if (!weeks.some(w => w.week === week && w.matchups.some(m => sleeperScore(m) !== 0))) issues.push('missing week ' + week)
  }
  if (finished && !last) issues.push('no scored weeks')
  for (const { week, matchups } of weeks) {
    if (!matchups.length || week < first || week > last) continue
    if (!matchups.some(m => sleeperScore(m) !== 0)) continue
    const seen = new Set(matchups.map(m => m.roster_id))
    if (seen.size !== matchups.length || matchups.some(m => !Number.isInteger(m.roster_id) || m.roster_id <= 0 ||
      !Number.isFinite(m.custom_points ?? m.points))) {
      throw new Error('Invalid or duplicate Sleeper matchup in week ' + week)
    }
    const regular = !playoffs || week < playoffs
    if (regular && league.total_rosters && seen.size < league.total_rosters && week <= requiredThrough) {
      issues.push('incomplete team list in week ' + week)
      continue
    }
    for (const m of matchups) {
      const rosterId = String(m.roster_id)
      const paired = m.matchup_id ? matchups.filter(other => other.matchup_id === m.matchup_id) : []
      const opponent = paired.length === 2 ? paired.find(other => other !== m) : undefined
      const pointsFor = sleeperScore(m)
      const pointsAgainst = opponent ? sleeperScore(opponent) : 0
      games.push({ week, rosterId, matchupId: opponent ? m.matchup_id : null,
        pointsFor, pointsAgainst, win: opponent && pointsFor > pointsAgainst ? 1 : 0,
        official: m.custom_points != null || opponent?.custom_points != null })

      // Never project today's squad onto unplayed future games or infer IR/taxi status.
      if (!Array.isArray(m.players) || !m.players.some(id => id && id !== '0') || !Array.isArray(m.starters)) {
        const playedThrough = cuts.get(m.roster_id)
        const eliminated = elimination && playedThrough != null && playedThrough < week && !active(m)
        const vacancy = vacancies.find(v => v.rosterId === m.roster_id && v.from <= week && v.through >= week)
        if (vacancy?.reason === 'cleared') continue
        if (eliminated || vacancy?.reason === 'chopped') eliminatedSlots++
        else if (regular || opponent) issues.push('missing roster ' + rosterId + ' in week ' + week)
        continue
      }
      const starting = new Set(m.starters.filter(id => id && id !== '0'))
      const ids = new Set([...m.players, ...starting].filter(id => id && id !== '0'))
      const players: Player[] = Array.from(ids, id => ({ id, rosterId, bucket: starting.has(id) ? 'starter' : 'bench' }))
      snapshots.push({ week, rosterId, players,
        starters: Array.from(starting, id => ({ id, rosterId, bucket: 'starter' as const })),
        bench: players.filter(p => p.bucket === 'bench') })
    }
  }
  return { games, snapshots, issues, eliminatedSlots, from: first }
}

// WeeklyMatchup is shared by external league ID. Warehouse snapshots belong
// to one AllFantasy league. Retry only updates our own deterministic snapshot IDs.
export async function persistWeeklyArchive(leagueId: string, source: SleeperLeague, weeks: Week[], sport: string,
  evidence?: { rosters: SleeperRoster[]; load: () => Promise<SleeperTransaction[] | null> }) {
  let archive = buildWeeklyArchive(source, weeks)
  const openedAt = evidence && archive.issues.some(i => i.startsWith('missing week '))
    ? lateStartWeek(source, evidence.rosters, weeks) : undefined
  if (openedAt) archive = buildWeeklyArchive(source, weeks, [], openedAt)
  const extra = evidence && ((!archive.games.length && source.status === 'complete') ||
    (archive.games.length && evidence.rosters.some(t => !t.owner_id)))
    ? await import('./readSleeperSeasonEvidence').then(m =>
      m.readSeasonEvidence(leagueId, source, evidence.rosters, weeks, evidence.load))
      .catch((): import('./SleeperSeasonEvidence').SeasonEvidence => ({}))
    : undefined
  if (extra?.inactive) archive.issues = []
  let vacancies: Vacancy[] = []
  if (evidence && archive.issues.some(i => i.startsWith('missing roster '))) {
    const feed = await evidence.load()
    vacancies = proveVacancies(weeks, evidence.rosters, feed ?? []).filter(v =>
      archive.issues.some(issue => {
        const prefix = 'missing roster ' + v.rosterId + ' in week '
        const week = Number(issue.slice(prefix.length))
        return issue.startsWith(prefix) && week >= v.from && week <= v.through
      }))
    if (vacancies.length) archive = buildWeeklyArchive(source, weeks, vacancies, openedAt)
  }
  const { games, snapshots, issues, eliminatedSlots, from } = archive
  const season = Number(source.season)
  const externalId = source.league_id
  if (!Number.isInteger(season) || season < 2000 || !externalId) throw new Error('Invalid Sleeper season')
  const writes = []
  if (games.length) writes.push(prisma.$executeRaw`
    INSERT INTO "WeeklyMatchup" ("id","leagueId","seasonYear","week","rosterId","matchupId","game","pointsFor","pointsAgainst","win","updatedAt")
    SELECT concat('sl:', ${externalId}::text, ':', ${season}::int, ':', w.week, ':', w."rosterId"),
      ${externalId}, ${season}::int, w.week, w."rosterId", w."matchupId", 1, w."pointsFor", w."pointsAgainst", w.win, NOW()
    FROM jsonb_to_recordset(${JSON.stringify(games)}::jsonb)
      AS w(week int, "rosterId" text, "matchupId" int, "pointsFor" float8, "pointsAgainst" float8, win int)
    ON CONFLICT ("leagueId","seasonYear","week","rosterId","game") DO UPDATE SET
      "matchupId"=EXCLUDED."matchupId", "pointsFor"=EXCLUDED."pointsFor",
      "pointsAgainst"=EXCLUDED."pointsAgainst", "win"=EXCLUDED."win", "updatedAt"=NOW()
    WHERE EXCLUDED."pointsFor" <> 0 OR EXCLUDED."pointsAgainst" <> 0
       OR ("WeeklyMatchup"."pointsFor" = 0 AND "WeeklyMatchup"."pointsAgainst" = 0)
  `)
  // The upsert above never lets a 0-0 replace a real score. One the commissioner set to 0 has to.
  const zeroed = games.filter(g => g.official && !g.pointsFor && !g.pointsAgainst)
  if (zeroed.length) writes.push(prisma.$executeRaw`
    UPDATE "WeeklyMatchup" m SET "matchupId"=w."matchupId", "pointsFor"=0, "pointsAgainst"=0, "win"=0, "updatedAt"=NOW()
    FROM jsonb_to_recordset(${JSON.stringify(zeroed)}::jsonb) AS w(week int, "rosterId" text, "matchupId" int)
    WHERE m."leagueId"=${externalId} AND m."seasonYear"=${season}::int AND m.game=1
      AND m.week=w.week AND m."rosterId"=w."rosterId" AND (m."pointsFor" <> 0 OR m."pointsAgainst" <> 0)
  `)
  if (snapshots.length) writes.push(prisma.$executeRaw`
    INSERT INTO "dw_roster_snapshots" ("snapshotId","leagueId","teamId","sport","weekOrPeriod","season","roster_players","lineup_players","bench_players")
    SELECT concat('sl:', ${leagueId}::text, ':', ${season}::int, ':', w.week, ':', w."rosterId"),
      ${leagueId}, w."rosterId", ${sport}, w.week, ${season}::int, w.players, w.starters, w.bench
    FROM jsonb_to_recordset(${JSON.stringify(snapshots)}::jsonb)
      AS w(week int, "rosterId" text, players jsonb, starters jsonb, bench jsonb)
    ON CONFLICT ("snapshotId") DO UPDATE SET "roster_players"=EXCLUDED."roster_players",
      "lineup_players"=EXCLUDED."lineup_players", "bench_players"=EXCLUDED."bench_players"
  `)
  if (writes.length) await prisma.$transaction(writes)
  return { ...extra, id: externalId, from, complete: source.status === 'complete' && issues.length === 0,
    hs: historyDigest(games.map(g => g.week + ':' + g.rosterId + ':' + Math.round(g.pointsFor * 100))),
    hp: historyDigest(snapshots.map(s => s.week + ':' + s.rosterId + ':' + s.players.map(p => p.id).sort().join(','))),
    hl: historyDigest(snapshots.map(s => s.week + ':' + s.rosterId + ':' + s.starters.map(p => p.id).sort().join(','))),
    games: games.length, snapshots: snapshots.length, issues, eliminatedSlots, vacancies,
    ...(openedAt ? { openedAt } : {}) }
}

/** A preview only saw one season. Publish totals from the saved, verified chain. */
export async function publishSleeperCoverage(
  leagueId: string,
  archive: import('@/lib/dynasty-import/sleeper-historical').SleeperTradeArchive,
  success: boolean,
  counts?: { snapshots: number; trades: number; weeksVerified?: boolean; tradesVerified?: boolean },
) {
  const rows = await prisma.leagueDynastySeason.findMany({
    where: { leagueId, provider: 'sleeper' },
    select: { season: true, platformLeagueId: true, metadata: true },
  })
  let snapshots = 0
  let trades = 0
  let verified = success && archive.size > 0
  for (const [id, source] of archive) {
    const row = rows.find(r => r.season === source.season && r.platformLeagueId === id)
    const meta = row?.metadata as {
      sleeperWeeksV1?: { id: string; snapshots: number }
      sleeperTradeScanV1?: string; completedTrades?: number
    } | null
    const weeks = meta?.sleeperWeeksV1
    if (!weeks || weeks.id !== id || meta?.sleeperTradeScanV1 !== id ||
        typeof meta.completedTrades !== 'number' ||
        (source.status === 'complete' && !hasWeeklyArchive(meta, id))) {
      verified = false
      break
    }
    snapshots += weeks.snapshots
    trades += meta.completedTrades
  }
  // Update only these keys. An overlapping sync may have changed unrelated settings.
  if (counts?.weeksVerified) snapshots = counts.snapshots
  if (counts?.tradesVerified) trades = counts.trades
  const rosters = verified || counts?.weeksVerified ? { state: snapshots ? 'full' : 'missing', count: snapshots } : { state: 'partial', count: counts?.snapshots }
  const history = verified || counts?.tradesVerified ? { state: 'full', count: trades } : { state: 'partial', count: counts?.trades }
  const prior = verified ? { state: 'full', count: archive.size - 1 } : { state: 'partial', count: Math.max(0, archive.size - 1) }
  await prisma.$executeRaw`
    UPDATE "leagues" SET settings = jsonb_set(jsonb_set(jsonb_set(settings,
      '{import_coverage,historicalRosterSnapshots}', ${JSON.stringify(rosters)}::jsonb, true),
      '{import_coverage,tradeHistory}', ${JSON.stringify(history)}::jsonb, true),
      '{import_coverage,previousSeasons}', ${JSON.stringify(prior)}::jsonb, true)
    WHERE id = ${leagueId} AND platform = 'sleeper' AND jsonb_typeof(settings->'import_coverage') = 'object'
  `
  return verified
}

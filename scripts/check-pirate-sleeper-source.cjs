// Read-only rehearsal. Use the app's fetcher and mapper in memory; print counts only.
// node --conditions=react-server --import tsx scripts/check-pirate-sleeper-source.cjs <league-id>
const { isDeepStrictEqual: same } = require('node:util')
const { SleeperAdapter } = require('../lib/league-import/adapters/sleeper/SleeperAdapter.ts')
const { fetchSleeperLeagueForImport } = require('../lib/league-import/sleeper/SleeperLeagueFetchService.ts')

const validId = (id) => typeof id === 'string' && /^[1-9]\d{5,21}$/.test(id)
const ids = (list) => (list ?? []).map(String)
const list = (items) => items ?? []
const distinct = (values) => new Set(values).size === values.length

async function checkPortrait(avatar) {
  if (!/^[a-z0-9_-]{1,128}$/i.test(avatar)) return false
  const response = await fetch('https://sleepercdn.com/avatars/thumbs/' + avatar, {
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
  })
  const reader = response.body?.getReader()
  try {
    if (!response.ok || !response.headers.get('content-type')?.startsWith('image/')) return false
    return Boolean((await reader?.read())?.value?.length)
  } finally {
    await reader?.cancel()
  }
}

async function inspectSeason(raw, preview, portrait = checkPortrait, historical = false) {
  const problems = new Set()
  const check = (ok, reason) => {
    if (!ok) problems.add(reason)
  }
  const { league, users = [], rosters = [] } = raw
  const { settings = {}, scoring_settings: scoring = {} } = league
  const teams = new Map(preview.rosters.map((t) => [t.source_team_id, t]))
  const managers = new Map(users.map((u) => [u.user_id, u]))
  const expected = Number(league.total_rosters)
  check(!raw.fetchWarnings?.length, 'partial provider response')
  check(
    expected > 0 &&
      rosters.length === expected &&
      teams.size === expected &&
      preview.rosters.length === expected &&
      distinct(rosters.map((r) => String(r.roster_id))),
    'team count or duplicate team',
  )
  check(distinct(rosters.map((r) => r.owner_id).filter(Boolean)), 'duplicate primary manager')
  check(managers.size === users.length, 'duplicate manager record')
  const players = rosters.flatMap((r) => ids(r.players))
  check(distinct(players), 'duplicate player ownership')
  const unresolved = players.filter((id) => !raw.playerMap?.[id]?.name?.trim()).length
  check(!unresolved, 'unresolved players')
  let starters = 0,
    reserves = 0,
    taxi = 0,
    portraits = 0,
    loaded = 0,
    owners = 0,
    coOwners = 0
  const images = new Map()
  for (const r of rosters) {
    check(list(r.players).length > 0 || league.status === 'pre_draft', 'empty roster')
    const t = teams.get(String(r.roster_id))
    const user = managers.get(r.owner_id)
    if (user && r.owner_id && t?.source_manager_id === r.owner_id) owners++
    else check(historical && !r.owner_id && t?.is_orphan && !t.source_manager_id, 'missing or mismatched manager')
    coOwners += list(r.co_owners).length
    check(same(ids(r.co_owners), ids(t?.co_owner_ids)), 'co-owner mismatch')
    const avatar = user?.avatar
    check(t?.avatar_url === (avatar ? 'https://sleepercdn.com/avatars/thumbs/' + avatar : null), 'portrait assignment')
    if (avatar) {
      portraits++
      if (!images.has(avatar)) images.set(avatar, await portrait(avatar).catch(() => false))
      if (images.get(avatar)) loaded++
      else check(false, 'portrait unavailable')
    }
    const lineup = list(r.starters).map((s) => s || '0')
    const active = lineup.filter((s) => s !== '0')
    const slotted = [...active, ...list(r.reserve), ...list(r.taxi)]
    starters += active.length
    reserves += list(r.reserve).length
    taxi += list(r.taxi).length
    check(distinct(slotted) && slotted.every((s) => list(r.players).includes(s)), 'invalid slot membership')
    check(
      same(ids(r.players), ids(t?.player_ids)) &&
        same(lineup, t?.starter_ids) &&
        same(ids(r.reserve), ids(t?.reserve_ids)) &&
        same(ids(r.taxi), ids(t?.taxi_ids)),
      'roster slot mismatch',
    )
    const standing = preview.standings.find((s) => s.source_team_id === String(r.roster_id))
    check(
      ['wins', 'losses', 'ties'].every((k) => standing?.[k] === (r.settings?.[k] ?? 0)) &&
        standing?.points_for === (r.settings?.fpts ?? 0) + (r.settings?.fpts_decimal ?? 0) / 100,
      'standings mismatch',
    )
  }
  const mapped = preview.league
  check(
    mapped.leagueSize === expected &&
      mapped.season === Number(league.season) &&
      mapped.status === league.status &&
      list(league.roster_positions).length > 0 &&
      same(mapped.roster_positions, league.roster_positions),
    'league or lineup settings',
  )
  const fields = {
    type: 'sleeper_league_type',
    playoff_teams: 'playoff_team_count',
    playoff_week_start: 'playoff_start_week',
    reserve_slots: 'reserve_slots',
    waiver_budget: 'faab_budget',
    trade_deadline: 'trade_deadline_week',
  }
  for (const [key, field] of Object.entries(fields)) {
    if (settings[key] != null) check(mapped[field] === Number(settings[key]), 'setting ' + key)
  }
  const rules = Object.fromEntries(list(preview.scoring?.rules).map((r) => [r.stat_key, r.points_value]))
  check(Object.keys(scoring).length > 0 && same(scoring, rules), 'scoring rules')
  check(
    same(
      list(raw.transactions).map((t) => [t.transaction_id, t.week, t.type, t.status]),
      list(preview.transactions).map((t) => [t.source_transaction_id, t.week, t.type, t.status]),
    ),
    'transaction history',
  )
  check(
    same(
      list(raw.draftPicks).map((p) => [String(p.roster_id), p.pick_no, p.player_id]),
      list(preview.draft_picks).map((p) => [p.source_roster_id, p.pick_no, p.source_player_id]),
    ),
    'draft history',
  )
  for (const { week, matchups } of list(raw.matchupsByWeek)) {
    const output = preview.schedule.find((s) => s.week === week)
    const rosterIds = list(output?.matchups)
      .flatMap((m) => [m.roster_id_1, m.roster_id_2])
      .filter(Boolean)
    check(same(rosterIds.sort(), matchups.map((m) => String(m.roster_id)).sort()), 'matchup history')
  }
  const title = list(raw.winnersBracket).find((m) => m.p === 1)
  const winner = preview.season_placement?.champion_source_team_id
  if (league.status === 'complete') {
    check(Boolean(winner && teams.has(winner)) && (!title || String(title.w) === winner), 'champion unconfirmed')
  } else check(!winner, 'premature champion')
  return {
    season: Number(league.season),
    teams: teams.size,
    owners,
    coOwners,
    portraits,
    loaded,
    missingPortraits: owners - portraits,
    vacant: rosters.filter((r) => !r.owner_id).length,
    players: players.length,
    unresolved,
    starters,
    bench: players.length - starters - reserves - taxi,
    reserves,
    taxi,
    scoringRules: Object.keys(rules).length,
    playoffTeams: mapped.playoff_team_count,
    playoffStart: mapped.playoff_start_week,
    weeks: preview.schedule.length,
    transactions: preview.transactions.length,
    administrative: preview.transactions.filter((t) => t.type === 'commissioner').length,
    draftPicks: preview.draft_picks.length,
    champion: Boolean(winner),
    warnings: list(raw.fetchWarnings).length,
    problems: [...problems],
  }
}

async function rehearse(id) {
  if (!validId(id)) throw Error('Invalid league ID')
  const reports = []
  const seen = new Set()
  while (id && id !== '0') {
    if (!validId(id) || seen.has(id) || seen.size >= 11) throw Error('Invalid or incomplete season chain')
    seen.add(id)
    const raw = await fetchSleeperLeagueForImport(id, { maxPreviousSeasons: 0 })
    if (!raw || raw.league.league_id !== id || raw.league.sport !== 'nfl') throw Error('Missing or unexpected source')
    const preview = await SleeperAdapter.normalize(raw)
    const report = await inspectSeason(raw, preview, checkPortrait, reports.length > 0)
    if (reports.length && !(reports.at(-1).season > report.season)) throw Error('Non-decreasing season chain')
    reports.push(report)
    id = raw.league.previous_league_id
  }
  return reports
}

module.exports = { inspectSeason, rehearse }
if (require.main === module) {
  rehearse(process.argv[2])
    .then((seasons) => {
      console.log(JSON.stringify({ seasons }, null, 2))
      if (seasons.some((s) => s.problems.length)) process.exitCode = 1
    })
    .catch(() => {
      console.error(
        'Source check incomplete. Check the NFL league ID, provider availability and previous season links.',
      )
      process.exitCode = 2
    })
}

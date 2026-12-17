const test = require('node:test')
const assert = require('node:assert/strict')
const { inspectSeason, rehearse } = require('./check-pirate-sleeper-source.cjs')
const { SleeperAdapter } = require('../lib/league-import/adapters/sleeper/SleeperAdapter.ts')

function fixture() {
  return {
    league: {
      league_id: '123456789',
      sport: 'nfl',
      season: '2026',
      status: 'in_season',
      name: 'Private source',
      total_rosters: 2,
      roster_positions: ['QB', 'BN'],
      settings: { type: 0, playoff_teams: 2, playoff_week_start: 15, reserve_slots: 1 },
      scoring_settings: { pass_td: 4, rec: 0.5 },
    },
    users: [
      { user_id: 'second', display_name: 'Private manager' },
      { user_id: 'first', avatar: 'private-image' },
    ],
    rosters: [
      { roster_id: 1, owner_id: 'first', players: ['a', 'b', 'c'], starters: ['a'], reserve: ['c'] },
      { roster_id: 2, owner_id: 'second', players: ['d'], starters: ['0'] },
    ],
    playerMap: Object.fromEntries(['a', 'b', 'c', 'd'].map((name) => [name, { name }])),
    transactions: [
      { transaction_id: 'private-move', type: 'commissioner', created: 1234, week: 2, status: 'complete' },
    ],
  }
}
const portrait = async () => true

test('the check reports only totals, preserves empty starting slots and tolerates missing photos', async () => {
  const raw = fixture()
  const report = await inspectSeason(raw, await SleeperAdapter.normalize(raw), portrait)
  assert.deepEqual(report.problems, [])
  assert.deepEqual(
    [
      report.owners,
      report.starters,
      report.bench,
      report.reserves,
      report.loaded,
      report.missingPortraits,
      report.administrative,
    ],
    [2, 1, 2, 1, 1, 1, 1],
  )
  assert.doesNotMatch(JSON.stringify(report), /private|123456789|first|second/i)
})

test('detects wrong photos, swapped rosters, changed scoring, recategorized moves and partial data', async () => {
  const raw = fixture()
  const result = await SleeperAdapter.normalize(raw)
  result.rosters[0].avatar_url = null
  result.rosters[0].starter_ids = ['b']
  result.transactions[0].type = 'free_agent'
  result.scoring.rules[0].points_value = 99
  raw.fetchWarnings = ['failed']
  const report = await inspectSeason(raw, result, async () => false)
  for (const reason of [
    'portrait assignment',
    'portrait unavailable',
    'roster slot mismatch',
    'transaction history',
    'scoring rules',
    'partial provider response',
  ]) {
    assert(report.problems.includes(reason), reason)
  }
})

test('an unowned current team blocks readiness but an accurately preserved historical vacancy is reported', async () => {
  const raw = fixture()
  raw.rosters[1].owner_id = null
  const preview = await SleeperAdapter.normalize(raw)
  assert((await inspectSeason(raw, preview, portrait)).problems.includes('missing or mismatched manager'))
  const past = await inspectSeason(raw, preview, portrait, true)
  assert.equal(past.vacant, 1)
  assert.deepEqual(past.problems, [])
})

test('only a provider league ID may initiate a read', async () => {
  for (const input of ['https://example.com', '../other', '123456?x=1', undefined]) {
    await assert.rejects(rehearse(input), /Invalid league ID/)
  }
})

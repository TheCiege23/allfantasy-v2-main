// Synthetic schedule and box scores for the standalone staging process.
// Install the feed before importing any of its callers. All database writes,
// roster sync, scoring, standings, playoff and offseason services stay real.
const assert = require('node:assert/strict')
let currentWeek = 1
let final = false
function fixture(path, overrides) {
  const module = require(path)
  require.cache[require.resolve(path)].exports = { ...module, ...overrides }
}
// The observer needs an existing first week rather than a new midseason league.
// Only this seeding process uses the fixture. The web cron reads real SportsGame rows.
if(process.env.CAP_QA_WEEK==='1'||process.env.CAP_QA_CHAIN==='1')fixture('../lib/redraft/seasonStartWeek',{
  resolveSeasonStartWeek:async()=>({startWeek:1}),
})
fixture('../lib/season-week/deriveDailySportSeasonStart', {
  ensureDailySportSeasonStart: async (sport, year) => ({
    opener: require('../lib/season-week/dailySportSeasonStarts').resolveDailySportSeasonStart(sport, year),
    source: 'schedule', estimated: false, detail: 'fixture',
  }),
})
fixture('../lib/season-week/seasonWeekService', {
  resolveSeasonWeekForRedraftSeason: async () => ({
    ok: true, phase: 'regular', sportWeek: currentWeek, sportWeekComplete: final,
  }),
})
fixture('../lib/redraft/weekGames', { readWeekGames: async () => [{ status: final ? 'final' : 'scheduled' }] })
fixture('../lib/sports-data/riScheduleCache', {
  readScoringScheduleWindow: async () => ({ games: [{ status: final ? 'final' : 'scheduled', seasonType: 'regular' }] }),
})
const { recordVerifiedSoccerGameweeks, recordDerivedDailySportSeasonStart } = require('../lib/season-week/dailySportSeasonStarts')
for (const year of (process.env.CAP_QA_CHAIN==='1'?[2027,2028,2029]:[2031,2032])) {
  // A verified soccer gameweek starts on Friday. Offset the opener for each year.
  const friday = 20 + (12 - new Date(Date.UTC(year, 7, 20)).getUTCDay()) % 7
  assert.ok(recordVerifiedSoccerGameweeks(year, Array.from({ length: 38 }, (_, i) =>
    new Date(Date.UTC(year, 7, friday + 7 * i)).toISOString().slice(0, 10))))
  for (const sport of ['NBA', 'NHL', 'NCAAB', 'MLB']) {
    const date = sport === 'MLB' ? '03-28' : sport === 'NCAAB' ? '11-01' : '10-12'
    recordDerivedDailySportSeasonStart(sport, year, year + '-' + date + 'T00:00:00.000Z')
  }
}
const { rollSeasonWeeks, rollPostseason } = require('../lib/season-week/rollSeasonWeek')
const { syncCompletedDraftToRedraftSeason } = require('../lib/redraft/finalizeDraftToRedraftSeason')
const { finalizeRedraftWeek } = require('../lib/redraft/weekFinalizer')
const { scoreActivePlayoffRound } = require('../lib/playoff-runtime/playoffRoundScoring')
const { buildLeagueStatScorer } = require('../lib/redraft/scoringEngine')
const noop = async () => {}
module.exports = async function play(db, leagueId, seasonId, owners, position, firstOnly=false, chain=null) {
  currentWeek = 1
  final = false
  const { sport, season, settings, playoffTeams } = await db.league.findUniqueOrThrow({ where: { id: leagueId } })
  if (!await db.redraftMatchup.count({ where: { seasonId } })) await syncCompletedDraftToRedraftSeason(leagueId)
  const row = await db.redraftSeason.findUniqueOrThrow({ where: { id: seasonId } })
  assert.equal(row.season, season)
  const stat = { NFL: 'pass_td', NCAAF: 'pass_td', NBA: 'pts', NCAAB: 'pts', NHL: 'g', MLB: 'r', SOCCER: 'goals' }[sport]
  const unit = buildLeagueStatScorer({ sport, settings })({ [stat]: 1 }, position)
  assert.ok(unit > 0)
  const teams = await db.redraftRoster.findMany({ where: { seasonId } })
  const scores = new Map()
  // Every team plays once per week with a distinct score. Repeated opponents
  // can change win order, especially in the ten-week college football season.
  const wins = new Map(teams.map(team => [team.id, 0]))
  const players = []
  assert.equal(teams.length, owners.length)
  for (const team of teams) {
    const idx = owners.indexOf(team.ownerId)
    const roster = await db.redraftRosterPlayer.findMany({ where: { rosterId: team.id, droppedAt: null } })
    assert.equal(roster.length, chain ? chain.roster : firstOnly || season === 2031 ? 1 : 3, 'draft sync ' + season + ' roster size ' + roster.length)
    const starter = roster.find(p => p.playerId.includes(firstOnly || season === (chain?.year??2031) ? '-vet-' : '-rookie-'))
    assert.ok(starter, 'missing starter')
    scores.set(team.id, unit * (idx + 1))
    for (const p of roster) {
      const active = p.id === starter.id
      await db.redraftRosterPlayer.update({ where: { id: p.id }, data: { slotType: active ? position : 'BN' } })
      players.push({ playerId: p.playerId, sport: p.sport, season, stats: { [stat]: active ? idx + 1 : 99 } })
    }
  }
  if(chain)console.log('CAP_CHAIN',sport,leagueId,'scoring',season,row.playoffStartWeek,row.totalWeeks)
  const roller = () => rollSeasonWeeks({ prisma: db })
  const post = () => rollPostseason({ prisma: db })
  const seal = (week, rosterIds) => finalizeRedraftWeek({ seasonId, week, rosterIds }, {
    now: () => new Date('2034-07-01'),
    notifyResults: noop, enqueueTankingScan: noop, writeStoryline: noop, postStoryline: noop,
    notifyRebuildPlans: noop, notifyPlayoffStatus: noop, resolvePredictions: noop,
  })
  for (let week = 1; week <= row.totalWeeks; week++) {
    currentWeek = week
    final = true
    await db.playerWeeklyScore.createMany({ data: players.map(p => ({ ...p, week })) })
    if (week < row.playoffStartWeek) {
      const result = await seal(week)
      assert.ok(result.finalized, 'seal ' + week + ' ' + result.refusal)
      const games = await db.redraftMatchup.findMany({ where: { seasonId, week } })
      assert.equal(games.length, owners.length/2)
      for (const game of games) {
        assert.equal(game.homeScore, scores.get(game.homeRosterId), 'home score ' + week + ' ' + game.homeScore)
        assert.equal(game.awayScore, scores.get(game.awayRosterId))
        assert.notEqual(game.homeScore,game.awayScore)
        const winner=game.homeScore>game.awayScore?game.homeRosterId:game.awayRosterId
        wins.set(winner,wins.get(winner)+1)
      }
      if(firstOnly){
        assert.equal(row.currentWeek,1)
        assert.equal(row.status,'active')
        return
      }
      const advance = await roller()
      assert.equal(advance.advanced, 1, 'advance ' + week + ' ' + JSON.stringify(advance.outcomes).slice(-95))
      assert.equal((await roller()).advanced, 0)
    } else {
      if (week === row.playoffStartWeek) {
        const seeds = await db.redraftPlayoffSeed.findMany({ where: { seasonId }, orderBy: { seed: 'asc' } })
        const ranking=[...scores.keys()].sort((a,b)=>wins.get(b)-wins.get(a)||scores.get(b)-scores.get(a))
        const expected=ranking.slice(0,chain?playoffTeams:4)
        const actual=seeds.map(s=>s.rosterId)
        const describe=ids=>ids.map(id=>wins.get(id)+'W/'+scores.get(id)).join(',')
        if(chain)console.log('CAP_CHAIN',sport,leagueId,'seeds',season,describe(actual))
        assert.deepEqual(actual,expected,'seed order '+describe(actual)+' expected '+describe(expected))
      }
      const round = await scoreActivePlayoffRound({ seasonId, calendarWeek: week }, {
        prisma: db, finalizeWeek: args => seal(args.week, args.rosterIds),
      })
      console.log('RESULT playoff', sport, week, round.outcome, JSON.stringify(round.weekRefusals))
      for (let i = 0; i < 4; i++) {
        const outcome = (await post()).outcomes.find(x => x.seasonId === seasonId)
        console.log('RESULT postseason', sport, week, outcome?.step, outcome?.reason, outcome?.detail)
        if (outcome?.step !== 'advanced_round') break
      }
      if ((await db.redraftSeason.findUniqueOrThrow({ where: { id: seasonId } })).status === 'complete') break
    }
  }
  await post()
  const titles = await db.leagueChampionship.findMany({ where: { leagueId, season } })
  assert.equal(titles.length, 1, 'champion count ' + titles.length)
  assert.equal(titles[0].championUserId, owners.at(-1))
  console.log('RESULT season', sport, season, row.playoffStartWeek - 1, 'weeks plus playoffs')
}

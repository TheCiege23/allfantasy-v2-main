/**
 * King of the Hill, whole seasons through the real engines, in all seven sports.
 *
 * `__tests__/helpers/kingOfTheHillSeason.ts` plays each league: draft, every regular-season week, the
 * week-2 waiver claim and trade, playoffs, champion, renewal. After every week it runs the crown the way
 * the score sync does. This file then decides every week AGAIN, from the scores the league stored, and
 * compares: who is King, who scored the bonus, which players a dethroned King lost, what league chat was
 * told, how the playoffs and the champion came out, and what the next season starts with.
 *
 * The owner's rules, each pinned below:
 *   - Week 1's King is the highest scorer. After that he stays King until he loses it.
 *   - Two ways to lose it, the commissioner's choice: his own matchup (`matchup`, the default) or not
 *     being the week's highest scorer (`top_score`).
 *   - The King scores a bonus every week he defends: +10 unless the commissioner changes it.
 *   - A dethroned King loses his top three scorers, never two from one position, to waivers, where
 *     anyone can bid FAAB on them, the old King included. The new King is that week's highest scorer.
 *   - In the playoffs the crown still moves, the releases stop (unless the commissioner turns them on),
 *     and the champion ends the season as King.
 *   - The league renews with the same rules and nobody wearing the crown.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', async () => {
  const { inMemoryPrisma } = await import('../helpers/inMemoryPrisma')
  return { prisma: inMemoryPrisma.client, default: inMemoryPrisma.client }
})
vi.mock('@/lib/events', () => ({
  getPlatformEvents: () => ({
    emit: async () => undefined,
    emitInTx: async (_tx: unknown, _type: string, args: { idempotencyKey?: string }) => ({ eventId: args.idempotencyKey ?? 'sim-event' }),
  }),
  EVENT: new Proxy({}, { get: (_t, key) => String(key) }),
}))

import { inMemoryPrisma } from '../helpers/inMemoryPrisma'
import {
  playKingOfTheHillSeason,
  type KothPlayerLine,
  type KothSeasonInput,
  type KothSeasonRun,
  type KothWeekLog,
} from '../helpers/kingOfTheHillSeason'
import { kothPositionGroup } from '@/lib/king-of-the-hill/crown'
import { KOTH_DEFAULT_RULES, type KingOfTheHillRules } from '@/lib/king-of-the-hill/rules'
import { readExtraMatchupRecord } from '@/lib/redraft/oddTeamExtraMatchupRules'
import { isCrownBonusAdjustment, readScoreAdjustments } from '@/lib/score-adjustments/scoreAdjustments'

type Row = Record<string, any>

const round2 = (n: number) => Math.round(n * 100) / 100

/** Every team's stored score for the week and, for the `matchup` rule, the team it played. */
function weekTeams(log: Pick<KothWeekLog, 'games'>) {
  const score = new Map<string, number>()
  const opponent = new Map<string, string | null>()
  for (const g of log.games) {
    if (g.isMedianMatchup || !g.awayRosterId) continue
    score.set(g.homeRosterId, g.homeScore)
    score.set(g.awayRosterId, g.awayScore)
    opponent.set(g.homeRosterId, g.awayRosterId)
    opponent.set(g.awayRosterId, g.homeRosterId)
  }
  for (const g of log.games) {
    if (g.isMedianMatchup || g.awayRosterId || score.has(g.homeRosterId)) continue
    // The bye team: no game, unless the league plays the odd-team extra matchup.
    score.set(g.homeRosterId, g.homeScore)
    opponent.set(g.homeRosterId, readExtraMatchupRecord(g.lineupSnapshots)?.opponentRosterId ?? null)
  }
  return { score, opponent }
}

/** The teams with the highest score among `ids`. More than one means a tie the season so far settles. */
function leaders(score: Map<string, number>, ids: Iterable<string>): string[] {
  const list = [...ids]
  const best = Math.max(...list.map((id) => score.get(id)!))
  return list.filter((id) => score.get(id) === best)
}

/** The week decided here, from stored scores alone. */
function decideRegularWeek(mode: KingOfTheHillRules['crownMode'], king: string | null, log: KothWeekLog) {
  const { score, opponent } = weekTeams(log)
  if (!king) return { outcome: 'first_crown', kingAfter: leaders(score, score.keys()) }
  const kingScore = score.get(king)!
  const others = [...score.keys()].filter((id) => id !== king)
  const foe = opponent.get(king) ?? null
  const lost = mode === 'matchup'
    ? foe != null && score.get(foe)! > kingScore
    : others.some((id) => score.get(id)! > kingScore)
  return lost ? { outcome: 'dethroned', kingAfter: leaders(score, others) } : { outcome: 'defended', kingAfter: [king] }
}

/** The players a dethroned King loses, chosen here: highest scorers first, one per position, scorers only. */
function expectedRelease(sport: string, players: KothPlayerLine[], count: number): string[] {
  const sorted = players.filter((p) => p.points > 0).sort((a, b) =>
    b.points - a.points || Number(b.isStarter) - Number(a.isStarter) || a.playerName.localeCompare(b.playerName) || a.playerId.localeCompare(b.playerId))
  const taken = new Set<string>()
  const out: string[] = []
  for (const p of sorted) {
    const group = kothPositionGroup(sport, p.position)
    if (taken.has(group)) continue
    taken.add(group)
    out.push(p.playerId)
    if (out.length === count) break
  }
  return out
}

type Scenario = {
  title: string
  input: KothSeasonInput
  /** The rules the league should be running, defaults filled in. */
  rules: KingOfTheHillRules
}

const rulesFor = (setup: Partial<KingOfTheHillRules> = {}): KingOfTheHillRules => ({ ...KOTH_DEFAULT_RULES, ...setup })
const scenario = (title: string, input: KothSeasonInput): Scenario => ({ title, input, rules: rulesFor(input.setup) })

function seasonSuite({ title, input, rules }: Scenario) {
  describe(title, () => {
    let run: KothSeasonRun
    const name = (rosterId: string | null | undefined) => {
      const r = run.end.rosters.find((x: Row) => x.id === rosterId)
      return String(r?.teamName || r?.ownerName || '')
    }
    const crownPosts = () => run.end.chat.filter((m: Row) => m.metadata?.kothCrown === true)

    beforeAll(async () => {
      run = await playKingOfTheHillSeason(inMemoryPrisma, input)
    }, 900_000)

    it('plays every regular-season week and decides each one exactly once', () => {
      expect(run.regular.map((w) => w.week)).toEqual(Array.from({ length: run.result.regularSeasonWeeks }, (_, i) => i + 1))
      for (const w of run.regular) {
        expect(w.run, `week ${w.week}`).toMatchObject({ outcome: 'ok', decided: 1, pending: 0 })
        expect(w.entry, `week ${w.week}`).toMatchObject({ week: w.week, phase: 'regular', mode: rules.crownMode, announced: true })
        // A second pass straight after is a read: nothing decided, posted, released or rewritten.
        expect(w.rerun, `week ${w.week} rerun`).toMatchObject({ outcome: 'ok', decided: 0, announced: 0, dropped: 0, pending: 0 })
        expect(w.stateUnchangedByRerun, `week ${w.week} rerun`).toBe(true)
      }
    })

    it('makes the highest scorer of Week 1 the first King', () => {
      const first = run.regular[0]!
      const { score } = weekTeams(first)
      const top = leaders(score, score.keys())
      expect(first.kingGoingIn).toBeNull()
      expect(first.entry).toMatchObject({ outcome: 'first_crown', kingBefore: null })
      expect(top).toContain(first.entry!.kingAfter)
      expect(first.entry!.tiebreak).toBe(top.length > 1)
      expect(first.entry!.topScore).toBe(score.get(first.entry!.kingAfter!))
      expect(first.entry!.drops).toEqual([])
    })

    it(`moves the crown by the league's rule (${rules.crownMode}) every week after`, () => {
      let king: string | null = null
      const outcomes = new Set<string>()
      for (const w of run.regular) {
        expect(w.kingGoingIn, `week ${w.week} king going in`).toBe(king)
        const mine = decideRegularWeek(rules.crownMode, king, w)
        expect(w.entry!.outcome, `week ${w.week}`).toBe(mine.outcome)
        expect(mine.kingAfter, `week ${w.week}`).toContain(w.entry!.kingAfter)
        expect(w.entry!.tiebreak, `week ${w.week} tiebreak`).toBe(mine.outcome !== 'defended' && mine.kingAfter.length > 1)
        if (mine.outcome === 'dethroned') {
          // The new King is the week's highest scorer among everyone else, and never the team that lost it.
          expect(w.entry!.kingAfter).not.toBe(king)
          expect(w.entry!.kingBefore).toBe(king)
        }
        outcomes.add(mine.outcome)
        king = w.entry!.kingAfter
      }
      // The season exercised both branches, or this suite proved less than it reads.
      expect([...outcomes].sort()).toEqual(['defended', 'dethroned', 'first_crown'])
    })

    it(`adds +${rules.crownBonus} to the King's score each week he defends, and to nobody else's`, () => {
      for (const w of run.regular) {
        const { score } = weekTeams(w)
        for (const [rosterId, stored] of score) {
          const bonus = rosterId === w.kingGoingIn ? rules.crownBonus : 0
          expect(round2(stored - w.baseScores[rosterId]!), `week ${w.week} ${name(rosterId)}`).toBe(bonus)
        }
      }
      // The harness's own sum over started players agrees: the only difference anywhere is the crown.
      for (const [i, week] of run.result.weeks.entries()) {
        const king = run.regular[i]!.kingGoingIn
        for (const check of week.scoreChecks) {
          expect(round2(check.engine - check.expected), `week ${week.week} ${name(check.rosterId)}`).toBe(check.rosterId === king ? rules.crownBonus : 0)
        }
      }
    })

    it('records one crown bonus per week on the King’s own matchup', () => {
      const crown = readScoreAdjustments(run.end.league.settings).filter(isCrownBonusAdjustment)
      const matchups = new Map(run.regular.flatMap((w) => w.games.map((g) => [g.id as string, g] as const)))
      const byWeek = new Map<number, Array<{ rosterId: string; points: number }>>()
      for (const a of crown) {
        const game = matchups.get(a.matchupId)
        expect(game, 'a crown bonus on a matchup the season never played').toBeTruthy()
        byWeek.set(game!.week, [...(byWeek.get(game!.week) ?? []), { rosterId: a.rosterId, points: a.points }])
      }
      const expected = new Map<number, string>()
      for (const w of run.regular) if (w.kingGoingIn && rules.crownBonus > 0) expected.set(w.week, w.kingGoingIn)
      expect([...byWeek.keys()].sort((a, b) => a - b)).toEqual([...expected.keys()].sort((a, b) => a - b))
      for (const [week, rosterId] of expected) {
        const list = byWeek.get(week)!
        expect(new Set(list.map((a) => a.rosterId)), `week ${week}`).toEqual(new Set([rosterId]))
        expect(round2(list.reduce((n, a) => n + a.points, 0)), `week ${week}`).toBe(rules.crownBonus)
      }
    })

    it(`releases a dethroned King's top ${rules.dropCount} scorers, one per position, and nobody else`, () => {
      const sport = String(input.sport)
      const dethroned = run.regular.filter((w) => w.entry!.outcome === 'dethroned')
      expect(dethroned.length).toBeGreaterThan(0)
      for (const w of dethroned) {
        const entry = w.entry!
        const expected = expectedRelease(sport, w.kingPlayers, rules.dropCount)
        expect(entry.drops.map((d) => d.playerId), `week ${w.week}`).toEqual(expected)
        expect(entry.drops.every((d) => d.status === 'dropped'), `week ${w.week}`).toBe(true)
        // Never two from one position, and every one of them actually scored.
        const groups = entry.drops.map((d) => kothPositionGroup(sport, d.position))
        expect(new Set(groups).size, `week ${w.week} positions ${groups.join(',')}`).toBe(groups.length)
        expect(entry.drops.every((d) => d.points > 0)).toBe(true)
        // The roster lost exactly those players, in both copies of it: the season roster that scores, and
        // the roster page's copy the waiver wire reads.
        const without = (ids: string[]) => ids.filter((id) => !expected.includes(id)).sort()
        expect([...w.kingRosterAfter!.active].sort(), `week ${w.week} season roster`).toEqual(without(w.kingPlayers.map((p) => p.playerId)))
        expect([...w.kingRosterAfter!.generic].sort(), `week ${w.week} roster page`).toEqual(without(w.kingGenericBefore))
        // (A player who arrived by trade is on the season roster only, so the page's copy may not have
        // held him. Either way it does not hold him now.)
        for (const id of expected) expect(w.kingRosterAfter!.generic, `week ${w.week} roster page`).not.toContain(id)
        expect(w.run.dropped, `week ${w.week}`).toBe(expected.length)
      }
      if (rules.dropCount > 0) expect(dethroned.some((w) => w.entry!.drops.length === rules.dropCount)).toBe(true)
      // A King who defended lost nobody.
      for (const w of run.regular.filter((x) => x.entry!.outcome !== 'dethroned')) expect(w.entry!.drops).toEqual([])
    })

    it('tells league chat who the King is once a week, by name', () => {
      const posts = crownPosts()
      const decided = [...run.regular, ...run.playoffs].filter((w) => w.entry && w.run.decided > 0)
      expect(posts.length).toBe(decided.length)
      for (const w of decided) {
        const mine = posts.filter((m: Row) => m.metadata.week === w.entry!.week)
        expect(mine.length, `week ${w.week}`).toBe(1)
        const post = mine[0]!
        expect(post).toMatchObject({ type: 'host_announcement', userId: 'user-1' })
        expect(post.metadata).toMatchObject({ senderIsHost: true, outcome: w.entry!.outcome, kingRosterId: w.entry!.kingAfter })
        expect(post.message, `week ${w.week}`).toContain(name(w.entry!.kingAfter))
        expect(post.message).toContain('King of the Hill')
        for (const d of w.entry!.drops) expect(post.message, `week ${w.week}`).toContain(d.playerName)
      }
    })

    it('league home names the King, and before each week the game the King then plays', () => {
      const seen = new Set<string>()
      // The regular season is over and the bracket is not drawn: home says the next games are not set.
      expect(run.regular[run.regular.length - 1]!.home.king.next).toMatchObject({ phase: 'playoffs', situation: 'unset', opponent: null })
      const everyone = [...run.regular, ...run.playoffs]
      for (const w of everyone) {
        // The crown home shows is the one on the record. (One scenario moves the record by hand after the last week.)
        const handed = input.crownTopSeedForPlayoffs && w === run.regular[run.regular.length - 1]
        const king = handed ? run.playoffs[0]!.kingGoingIn : w.entry?.kingAfter ?? w.kingGoingIn
        expect(w.home.king.king, `week ${w.week}`).toMatchObject({ rosterId: king, teamName: name(king) })
        expect(w.home.king.viewer, `week ${w.week}`).toEqual({ isKing: true, playsKing: false, isChampion: false })
        expect(w.home.outsider, `week ${w.week}`).toBeNull()
        // The standings mark the same team, since the same week.
        expect(w.standings, `week ${w.week}`).toEqual({ rosterId: `page-${king}`, sinceWeek: w.home.king.king!.sinceWeek, champion: false })
        if (w.home.king.next?.opponent) expect(w.home.foe, `week ${w.week}`).toEqual({ isKing: false, playsKing: true, isChampion: false })
      }
      for (const [i, ahead] of run.regular.entries()) {
        if (i === 0) continue
        const { king, next } = run.regular[i - 1]!.home.king
        const foe = weekTeams(ahead).opponent.get(king!.rosterId) ?? null
        expect(next, `before week ${ahead.week}`).toMatchObject({ phase: 'regular', week: ahead.week, situation: foe ? 'game' : 'bye', bonus: rules.crownBonus })
        expect(next!.opponent, `before week ${ahead.week}`).toEqual(foe ? { rosterId: foe, teamName: name(foe) } : null)
        seen.add(next!.situation)
      }
      for (const ahead of run.playoffs) {
        if (ahead.titleGames.length === 0) continue
        const before = ahead === run.playoffs[0] ? run.homeAtBracket! : run.playoffs[run.playoffs.indexOf(ahead) - 1]!.home
        const king = ahead.kingGoingIn!
        const game = ahead.titleGames.find((g) => g.homeRosterId === king || g.awayRosterId === king)
        const foe = game ? (game.homeRosterId === king ? game.awayRosterId : game.homeRosterId) : null
        const next = before.king.next
        expect(next, `before playoff week ${ahead.week}`).toMatchObject({
          phase: 'playoffs', week: null, situation: game ? 'game' : ahead.resting.includes(king) ? 'bye' : 'out',
          bonus: game && rules.playoffBonus ? rules.crownBonus : 0,
        })
        expect(next!.opponent, `before playoff week ${ahead.week}`).toEqual(foe ? { rosterId: foe, teamName: name(foe) } : null)
        seen.add(`playoffs-${next!.situation}`)
      }
      if (input.crownTopSeedForPlayoffs) expect(seen, 'a King resting on a bye').toContain('playoffs-bye')
      // Both halves of the season were really compared.
      expect(seen).toContain('game')
      expect([...seen].some((s) => s.startsWith('playoffs-')), [...seen].join(',')).toBe(true)
      // With the last round decided there is nothing left to defend.
      expect(run.playoffs[run.playoffs.length - 1]!.home.king.next).toBeNull()
    })

    it('tells the trade grade who the King is and what the crown could cost, from the league’s own weeks', () => {
      /** The chance of losing the crown, worked out here from every team's score without the crown. */
      const chance = (king: string, weeks: readonly KothWeekLog[]) => {
        const teams = Object.keys(weeks[0]!.baseScores).length
        const lost = weeks.flatMap((mine) => weeks.flatMap((theirs) => {
          const own = mine.baseScores[king]! + rules.crownBonus
          const others = Object.entries(theirs.baseScores).filter(([id]) => id !== king).map(([, n]) => n)
          return rules.crownMode === 'top_score' ? [Math.max(...others) > own] : others.map((n) => n > own)
        }))
        const start = rules.crownMode === 'top_score' ? (teams - 1) / teams : 1 / 2
        return (lost.filter(Boolean).length / lost.length * weeks.length + start) / (weeks.length + 1)
      }
      for (const [i, w] of run.regular.entries()) {
        const playoffsNext = i === run.regular.length - 1
        if (rules.dropCount === 0 || (playoffsNext && !rules.playoffDrops)) {
          expect(w.risk, `week ${w.week}`).toBeNull()
          continue
        }
        const risk = w.risk!
        const king = w.entry!.kingAfter!
        const played = run.regular.slice(0, i + 1)
        expect(risk, `week ${w.week}`).toMatchObject({ kingRosterId: king, dropCount: rules.dropCount })
        expect(risk.weeks, `week ${w.week}`).toHaveLength(played.length)
        // The bonus the King plays with next: none in playoffs that do not count it.
        if (!playoffsNext) expect(risk.lose, `week ${w.week}`).toBeCloseTo(chance(king, played), 6)
        // The points the release is chosen from are the points this reads, for everyone who played the week for him.
        expect(w.kingPlayers.length === 0 || w.kingPlayers.some((p) => p.played), `week ${w.week}`).toBe(true)
        for (const p of w.kingPlayers) if (p.played) expect(risk.weeks[i]!.get(p.playerId)?.points ?? 0, `week ${w.week} ${p.playerName}`).toBeCloseTo(p.points, 2)
        // Whoever was just released is no longer the King's to lose.
        for (const d of w.entry!.drops) if (d.status === 'dropped') expect(risk.held, `week ${w.week}`).not.toContain(d.playerId)
      }
      // In the playoffs only a league that turned the releases on has anything to count, and only while a King
      // still in the bracket has a title game left.
      for (const w of run.playoffs) {
        const next = w.home.king.next
        const atStake = rules.playoffDrops && rules.dropCount > 0 && next != null && next.situation !== 'out'
        expect(w.risk?.kingRosterId ?? null, `week ${w.week}`).toBe(atStake ? w.home.king.king!.rosterId : null)
      }
    })

    it('keeps the crown moving through the playoffs, on the title bracket only', () => {
      expect(run.playoffs.length).toBeGreaterThan(0)
      // Read from the first playoff week: one scenario hands the crown to the top seed in between.
      let king = run.playoffs[0]!.kingGoingIn
      if (!input.crownTopSeedForPlayoffs) expect(king).toBe(run.regular[run.regular.length - 1]!.entry!.kingAfter)
      const decidedRounds: number[] = []
      for (const w of run.playoffs) {
        expect(w.kingGoingIn, `playoff week ${w.week}`).toBe(king)
        // The bonus: on the King's title game, and nobody else's.
        for (const g of w.titleGames) {
          for (const side of [
            { rosterId: g.homeRosterId, stored: g.homeScore, base: g.homeBase },
            { rosterId: g.awayRosterId, stored: g.awayScore, base: g.awayBase },
          ]) {
            // Once for each week of the round.
            const weeks = w.entry?.weeks?.length ?? 1
            const bonus = side.rosterId === king && rules.playoffBonus ? round2(rules.crownBonus * weeks) : 0
            expect(round2(side.stored - side.base), `playoff week ${w.week} ${name(side.rosterId)}`).toBe(bonus)
          }
        }
        if (w.titleGames.length === 0) {
          expect(w.run.decided, `playoff week ${w.week}`).toBe(0)
          continue
        }
        expect(w.run, `playoff week ${w.week}`).toMatchObject({ outcome: 'ok', decided: 1, pending: 0 })
        expect(w.rerun).toMatchObject({ decided: 0, announced: 0, dropped: 0 })
        expect(w.stateUnchangedByRerun).toBe(true)
        const entry = w.entry!
        expect(entry).toMatchObject({ phase: 'playoffs', kingBefore: king, announced: true })
        decidedRounds.push(entry.round!)

        const winners = w.titleGames.map((g) => g.winnerRosterId!)
        const score = new Map(w.titleGames.flatMap((g) => [[g.homeRosterId, g.homeScore], [g.awayRosterId, g.awayScore]] as Array<[string, number]>))
        const game = w.titleGames.find((g) => g.homeRosterId === king || g.awayRosterId === king)
        const heirs = (exclude: string | null) => leaders(score, winners.filter((id) => id !== exclude))
        if (!game) {
          // Resting on a bye he keeps it. Out of the title race, it goes to the best team still in it.
          if (king && w.resting.includes(king)) expect(entry, `playoff week ${w.week}`).toMatchObject({ outcome: 'defended', kingAfter: king, reason: 'bye' })
          else {
            expect(entry.outcome, `playoff week ${w.week}`).toBe('vacated')
            expect(heirs(null)).toContain(entry.kingAfter)
          }
        } else {
          const wonGame = game.winnerRosterId === king
          const outscored = [...score].some(([id, s]) => id !== king && s > score.get(king!)!)
          const keeps = wonGame && (rules.crownMode === 'matchup' || !outscored)
          expect(entry.outcome, `playoff week ${w.week}`).toBe(keeps ? 'defended' : 'dethroned')
          if (keeps) expect(entry.kingAfter).toBe(king)
          else expect(heirs(king)).toContain(entry.kingAfter)
        }
        // Only a team that advanced can wear the crown, so the champion always ends with it.
        if (entry.kingAfter !== king) expect(winners).toContain(entry.kingAfter)
        // Releases: off in the playoffs unless the commissioner turned them on.
        if (!rules.playoffDrops || entry.outcome !== 'dethroned') expect(entry.drops, `playoff week ${w.week}`).toEqual([])
        else {
          expect(entry.drops.map((d) => d.playerId)).toEqual(expectedRelease(String(input.sport), w.kingPlayers, rules.dropCount))
          expect(entry.drops.every((d) => d.status === 'dropped')).toBe(true)
        }
        king = entry.kingAfter
      }
      // Every title round was decided, in order, once.
      expect(decidedRounds).toEqual([...decidedRounds].sort((a, b) => a - b))
      expect(new Set(decidedRounds).size).toBe(decidedRounds.length)
      expect(decidedRounds.length).toBe(run.result.bracket.roundsAtEnd.filter((r: Row) => r.roundNumber < 100).length)
    })

    it('crowns the champion King of the Hill when the season is finalized', () => {
      const champion = run.result.finalized.ok ? run.result.finalized.championRosterId : null
      expect(champion).toBeTruthy()
      expect(run.champion!.finalize).toMatchObject({ ok: true, championRosterId: champion })
      expect(run.champion!.stateAtCrowning).toMatchObject({ king: champion, champion: { rosterId: champion, teamName: name(champion) } })
      // The crown was already his: the last round's decision put it there, before the crowning.
      expect(run.playoffs[run.playoffs.length - 1]!.entry!.kingAfter).toBe(champion)
      expect(run.champion!.again).toMatchObject({ outcome: 'already_crowned' })
      const posts = run.end.chat.filter((m: Row) => m.metadata?.kothChampion === true)
      expect(posts.length).toBe(1)
      expect(posts[0]!.message).toContain(name(champion))
      expect(posts[0]!.message).toContain(`${run.result.seasonYear} championship`)
      expect(run.statusAtEnd).toMatchObject({
        season: run.result.seasonYear,
        king: { rosterId: champion },
        champion: { rosterId: champion, teamName: name(champion) },
      })
      expect(run.statusAtEnd!.history.length).toBe(run.finalState!.entries.length)
    })

    it('starts the next season with the same rules and nobody wearing the crown', () => {
      const champion = run.result.finalized.ok ? run.result.finalized.championRosterId : null
      expect(run.result.renewal).toMatchObject({ ok: true })
      expect(run.end.league).toMatchObject({ leagueVariant: 'king_of_the_hill', leagueType: 'redraft' })
      expect(run.end.league.settings.conceptSetup.kingOfTheHill).toMatchObject(input.setup ?? {})
      expect(run.end.statusAfterRenewal).toMatchObject({
        season: run.result.seasonYear + 1,
        rules,
        king: null,
        champion: null,
        history: [],
        pastKings: [{ season: run.result.seasonYear, teamName: name(champion) }],
      })
      // Last season's table still shows its King. The new one has nobody to mark yet.
      expect(run.end.standingsAfterRenewal).toEqual({ played: { rosterId: `page-${champion}`, sinceWeek: null, champion: true }, next: null })
      // The new season has not started, so there is nothing to decide and nothing is posted.
      expect(run.end.newSeasonRun).toMatchObject({ outcome: 'ok', decided: 0, king: null, announced: 0 })
    })
  })
}

// ─── NFL: the four shapes the rules have to hold in. ───

const NFL_12 = scenario('NFL, 12 teams, the format as created (matchup rule, +10, three releases)', {
  sport: 'NFL', teamCount: 12, bidOnReleases: true,
})
seasonSuite(NFL_12)

describe('NFL, 12 teams: the released players on waivers', () => {
  let run: KothSeasonRun
  beforeAll(async () => {
    run = await playKingOfTheHillSeason(inMemoryPrisma, NFL_12.input)
  }, 900_000)

  it('holds them on waivers for the league’s waiver period, where FAAB decides', () => {
    const bid = run.bid!
    expect(bid).toBeTruthy()
    expect(bid.waiverType).toBe('faab')
    expect(bid.holdHours).toBeGreaterThan(0)
    const released = run.regular.find((w) => w.week === bid.week)!.entry!.drops.map((d) => d.playerId)
    expect(bid.holds.map((h) => h.playerId).sort()).toEqual([...released].sort())
    // While the hold is on, a waiver run awards nobody.
    expect(Object.values(bid.ownersWhileHeld)).toEqual(released.map(() => null))
  })

  it('lets the old King bid like anyone else: the higher bid wins each player', () => {
    const bid = run.bid!
    const [first, second] = [bid.claims[0]!.addPlayerId, bid.claims[2]!.addPlayerId]
    const rivalB = bid.claims[3]!.rosterId
    // He outbid a rival for the first (40 over 25) and was outbid for the second (5 under 30).
    expect(bid.ownersAfter[first]).toBe(bid.oldKing)
    expect(bid.ownersAfter[second]).toBe(rivalB)
    expect(bid.faabBefore[bid.oldKing]! - bid.faabAfter[bid.oldKing]!).toBe(40)
    expect(bid.faabBefore[rivalB]! - bid.faabAfter[rivalB]!).toBe(30)
    expect(bid.faabBefore[bid.claims[1]!.rosterId]! - bid.faabAfter[bid.claims[1]!.rosterId]!).toBe(0)
    const status = (rosterId: string, playerId: string) =>
      bid.claimRows.find((c: Row) => c.rosterId === bid.claims.find((x) => x.rosterId === rosterId)!.genericRosterId && c.addPlayerId === playerId)?.status
    expect(status(bid.oldKing, first)).toBe('processed')
    expect(status(bid.claims[1]!.rosterId, first)).toBe('failed')
    expect(status(bid.oldKing, second)).toBe('failed')
    expect(status(rivalB, second)).toBe('processed')
  })
})

const NFL_TOP_SEED = scenario('NFL, 12 teams, the King is the top seed when the playoffs start', {
  sport: 'NFL', teamCount: 12, seed: 11, crownTopSeedForPlayoffs: true,
})
seasonSuite(NFL_TOP_SEED)

describe('NFL, 12 teams: a King resting on a first-round bye', () => {
  let run: KothSeasonRun
  beforeAll(async () => {
    run = await playKingOfTheHillSeason(inMemoryPrisma, NFL_TOP_SEED.input)
  }, 900_000)

  it('keeps the crown without playing, and scores the bonus in his first playoff game', () => {
    const first = run.playoffs.find((w) => w.titleGames.length > 0)!
    const king = first.kingGoingIn!
    expect(first.resting).toContain(king)
    expect(first.entry).toMatchObject({ outcome: 'defended', reason: 'bye', kingBefore: king, kingAfter: king })
    expect(first.entry!.bonus).toMatchObject({ rosterId: king, points: 10, round: first.entry!.round! + 1 })
    const next = run.playoffs.find((w) => w.week > first.week && w.titleGames.length > 0)!
    const game = next.titleGames.find((g) => g.homeRosterId === king || g.awayRosterId === king)!
    const mine = game.homeRosterId === king ? { stored: game.homeScore, base: game.homeBase } : { stored: game.awayScore, base: game.awayBase }
    expect(round2(mine.stored - mine.base)).toBe(10)
  })
})

seasonSuite(scenario('NFL, 13 teams with a bye and the league median, top-score rule', {
  sport: 'NFL', teamCount: 13, medianGame: true, setup: { crownMode: 'top_score' },
}))

seasonSuite(scenario('NFL, 13 teams with the extra matchup in place of the bye', {
  sport: 'NFL', teamCount: 13, medianGame: false, extraMatchup: { enabled: true, rule: 'top_scorer', scoring: 'both' } as never,
}))

seasonSuite(scenario('NFL, 12 teams, commissioner rules: +7.5, two releases, releases in the playoffs, no playoff bonus', {
  sport: 'NFL', teamCount: 12, seed: 23,
  setup: { crownMode: 'top_score', crownBonus: 7.5, dropCount: 2, playoffDrops: true, playoffBonus: false },
}))

describe('NFL, 10 teams: the commissioner changes the rules in League Settings after Week 4', () => {
  const CHANGE_WEEK = 4
  const AFTER = { crownMode: 'top_score', crownBonus: 15, dropCount: 1 } as const
  let run: KothSeasonRun
  beforeAll(async () => {
    run = await playKingOfTheHillSeason(inMemoryPrisma, {
      sport: 'NFL', teamCount: 10, seed: 31, changeRulesAfterWeek: { week: CHANGE_WEEK, edits: AFTER },
    })
  }, 900_000)

  it('plays the rules the league was created with up to the week the change was saved in', () => {
    const before = run.regular.filter((w) => w.week <= CHANGE_WEEK)
    expect(before).toHaveLength(CHANGE_WEEK)
    for (const w of before) {
      expect(w.entry!.mode, `week ${w.week}`).toBe('matchup')
      if (w.entry!.bonus) expect(w.entry!.bonus.points, `week ${w.week}`).toBe(10)
      const decided = decideRegularWeek('matchup', w.kingGoingIn, w)
      expect(w.entry!.outcome, `week ${w.week}`).toBe(decided.outcome)
      expect(decided.kingAfter, `week ${w.week}`).toContain(w.entry!.kingAfter)
      expect(w.entry!.drops.length, `week ${w.week}`).toBe(w.entry!.outcome === 'dethroned' ? 3 : 0)
    }
  })

  it('keeps the bonus that was already announced for the following week', () => {
    // Week 4's crown was decided, and the King's +10 for Week 5 told to league chat, before the save.
    const next = run.regular.find((w) => w.week === CHANGE_WEEK + 1)!
    const king = next.kingGoingIn!
    const { score } = weekTeams(next)
    expect(round2(score.get(king)! - next.baseScores[king]!)).toBe(10)
    for (const [rosterId, stored] of score) {
      if (rosterId !== king) expect(round2(stored - next.baseScores[rosterId]!)).toBe(0)
    }
  })

  it('decides every later week by the new rule, with the new bonus and the new number of releases', () => {
    const later = run.regular.filter((w) => w.week > CHANGE_WEEK)
    expect(later.length).toBeGreaterThan(3)
    for (const w of later) {
      expect(w.entry!.mode, `week ${w.week}`).toBe('top_score')
      const decided = decideRegularWeek('top_score', w.kingGoingIn, w)
      expect(w.entry!.outcome, `week ${w.week}`).toBe(decided.outcome)
      expect(decided.kingAfter, `week ${w.week}`).toContain(w.entry!.kingAfter)
      if (w.entry!.bonus) expect(w.entry!.bonus.points, `week ${w.week}`).toBe(15)
      const expected = w.entry!.outcome === 'dethroned' ? expectedRelease('NFL', w.kingPlayers, 1) : []
      expect(w.entry!.drops.map((d) => d.playerId), `week ${w.week}`).toEqual(expected)
    }
    // From Week 6 on, +15 is what the King really scores, and nobody else scores a bonus.
    for (const w of later.filter((x) => x.week > CHANGE_WEEK + 1)) {
      const { score } = weekTeams(w)
      for (const [rosterId, stored] of score) {
        expect(round2(stored - w.baseScores[rosterId]!), `week ${w.week}`).toBe(rosterId === w.kingGoingIn ? 15 : 0)
      }
    }
    // A King fell under the new rules, so the single release was really played.
    expect(later.some((w) => w.entry!.outcome === 'dethroned' && w.entry!.drops.length === 1)).toBe(true)
  })

  it('shows the league the rules it is now playing, and still crowns a champion', () => {
    expect(run.statusAtEnd!.rules).toEqual({ ...KOTH_DEFAULT_RULES, ...AFTER })
    expect(run.champion!.rosterId).toBeTruthy()
    expect(run.finalState!.king).toBe(run.champion!.rosterId)
  })
})

// ─── An odd playoff field: the commissioner sends 5 or 7 teams, so an odd number of teams rests in round one. ───

const ODD_FIELDS = [
  scenario('NFL, 12 teams, a 7-team playoff field', { sport: 'NFL', teamCount: 12, playoffTeams: 7 }),
  scenario('NFL, 11 teams, a 5-team playoff field, top-score rule', { sport: 'NFL', teamCount: 11, playoffTeams: 5, setup: { crownMode: 'top_score' } }),
  scenario('NBA, 10 teams, a 7-team playoff field', { sport: 'NBA', teamCount: 10, playoffTeams: 7 }),
]
for (const odd of ODD_FIELDS) {
  seasonSuite(odd)
  it(`${odd.title}: seeds exactly that many teams, rests the right number, and plays down to one champion`, async () => {
    const run = await playKingOfTheHillSeason(inMemoryPrisma, odd.input)
    const field = odd.input.playoffTeams!
    const seeded = run.end.rosters.filter((r: Row) => r.playoffSeed != null && r.playoffSeed <= field)
    expect(seeded.map((r: Row) => r.playoffSeed).sort((a: number, b: number) => a - b)).toEqual(Array.from({ length: field }, (_, i) => i + 1))
    // Everyone in the field but the champion lost exactly once on the way to the title, so a field of N plays N − 1 games.
    const games = run.playoffs.flatMap((w) => w.titleGames)
    expect(games).toHaveLength(field - 1)
    const losers = games.map((g) => (g.winnerRosterId === g.homeRosterId ? g.awayRosterId : g.homeRosterId))
    const champion = run.champion!.rosterId!
    expect(new Set([...losers, champion])).toEqual(new Set(seeded.map((r: Row) => r.id)))
    expect(new Set(losers).size).toBe(field - 1)
    // Round one: the byes that bring an odd field to a full second round of four.
    const firstRound = Math.min(...games.map((g) => g.roundNumber))
    expect(field - games.filter((g) => g.roundNumber === firstRound).length * 2).toBe(8 - field)
  }, 900_000)
}

// ─── The other six sports. Odd and even sizes, both rules. ───

seasonSuite(scenario('NBA, 10 teams, matchup rule', { sport: 'NBA', teamCount: 10 }))
seasonSuite(scenario('NHL, 11 teams with a bye, top-score rule', { sport: 'NHL', teamCount: 11, setup: { crownMode: 'top_score' } }))
seasonSuite(scenario('MLB, 12 teams, top-score rule', { sport: 'MLB', teamCount: 12, setup: { crownMode: 'top_score' } }))
seasonSuite(scenario('College football, 10 teams, matchup rule', { sport: 'NCAAF', teamCount: 10 }))
seasonSuite(scenario('College basketball, 9 teams with a bye, top-score rule', { sport: 'NCAAB', teamCount: 9, setup: { crownMode: 'top_score' } }))
seasonSuite(scenario('Soccer, 14 teams, matchup rule', { sport: 'SOCCER', teamCount: 14 }))

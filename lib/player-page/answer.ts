import { messagesFor } from '@/lib/i18n/messages'
import { playerPageMessages, type PlayerPageMessages } from '@/lib/i18n/player-page-copy'

import { positionWords } from './positions'
import { reasonInEnglish, reasonInSpanish } from './reason'
import type { PageGame, PageSchedule } from './schedule'
import type { Standing } from './standing'
import { EASTERN, dateOf, dayOf, localDay, localHour, timeOf, weekdayOf } from './when'

/**
 * "Is he playing?" in words. Pure, and safe in the browser: the server writes the answer in US Eastern
 * time, and the page rewrites it once in the visitor's own time zone.
 *
 * ⚠ THE PROJECTION IS GATED ON THE ANSWER. A projection beside "No" reads as though he might play, so it is
 * built only for a player who can still play in the game the page is about.
 */
export type PlayerPageFacts = {
  name: string
  sport: string
  position: string | null
  /** Full club name; null when he is on no club we know. */
  team: string | null
  /** A football team's defense: a page about a club, not a person. */
  isTeam: boolean
  standing: Standing
  schedule: PageSchedule
  /** False only when we looked and found no game this season; null when we could not tell. */
  hasPlayed: boolean | null
  /** True when the box score of the game the page is about has him in it. Never false: an empty box score is not proof. */
  inThisGame: boolean
  /** Points for the game the page is about. */
  projection: { points: number; perCatch: boolean } | null
  /** Day of the last game he appeared in ("2026-12-21"). */
  lastPlayedOn: string | null
  /** ISO time the injury feed was last read. */
  checkedAt: string | null
}

export type PlayerAnswer = {
  tone: 'bad' | 'warn' | 'good' | 'none'
  verdict: string
  label: string | null
  lines: string[]
  projection: { lead: string; points: string; end: string } | null
  checked: string
}

type Lang = 'en' | 'es'
type Clock = { lang: Lang; timeZone: string; now: Date }

const NINETY_MINUTES = 90 * 60_000
/** A club whose next game is this far off is between seasons, not on a night off. */
const OFF_SEASON_DAYS = 14
/**
 * Months (1 to 12) with no games in the sport. Used only when we hold no next game: in January that can be a
 * playoff club waiting for its opponent, so "between seasons" would be wrong.
 */
const OFF_MONTHS: Record<string, readonly number[]> = { NFL: [3, 4, 5, 6, 7], NBA: [7, 8, 9], NHL: [7, 8, 9], MLB: [11, 12, 1] }

/** "week" for football, "tonight" for basketball and hockey, "today" for baseball. */
function windowOf(sport: string): 'week' | 'tonight' | 'today' {
  if (sport === 'NBA' || sport === 'NHL') return 'tonight'
  return sport === 'MLB' ? 'today' : 'week'
}

export function playerQuestion(facts: Pick<PlayerPageFacts, 'name' | 'sport' | 'isTeam' | 'team'>, lang: Lang): string {
  const m = messagesFor(playerPageMessages, lang)
  if (facts.isTeam) return m.askTeamWeek(facts.team ?? facts.name)
  const window = windowOf(facts.sport)
  return window === 'week' ? m.askWeek(facts.name) : window === 'tonight' ? m.askTonight(facts.name) : m.askToday(facts.name)
}

function why(standing: Standing, lang: Lang): string {
  return lang === 'es' ? reasonInSpanish(standing.reason) : reasonInEnglish(standing.reason)
}

/** The status in one or two words: the label beside the answer, and a teammate's row. */
export function standingLabel(standing: Standing, sport: string, m: PlayerPageMessages): string {
  switch (standing.kind) {
    case 'ir':
      return sport === 'MLB' ? m.il : m.ir
    case 'questionable':
      return standing.wording === 'dayToDay' ? m.dayToDay : standing.wording === 'gameTime' ? m.gameTime : m.questionable
    case 'noFeed':
    case 'unsure':
      return m.noReport
    default:
      return m[standing.kind]
  }
}

type Placed = { when: string; miss: string }
const NOWHEN: Placed = { when: '', miss: '' }

/** The words that place a status in time: " for Week 17" after a status, "Week 17" after "will miss". */
function placed(facts: PlayerPageFacts, m: PlayerPageMessages, clock: Clock): Placed {
  const { schedule } = facts
  const game = schedule.game
  if (!game || (schedule.state !== 'upcoming' && schedule.state !== 'live')) return NOWHEN
  if (windowOf(facts.sport) === 'week') {
    return schedule.week != null
      ? { when: m.forWeek(schedule.week), miss: m.missWeek(schedule.week) }
      : { when: m.forThisWeek, miss: m.missThisWeek }
  }
  return localHour(new Date(game.at), clock.timeZone) >= 17
    ? { when: m.forTonight, miss: m.missTonight }
    : { when: m.forToday, miss: m.missToday }
}

function standingSentence(facts: PlayerPageFacts, m: PlayerPageMessages, clock: Clock, at: Placed = placed(facts, m, clock)): string {
  const { name, standing, sport } = facts
  const { when, miss } = at
  const reason = why(standing, clock.lang)
  switch (standing.kind) {
    case 'ir':
      return sport === 'MLB' ? m.sayIl(name, reason, miss) : m.sayIr(name, reason, miss)
    case 'out':
      return m.sayOut(name, when, reason)
    case 'suspended':
      return m.saySuspended(name, miss)
    case 'doubtful':
      return m.sayDoubtful(name, when, reason)
    case 'questionable':
      if (standing.wording === 'dayToDay') return m.sayDayToDay(name, when, reason)
      return standing.wording === 'gameTime' ? m.sayGameTime(name, when, reason) : m.sayQuestionable(name, when, reason)
    case 'probable':
      return m.sayProbable(name, when, reason)
    case 'inactive':
      return m.sayInactive(name)
    case 'noFeed':
      return m.sayNoFeed(name, sport === 'NCAAF' ? m.collegeFootball : sport === 'NCAAB' ? m.collegeBasketball : m.soccer)
    case 'unsure':
      return m.sayUnsure(name)
    default:
      return m.sayClear(name, when)
  }
}

/** " on Sunday, January 3", or nothing when the game is on the reader's own today. */
function dayUnlessToday(at: Date, m: PlayerPageMessages, clock: Clock): string {
  const today = localDay(at, clock.timeZone) === localDay(clock.now, clock.timeZone)
  return today ? '' : m.onDay(dayOf(at, clock.timeZone, clock.lang))
}

function nextGameSentence(team: string, next: PageGame, sport: string, m: PlayerPageMessages, clock: Clock): string {
  if (!next.timeSet) return m.nextUnset(team, next.home, next.opponent)
  const at = new Date(next.at)
  const kind = !next.exhibition ? '' : sport === 'MLB' ? m.springGame : m.preseasonGame
  return m.gameNext(team, next.home, next.opponent, dayOf(at, clock.timeZone, clock.lang), timeOf(at, clock.timeZone, clock.lang), kind)
}

function betweenSeasons(sport: string, schedule: PageSchedule, now: Date): boolean {
  if (schedule.state !== 'none') return false
  if (!schedule.next) return OFF_MONTHS[sport]?.includes(now.getUTCMonth() + 1) ?? false
  return new Date(schedule.next.at).getTime() - now.getTime() > OFF_SEASON_DAYS * 86_400_000
}

/** The club's game, when it matters to the question. `named` puts the football week in this sentence. */
/** Past midnight a late game was "last night", though nobody has slept yet. */
function doneSentence(sport: string, game: PageGame, m: PlayerPageMessages, clock: Clock) {
  if (windowOf(sport) === 'week') return m.gameDoneWeek
  return localDay(new Date(game.at), clock.timeZone) === localDay(clock.now, clock.timeZone) ? m.gameDoneDay : m.gameDoneNight
}

function gameSentences(facts: PlayerPageFacts, m: PlayerPageMessages, clock: Clock, named: boolean): string[] {
  const { schedule, team, sport } = facts
  if (!team) return []
  const { game, next } = schedule
  switch (schedule.state) {
    case 'upcoming': {
      const at = new Date(game!.at)
      const week = named && schedule.week != null ? m.inWeek(schedule.week) : ''
      if (!game!.timeSet) return [m.gameUnset(team, game!.home, game!.opponent, week)]
      return [m.game(team, game!.home, game!.opponent, week, dayUnlessToday(at, m, clock), timeOf(at, clock.timeZone, clock.lang))]
    }
    case 'live':
      return [m.gameLive(team, game!.home, game!.opponent, timeOf(new Date(game!.at), clock.timeZone, clock.lang))]
    case 'unknown':
      return []
    default: {
      const first =
        schedule.state === 'bye' && schedule.week != null
          ? m.gameBye(team, schedule.week)
          : schedule.state === 'done'
            ? doneSentence(sport, game!, m, clock)(team, game!.opponent)
            : betweenSeasons(sport, schedule, clock.now)
              ? betweenLine(sport, m)
              : null
      return [first, next ? nextGameSentence(team, next, sport, m, clock) : m.gameNone(team)].filter((s): s is string => s !== null)
    }
  }
}

function betweenLine(sport: string, m: PlayerPageMessages): string | null {
  return sport === 'NFL' ? m.betweenNFL : sport === 'NBA' ? m.betweenNBA : sport === 'NHL' ? m.betweenNHL : sport === 'MLB' ? m.betweenMLB : null
}

/** When to look again. Only while something can still change. */
function lookAgain(facts: PlayerPageFacts, m: PlayerPageMessages, clock: Clock): string | null {
  if (facts.schedule.state !== 'upcoming' || !facts.schedule.game?.timeSet) return null
  switch (facts.sport) {
    case 'NFL': {
      const at = new Date(new Date(facts.schedule.game.at).getTime() - NINETY_MINUTES)
      const today = localDay(at, clock.timeZone) === localDay(clock.now, clock.timeZone)
      return m.againNFL(today ? '' : m.onDay(weekdayOf(at, clock.timeZone, clock.lang)), timeOf(at, clock.timeZone, clock.lang))
    }
    case 'NBA':
      return m.againNBA
    case 'NHL':
      return m.againNHL
    case 'MLB':
      return m.againMLB
    default:
      return null
  }
}

function checkedLine(checkedAt: string | null, zoneIsTheirs: boolean, m: PlayerPageMessages, clock: Clock): string {
  const zone = zoneIsTheirs ? m.zoneYours : m.zoneEastern
  if (!checkedAt) return zone
  const at = new Date(checkedAt)
  const time = timeOf(at, clock.timeZone, clock.lang)
  const today = localDay(at, clock.timeZone) === localDay(clock.now, clock.timeZone)
  return `${today ? m.checkedToday(time) : m.checkedDay(dayOf(at, clock.timeZone, clock.lang), time)} ${zone}`
}

const HURT: ReadonlySet<Standing['kind']> = new Set(['out', 'ir', 'suspended'])
const UNSETTLED: ReadonlySet<Standing['kind']> = new Set(['questionable', 'doubtful'])
const CAN_PLAY: ReadonlySet<Standing['kind']> = new Set(['clear', 'probable', 'questionable'])

/** A Spanish time ends in its own period ("p. m."), so a sentence that ends with one needs no second. */
const clean = (text: string) => text.replace(/\bm\.\./g, 'm.')

/**
 * The schedule's day turns at 5 AM Eastern, so that a late game still belongs to its own night. From midnight until
 * then, a man with a game this afternoon was "No game tonight". If the reader's own date is already the game's, that
 * game is the one he is asking about; in Los Angeles it is still the evening before.
 */
function onReadersDay(facts: PlayerPageFacts, clock: Clock): PlayerPageFacts {
  const { state, next } = facts.schedule
  if (state !== 'none' || !next || windowOf(facts.sport) === 'week') return facts
  if (localDay(new Date(next.at), clock.timeZone) !== localDay(clock.now, clock.timeZone)) return facts
  return { ...facts, schedule: { ...facts.schedule, state: 'upcoming', game: next, next: null } }
}

export function buildPlayerAnswer(facts: PlayerPageFacts, clock: Clock & { zoneIsTheirs: boolean }): PlayerAnswer {
  const answer = composeAnswer(onReadersDay(facts, clock), clock)
  return { ...answer, lines: answer.lines.map(clean), checked: clean(answer.checked) }
}

function composeAnswer(facts: PlayerPageFacts, clock: Clock & { zoneIsTheirs: boolean }): PlayerAnswer {
  const m = messagesFor(playerPageMessages, clock.lang)
  const { standing, schedule } = facts
  const checked = checkedLine(facts.isTeam ? null : facts.checkedAt, clock.zoneIsTheirs, m, clock)
  const plain = { projection: null, checked }

  if (!facts.team) {
    if (standing.kind === 'noFeed') return { ...plain, tone: 'none', verdict: m.unknown, label: m.noReport, lines: [standingSentence(facts, m, clock)] }
    return { ...plain, tone: 'none', verdict: m.no, label: m.noTeam, lines: [m.sayNoTeam(facts.name)] }
  }

  const noGame = schedule.state === 'none' || schedule.state === 'bye' || schedule.state === 'done'
  const label = standingLabel(standing, facts.sport, m)
  const hurt = HURT.has(standing.kind)
  const unsettled = UNSETTLED.has(standing.kind)

  if (noGame) {
    const window = windowOf(facts.sport)
    const nothing = window === 'week' ? m.noGameWeek : window === 'tonight' ? m.noGameTonight : m.noGameToday
    const off = betweenSeasons(facts.sport, schedule, clock.now)
    const worthSaying = !facts.isTeam && standing.kind !== 'clear'
    const played = schedule.state === 'done' && facts.inThisGame && !facts.isTeam ? ` ${m.sayPlayedIt}` : ''
    const [about, ...then] = gameSentences(facts, m, clock, false)
    return {
      ...plain,
      tone: hurt ? 'bad' : unsettled ? 'warn' : 'none',
      verdict: schedule.state === 'done' ? m.playedAlready : nothing,
      label: hurt || unsettled ? label : schedule.state === 'bye' ? m.bye : off ? m.between : facts.isTeam || standing.kind !== 'clear' ? null : label,
      lines: [[`${about ?? ''}${played}`, ...then].join(' ').trim(), worthSaying ? standingSentence(facts, m, clock) : ''].filter(Boolean),
    }
  }

  const inWeek = gameSentences(facts, m, clock, true).join(' ')
  if (facts.isTeam) {
    // A club with no schedule on file is a club we cannot answer for.
    if (!schedule.game) return { ...plain, tone: 'none', verdict: m.unknown, label: null, lines: [m.gameNone(facts.team)] }
    return { ...plain, tone: 'good', verdict: m.yes, label: null, lines: [inWeek], projection: projectionLine(facts, m) }
  }

  // The box score outranks any report: he is on the field.
  if (schedule.state === 'live' && facts.inThisGame) {
    return { ...plain, tone: 'good', verdict: m.yes, label: null, lines: [`${m.sayInGame(facts.name)} ${gameSentences(facts, m, clock, false).join(' ')}`] }
  }

  // "No injury is listed for him" needs no week: the sentence after it names the game.
  const said = standingSentence(facts, m, clock, standing.kind === 'clear' ? NOWHEN : undefined)
  const game = gameSentences(facts, m, clock, false).join(' ')
  const join = (...bits: Array<string | null>) => bits.filter(Boolean).join(' ')
  const reported = standing.reportedAt ? m.reported(dayOf(new Date(standing.reportedAt), clock.timeZone, clock.lang)) : null
  // A date with no time is a calendar day, so it is read at noon UTC and never slips to the day before.
  const lastPlayed = facts.lastPlayedOn ? m.lastPlayed(dayOf(new Date(`${facts.lastPlayedOn}T12:00:00Z`), 'UTC', clock.lang)) : null

  switch (standing.kind) {
    case 'out':
    case 'ir':
    case 'suspended':
      return { ...plain, tone: 'bad', verdict: m.no, label, lines: [join(said, game), join(reported, lastPlayed)].filter(Boolean) }
    case 'doubtful':
      return { ...plain, tone: 'warn', verdict: m.unlikely, label, lines: [join(said, game), join(lastPlayed, lookAgain(facts, m, clock))].filter(Boolean) }
    case 'questionable':
      return {
        ...plain,
        tone: 'warn',
        verdict: m.notCertain,
        label,
        lines: [join(said, game), join(lastPlayed, lookAgain(facts, m, clock))].filter(Boolean),
        projection: projectionLine(facts, m, m.ifHePlays),
      }
    case 'probable':
      return { ...plain, tone: 'good', verdict: m.likely, label, lines: [join(said, game)], projection: projectionLine(facts, m) }
    case 'inactive':
      return { ...plain, tone: 'warn', verdict: m.unlikely, label, lines: [join(said, game)] }
    case 'noFeed':
    case 'unsure':
      return { ...plain, tone: 'none', verdict: m.unknown, label, lines: [join(said, inWeek)] }
    default:
      // No injury and no game all season: a player on the books who may never be used. "Yes" would be a guess.
      if (facts.hasPlayed === false) return { ...plain, tone: 'none', verdict: m.unknown, label, lines: [join(said, inWeek), m.sayUnused] }
      if (!schedule.game) return { ...plain, tone: 'none', verdict: m.clear, label: null, lines: [said] }
      // Regulars sit out preseason and spring games, so a healthy player is still not a "yes".
      if (schedule.game.exhibition) return { ...plain, tone: 'none', verdict: m.notCertain, label, lines: [join(said, inWeek), m.sayExhibition] }
      return { ...plain, tone: 'good', verdict: m.yesForNow, label, lines: [join(said, inWeek)], projection: projectionLine(facts, m) }
  }
}

function projectionLine(facts: PlayerPageFacts, m: PlayerPageMessages, lead = ''): PlayerAnswer['projection'] {
  const { projection, schedule, standing } = facts
  if (!projection || projection.points <= 0 || schedule.state !== 'upcoming') return null
  if (!facts.isTeam && !CAN_PLAY.has(standing.kind)) return null
  return { lead, points: m.points(projection.points.toFixed(1)), end: projection.perCatch ? m.perCatch : m.pointsEnd }
}

/** The same two lines when his facts could not be read at all. */
export function unreadPlayerMeta({ name, sport }: { name: string; sport: string }, lang: Lang): { title: string; description: string } {
  const m = messagesFor(playerPageMessages, lang)
  return { title: m.metaTitle(playerQuestion({ name, sport, isTeam: false, team: null }, lang)), description: `${m.unknown}. ${m.sayUnsure(name)}` }
}

/** Google's title and the lines under it. Always Eastern time: a crawler has no time zone. */
export function buildPlayerMeta(facts: PlayerPageFacts, lang: Lang, now: Date): { title: string; description: string } {
  const m = messagesFor(playerPageMessages, lang)
  const clock: Clock = { lang, timeZone: EASTERN, now }
  const question = playerQuestion(facts, lang)
  const answer = buildPlayerAnswer(facts, { ...clock, zoneIsTheirs: false })
  const title = facts.isTeam ? m.metaTeamTitle(question) : m.metaTitle(question)
  if (facts.isTeam) return { title, description: `${answer.verdict}. ${answer.lines[0]}` }

  // "Saquon Barkley (running back, Philadelphia Eagles)": the job and the club, once, right after his name.
  const who = [positionWords(facts.sport, facts.position, lang)?.one, facts.team].filter(Boolean).join(', ')
  const named = (text: string) => (who ? text.replace(facts.name, () => `${facts.name} (${who})`) : text)
  const updated = facts.checkedAt ? m.metaUpdated(dateOf(new Date(facts.checkedAt), EASTERN, lang)) : ''

  // One sentence that holds the status and the game, because Google shows about 155 letters.
  const { game, state } = facts.schedule
  const versus = game && (state === 'upcoming' || state === 'live') ? m.metaVersus(game.home, game.opponent) : ''
  const at = placed(facts, m, clock)
  const status = !facts.team || (state === 'live' && facts.inThisGame)
    ? answer.lines[0]!
    : standingSentence(facts, m, clock, { when: at.when && at.when + versus, miss: at.miss && at.miss + versus })
  // Google shows about two lines. After a game they go to the next one, not to the one that is over.
  const noGame = versus === '' && facts.team && state !== 'unknown' ? gameSentences(facts, m, clock, false).slice(state === 'done' ? -1 : 0).join(' ') : ''
  return { title, description: clean([`${answer.verdict}.`, named(status), noGame, updated].filter(Boolean).join(' ')) }
}

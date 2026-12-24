/**
 * King of the Hill: a crown worth points every week (+10 in football), and the most violent single-week
 * downside in any format here.
 *
 * Week 1's top scorer takes the crown. The King scores that bonus every week until he
 * LOSES — and when he does, he forfeits his top THREE scorers from that week to
 * waivers, where he has to bid against the league to get any of them back. That
 * week's top scorer takes the crown.
 *
 * 🛑 THE +10 AND THE THREE ARE DEFAULTS, NOT THE RULE (2026-12-23). The commissioner sets the bonus
 * (0–100, starting on the sport's own number: lib/king-of-the-hill/creation.ts), how many players a
 * dethroned King loses (0–3, never two at one position), and whether either applies in the playoffs
 * — lib/king-of-the-hill/rules.ts. By default the crown and the bonus
 * run THROUGH the playoffs and only the player losses stop there; "it all stops when the playoffs
 * start" is no longer true of any league. Every function here takes the league's own numbers, and
 * falls back to the defaults only when a caller has none to give.
 *
 * ⚠ THE PENALTY IS THAT WEEK'S BOX SCORE, NOT YOUR THREE BEST PLAYERS, and the
 * difference matters. Lose in a week your studs busted and you shed the bench
 * pieces that happened to go off; lose in a week everything fired and you shed
 * your actual roster. So the King's worst outcome is scoring a lot and losing
 * anyway, which is the one result nobody plans for.
 *
 * ⚠ AND THE CROWN INVERTS THE USUAL CONCENTRATION ADVICE ONE MORE TIME. Across
 * this repo, concentration is priced as fragility. For the King it is worse than
 * that: three players is exactly what the penalty takes, so a roster whose value
 * sits in three men can be gutted in a single afternoon. Spreading value is
 * genuinely correct here — the opposite of Pirate, where the protection cap
 * rewards concentrating.
 */

/** Points the King adds to his total every week he holds the crown. */
export const CROWN_BONUS = 10

/** Players forfeited to waivers when the King loses. */
export const CROWN_PENALTY_PLAYERS = 3

type CrownValue = {
  weeksRemaining: number
  /** Points the crown is worth if held to the playoffs. */
  maxPoints: number
  /** Points expected, given you keep it only until you lose. */
  expectedPoints: number
  basis: string
}

/**
 * What the crown is worth for the rest of the run.
 *
 * ⚠ EXPECTED, NOT MAXIMUM. Holding it to the playoffs is the ceiling and almost
 * nobody does — you keep it until you lose a matchup, so the honest figure is
 * the bonus times the weeks you expect to survive. At even odds that is two
 * weeks regardless of how many remain, the same geometric result as a single
 * elimination bracket. Quoting the maximum would overstate the crown by a factor
 * of four in mid-season.
 */
export function crownValue(args: {
  currentWeek: number
  /** First playoff week — the regular-season run this prices ends before it. */
  playoffStartWeek: number | null
  /** Odds the King keeps the crown in a given week. Defaults to even. */
  holdRate?: number
  /** The league's weekly crown bonus. Defaults to +10; 0 means the crown is worth no points. */
  bonus?: number
  /** Whether the bonus keeps counting in the playoffs (the default). */
  bonusInPlayoffs?: boolean
}): CrownValue | null {
  const { currentWeek, playoffStartWeek } = args
  const bonus = args.bonus ?? CROWN_BONUS
  if (!(bonus > 0)) return null
  if (playoffStartWeek == null || currentWeek < 1 || currentWeek >= playoffStartWeek) return null

  const weeksRemaining = playoffStartWeek - currentWeek
  const hold = Math.min(0.95, Math.max(0.05, args.holdRate ?? 0.5))

  /*
   * You bank this week for certain, then each further week only if you keep
   * winning: a geometric series in the hold rate, truncated at the playoffs.
   */
  let expectedWeeks = 0
  for (let k = 0; k < weeksRemaining; k += 1) expectedWeeks += Math.pow(hold, k)

  const maxPoints = Math.round(bonus * weeksRemaining * 100) / 100
  const expectedPoints = Math.round(bonus * expectedWeeks * 10) / 10
  const playoffs = args.bonusInPlayoffs === false
    ? ' The bonus stops when the playoffs start.'
    : ' The bonus keeps counting in the playoffs for whoever holds the crown.'

  return {
    weeksRemaining,
    maxPoints,
    expectedPoints,
    basis: `The crown is +${bonus} a week and there are ${weeksRemaining} regular-season weeks left — ${maxPoints} points if you never lose it. You will lose it, so the honest figure is about ${expectedPoints}: you bank this week and each one after only if you keep the crown.${playoffs}`,
  }
}

type CrownRisk = {
  /** What the three forfeited players are worth, in expectation. */
  exposedValue: number | null
  basis: string
}

/**
 * What losing the crown costs.
 *
 * ⚠ THE LARGEST SINGLE-EVENT ROSTER LOSS IN ANY FORMAT MODELLED HERE. Guillotine
 * ends your season; Pirate takes one player; this takes three at once and puts
 * them where the whole league can bid. The King is not risking a bad week, he is
 * risking his roster.
 *
 * Priced off the best three by VALUE as the expectation, because that is what
 * usually correlates with topping a box score — but the note says plainly that
 * the real rule is that week's scorers, since the two come apart exactly when a
 * manager most wants to know.
 */
export function crownRisk(args: { rosterValues: Array<number | null>; penaltyPlayers?: number }): CrownRisk | null {
  const players = args.penaltyPlayers ?? CROWN_PENALTY_PLAYERS
  if (!(players > 0)) return null
  const priced = args.rosterValues.filter((v): v is number => typeof v === 'number' && v > 0)
  if (priced.length === 0) return null

  const top = [...priced].sort((a, b) => b - a).slice(0, players)
  const exposedValue = top.reduce((a, b) => a + b, 0)
  const count = playersPhrase(players)

  return {
    exposedValue,
    basis: `Lose the crown and you forfeit ${count} to waivers — around ${exposedValue.toLocaleString()} of value if your best ${players === 1 ? 'player is the one who scores' : `${players} are the ones who score`}, and you bid against the whole league to get ${players === 1 ? 'that player' : 'any of them'} back. ⚠ The rule takes that WEEK'S top ${players === 1 ? 'scorer' : `scorers, one per position`}, not your best ${players === 1 ? 'player' : 'players'}, so a big week that still ends in losing the crown is the worst possible outcome.`,
  }
}

/** "1 player" / "3 players". */
function playersPhrase(count: number): string {
  return `${count} ${count === 1 ? 'player' : 'players'}`
}

/**
 * What beating the King is worth to everyone who is not the King.
 *
 * ⚠ THE CROWN IS ONLY HALF OF IT. Dethroning also dumps three of his players
 * onto waivers, and every manager in the league can bid. So a week where the
 * King looks beatable is a week to hold FAAB rather than spend it — the best
 * players of the season hit the wire in bursts, not steadily, and they only do
 * it when somebody topples him.
 */
export function dethroneNote(args: {
  /** True when the viewer is the current King. */
  viewerIsKing: boolean
  kingName?: string | null
  /** The league's weekly crown bonus. Defaults to +10. */
  bonus?: number
  /** Players a dethroned King loses in this league. Defaults to 3; 0 means none. */
  penaltyPlayers?: number
}): string {
  const who = args.kingName ? args.kingName : 'The King'
  const bonus = args.bonus ?? CROWN_BONUS
  const players = args.penaltyPlayers ?? CROWN_PENALTY_PLAYERS
  const prize = bonus > 0 ? `the crown and the +${bonus}` : 'the crown'

  if (args.viewerIsKing) {
    return players > 0
      ? `You are wearing the crown. Every manager in this league is measuring their week against yours, and the week you slip ${playersPhrase(players)} of yours ${players === 1 ? 'goes' : 'go'} to the wire for the league to bid on. Trade for consistency over upside while you hold it.`
      : 'You are wearing the crown. Every manager in this league is measuring their week against yours. A dethroned King keeps their players in this league, so the crown is the only thing at stake.'
  }
  return players > 0
    ? `${who} holds ${prize}. Taking it is worth the crown AND puts ${playersPhrase(players)} of theirs on waivers for the whole league to bid on — so hold FAAB for the week the King looks beatable. In this format the best players hit the wire in bursts, and only when somebody topples the King.`
    : `${who} holds ${prize}. A dethroned King keeps their players in this league, so taking the crown is worth ${bonus > 0 ? `the +${bonus} a week` : 'the title'} and nothing lands on waivers.`
}

/** Before the first week is decided nobody holds the crown, so there is no King to beat and nobody to lose players. */
export function vacantCrownNote(args: { bonus?: number }): string {
  const bonus = args.bonus ?? CROWN_BONUS
  return `Nobody wears the crown yet. The highest scorer of the first finished week takes it${bonus > 0 ? ` and scores +${bonus} a week from then on` : ''}.`
}

/**
 * The one-paragraph format note for a trade in this league, in the league's own numbers.
 *
 * ⚠ A KEEPER BASE IS SAID OUT LOUD. King of the Hill sits on a Redraft or a Keeper league. This note prices the
 * crown; it does not price what a kept player costs, so a keeper-based league is told so rather than
 * being read as a league where nothing carries over.
 */
export function kingOfTheHillFormatNote(args: {
  bonus?: number
  penaltyPlayers?: number
  crownMode?: 'matchup' | 'top_score'
  playoffDrops?: boolean
  playoffBonus?: boolean
  keeperBase?: boolean
}): string {
  const bonus = args.bonus ?? CROWN_BONUS
  const players = args.penaltyPlayers ?? CROWN_PENALTY_PLAYERS
  const loses = args.crownMode === 'top_score' ? 'is outscored by any team' : 'loses their matchup'
  const holds = bonus > 0 ? `the King scores +${bonus} a week` : 'the King scores no bonus'
  const penalty = players > 0
    ? `forfeits that week's top ${players === 1 ? 'scorer' : `${players} scorers, one per position,`} to waivers for the whole league to bid on. It is the biggest single-week roster loss in any format here`
    : 'gives up the crown and keeps their players'
  const playoffParts = [
    bonus > 0 ? (args.playoffBonus === false ? 'the bonus stops' : 'the bonus still counts') : null,
    players > 0 ? (args.playoffDrops === true ? 'a dethroned King still loses players' : 'a dethroned King keeps their players') : null,
  ].filter(Boolean)
  const playoffs = playoffParts.length ? ` In the playoffs ${playoffParts.join(' and ')}.` : ''
  const keeper = args.keeperBase
    ? ' This is a Keeper league underneath: players carry into next season, and what a kept player costs is not priced in this note.'
    : ''
  return `King of the Hill: ${holds} until the week the King ${loses}, and then ${penalty}.${playoffs}${keeper}`
}

/**
 * The concentration correction, which runs opposite to Pirate.
 *
 * Stated explicitly because this repo now contains both rules, and applying the
 * wrong one is worse than applying neither: Pirate's protection cap rewards
 * stacking value into three men, and this format's penalty takes exactly three.
 */
export function crownConcentrationNote(args: { viewerIsKing: boolean; penaltyPlayers?: number }): string | null {
  if (!args.viewerIsKing) return null
  const players = args.penaltyPlayers ?? CROWN_PENALTY_PLAYERS
  if (!(players > 0)) return null
  return `Spread value while you hold the crown. The penalty takes ${playersPhrase(players)}, so a roster whose worth sits in ${players === 1 ? 'one player' : `${players} players`} can be gutted in one afternoon — this is the reverse of a Pirate league, where a protection cap makes concentrating into three the safe play.`
}

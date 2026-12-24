/**
 * King of the Hill: the league's rules, and how to read them off a league.
 *
 * THE RULE SET (owner, 2026-12-23):
 *   - A King of the Hill league is a Redraft or a Keeper league with a crown on top.
 *   - The highest-scoring team of the league's first week is the first King (week 1, or the week a league
 *     drafted mid-season starts in).
 *   - Every week he holds the crown, the King scores a bonus. A new league starts on its sport's own number
 *     (`KOTH_STARTING_BONUS`, ./creation.ts): +10 in football. A league with no number stored plays +10.
 *   - The commissioner picks how the crown is defended:
 *       `matchup`    the King keeps it by winning his head-to-head game;
 *       `top_score`  the King keeps it only by outscoring every other team.
 *   - A King who loses the crown loses his top scorers of that week to waivers (default 3, never two
 *     from the same position), where anyone, the old King included, can bid on them.
 *   - That week's highest scorer is the new King.
 *   - In the playoffs the crown carries on. The drops stop unless the commissioner turns them on.
 *   - The playoff champion ends the season as the King of the Hill.
 *
 * WHERE A LEAGUE KEEPS THIS. A King of the Hill league stores its base as `League.leagueType`
 * (`redraft` or `keeper`) so every weekly engine treats it as the standard league it is, and
 * `king_of_the_hill` as `League.leagueVariant`. Its rules are in `settings.conceptSetup.kingOfTheHill`
 * (written at creation) and `settings.conceptRules.extensions.kingOfTheHill` (the commissioner's later
 * edits, which win). Every value is validated on read, so neither place can hold a rule the editor
 * would refuse.
 *
 * Pure.
 */
import { interpolateTemplate } from '@/lib/i18n/interpolate'
import { tOr } from '@/lib/i18n/tInterpolate'
import { CROWN_BONUS, CROWN_PENALTY_PLAYERS } from '@/lib/trade-intel/kingOfTheHill'

export const KOTH_VARIANT = 'king_of_the_hill'
export const KOTH_RULES_KEY = 'kingOfTheHill'

export const KOTH_BASE_FORMATS = [
  { id: 'redraft', label: 'King of the Hill Redraft', hint: 'A fresh draft every season.' },
  { id: 'keeper', label: 'King of the Hill Keeper', hint: 'Managers keep a few players each season.' },
] as const
export type KothBaseFormat = (typeof KOTH_BASE_FORMATS)[number]['id']

export function isKothBaseFormat(value: unknown): value is KothBaseFormat {
  return KOTH_BASE_FORMATS.some(({ id }) => id === value)
}

export const KOTH_CROWN_MODES = [
  { id: 'matchup', label: 'Win the weekly matchup', hint: 'The King keeps the crown by winning their head-to-head game.' },
  { id: 'top_score', label: 'Outscore the whole league', hint: 'The King keeps the crown only as the week’s highest scorer.' },
] as const
export type KothCrownMode = (typeof KOTH_CROWN_MODES)[number]['id']

export function isKothCrownMode(value: unknown): value is KothCrownMode {
  return KOTH_CROWN_MODES.some(({ id }) => id === value)
}

export const KOTH_DEFAULT_CROWN_BONUS = CROWN_BONUS
export const KOTH_CROWN_BONUS_MIN = 0
export const KOTH_CROWN_BONUS_MAX = 100
export const KOTH_DEFAULT_DROP_COUNT = CROWN_PENALTY_PLAYERS
export const KOTH_DROP_COUNT_MIN = 0
export const KOTH_DROP_COUNT_MAX = 3
export const KOTH_DEFAULT_CROWN_MODE: KothCrownMode = 'matchup'

export type KingOfTheHillRules = {
  baseFormat: KothBaseFormat
  /** Points added to the King's score every week he holds the crown. */
  crownBonus: number
  crownMode: KothCrownMode
  /** Players a dethroned King loses to waivers, one per position. 0 turns the penalty off. */
  dropCount: number
  /** The King's bonus counts in playoff games. */
  playoffBonus: boolean
  /** A King dethroned in the playoffs loses players too. Off unless the commissioner turns it on. */
  playoffDrops: boolean
  /** Nobody sets a lineup: every team is scored on its best one. Fixed once the draft starts (./bestBall.ts). */
  bestBall: boolean
}

export const KOTH_DEFAULT_RULES: KingOfTheHillRules = {
  baseFormat: 'redraft',
  crownBonus: KOTH_DEFAULT_CROWN_BONUS,
  crownMode: KOTH_DEFAULT_CROWN_MODE,
  dropCount: KOTH_DEFAULT_DROP_COUNT,
  playoffBonus: true,
  playoffDrops: false,
  bestBall: false,
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

const round2 = (n: number) => Math.round(n * 100) / 100

/** A bonus a commissioner may save: 0 to 100 points, two decimals at most. */
export function isKothCrownBonus(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= KOTH_CROWN_BONUS_MIN &&
    value <= KOTH_CROWN_BONUS_MAX && round2(value) === value
}

export function isKothDropCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= KOTH_DROP_COUNT_MIN && value <= KOTH_DROP_COUNT_MAX
}

function readBonus(value: unknown): number {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value
  if (typeof n !== 'number' || !Number.isFinite(n)) return KOTH_DEFAULT_CROWN_BONUS
  return round2(Math.max(KOTH_CROWN_BONUS_MIN, Math.min(KOTH_CROWN_BONUS_MAX, n)))
}

function readDropCount(value: unknown): number {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value
  if (typeof n !== 'number' || !Number.isFinite(n)) return KOTH_DEFAULT_DROP_COUNT
  return Math.max(KOTH_DROP_COUNT_MIN, Math.min(KOTH_DROP_COUNT_MAX, Math.floor(n)))
}

/** One rules object from a raw one: anything unreadable becomes the default. */
export function normalizeKingOfTheHillRules(raw: unknown): KingOfTheHillRules {
  const r = record(raw)
  return {
    baseFormat: isKothBaseFormat(r.baseFormat) ? r.baseFormat : KOTH_DEFAULT_RULES.baseFormat,
    crownBonus: readBonus(r.crownBonus),
    crownMode: isKothCrownMode(r.crownMode) ? r.crownMode : KOTH_DEFAULT_CROWN_MODE,
    dropCount: readDropCount(r.dropCount),
    playoffBonus: r.playoffBonus !== false,
    playoffDrops: r.playoffDrops === true,
    bestBall: r.bestBall === true,
  }
}

/** The rules a league plays by: creation's copy, with the commissioner's later edits on top. */
export function readKingOfTheHillRules(settings: unknown): KingOfTheHillRules {
  const root = record(settings)
  const setup = record(record(root.conceptSetup)[KOTH_RULES_KEY])
  const edits = record(record(record(root.conceptRules).extensions)[KOTH_RULES_KEY])
  const rules = normalizeKingOfTheHillRules({ ...setup, ...edits })
  // The base is fixed at creation: it decides which league this is, and no later edit may move it.
  return { ...rules, baseFormat: isKothBaseFormat(setup.baseFormat) ? setup.baseFormat : rules.baseFormat }
}

const KOTH_NAMES = new Set(['king_of_the_hill', 'king of the hill', 'king-of-the-hill', 'koth', 'kingofthehill'])

function isKothName(value: unknown): boolean {
  return typeof value === 'string' && KOTH_NAMES.has(value.trim().toLowerCase())
}

/** Whether a stored variant, type or alias tag names King of the Hill, in any spelling the app has used. */
export const isKingOfTheHillName = isKothName

/**
 * Whether a league plays King of the Hill. The variant is how a league made here says so; the type and
 * the stored concept cover a league whose type was confirmed as King of the Hill by its commissioner.
 */
export function isKingOfTheHillLeague(league: {
  leagueType?: string | null
  leagueVariant?: string | null
  settings?: unknown
} | null | undefined): boolean {
  if (!league) return false
  if (isKothName(league.leagueVariant) || isKothName(league.leagueType)) return true
  const rules = record(record(league.settings).conceptRules)
  if (isKothName(rules.concept)) return true
  return Array.isArray(rules.aliasTags) && rules.aliasTags.some(isKothName) &&
    Object.keys(record(record(record(league.settings).conceptSetup)[KOTH_RULES_KEY])).length > 0
}

/** The base format a create request asks for. Redraft unless it names keeper. */
export function kothBaseFromSetup(conceptSetup: unknown): KothBaseFormat {
  const setup = record(record(conceptSetup)[KOTH_RULES_KEY])
  return isKothBaseFormat(setup.baseFormat) ? setup.baseFormat : 'redraft'
}

/** Whether the drops apply in this week. Regular season always; the playoffs only when turned on. */
export function kothDropsApply(isPlayoffs: boolean, rules: Pick<KingOfTheHillRules, 'dropCount' | 'playoffDrops'>): boolean {
  return rules.dropCount > 0 && (!isPlayoffs || rules.playoffDrops)
}

/** The bonus the King scores in this week. */
export function kothBonusFor(isPlayoffs: boolean, rules: Pick<KingOfTheHillRules, 'crownBonus' | 'playoffBonus'>): number {
  return !isPlayoffs || rules.playoffBonus ? rules.crownBonus : 0
}

/** `t` from `useLanguage()`: a catalog key to the reader's language. */
export type Translate = (key: string) => string

/** English beside the catalog key that says the same thing (lib/i18n/league-rules-copy.ts, `leagueRules.koth.*`). */
type KothCopy = { key: string; en: string; vars?: Record<string, string | number> }

/** In the reader's language with `t`; the English, never a raw key, without it or while its dictionary loads. */
export function say({ key, en, vars }: KothCopy, t?: Translate): string {
  return interpolateTemplate(t ? tOr(t, `leagueRules.koth.${key}`, en) : en, vars ?? {})
}

/** A crown rule's name and one-line explanation, as the create form and League Settings offer it. */
export function kothCrownModeText(id: KothCrownMode, t?: Translate): { label: string; hint: string } {
  const mode = KOTH_CROWN_MODES.find((m) => m.id === id) ?? KOTH_CROWN_MODES[0]
  return { label: say({ key: `mode.${mode.id}`, en: mode.label }, t), hint: say({ key: `mode.${mode.id}.hint`, en: mode.hint }, t) }
}

/** The league type's name and one-line explanation, as the create form and League Settings show it. */
export function kothBaseText(id: KothBaseFormat, t?: Translate): { label: string; hint: string } {
  const base = KOTH_BASE_FORMATS.find((b) => b.id === id) ?? KOTH_BASE_FORMATS[0]
  return { label: say({ key: `base.${base.id}.label`, en: base.label }, t), hint: say({ key: `base.${base.id}.hint`, en: base.hint }, t) }
}

/**
 * The whole season in plain words: the create screen, the rules page and the settings card all show these. English,
 * or the reader's language with `t`. The League Rules popup says the same season from the same keys
 * (lib/league-rules-explainer/explain.ts), so a line reworded there is reworded here.
 */
export function kingOfTheHillRuleLines(rules: KingOfTheHillRules = KOTH_DEFAULT_RULES, t?: Translate): string[] {
  const bonus = rules.crownBonus
  const drops = rules.dropCount
  const lines: Array<KothCopy | null> = [
    rules.baseFormat === 'keeper'
      ? { key: 'base.keeper', en: 'A Keeper league with a crown: managers keep players between seasons, and one team wears the crown each week.' }
      : { key: 'base.redraft', en: 'A Redraft league with a crown: a fresh draft every season, and one team wears the crown each week.' },
    rules.bestBall
      ? { key: 'bestBall', en: 'Best ball lineups: nobody sets a lineup. Each week every team is scored on its best possible one.' }
      : null,
    { key: 'first', en: 'The highest-scoring team of the league’s first week is the first King of the Hill.' },
    bonus <= 0
      ? { key: 'bonus.none', en: 'The King scores no bonus in this league.' }
      : bonus === 1
        ? { key: 'bonus.one', en: 'The King scores +{{n}} point every week they hold the crown.', vars: { n: bonus } }
        : { key: 'bonus.other', en: 'The King scores +{{n}} points every week they hold the crown.', vars: { n: bonus } },
    rules.crownMode === 'top_score'
      ? { key: 'defend.top_score', en: 'To keep the crown, the King has to be the highest-scoring team in the league that week.' }
      : { key: 'defend.matchup', en: 'To keep the crown, the King has to win their head-to-head matchup that week.' },
    drops > 1
      ? { key: 'drops.other', en: 'A King who loses the crown loses their top {{n}} scorers of that week, one from each position, never two from the same position. They go to waivers, where any manager can bid FAAB on them, the old King included.', vars: { n: drops } }
      : drops === 1
        ? { key: 'drops.one', en: 'A King who loses the crown loses their top scorer of that week. That player goes to waivers, where any manager can bid FAAB on them, the old King included.' }
        : { key: 'drops.none', en: 'A King who loses the crown keeps their players in this league.' },
    { key: 'next', en: 'That week’s highest scorer becomes the new King. League chat announces the King every week.' },
    // With no players lost at all, the playoff switch has nothing to say.
    drops === 0
      ? { key: 'playoffs.crown', en: 'The crown carries into the playoffs.' }
      : rules.playoffDrops
        ? { key: 'playoffs.drops.on', en: 'The crown carries into the playoffs, and a King dethroned there still loses players.' }
        : { key: 'playoffs.drops.off', en: 'The crown carries into the playoffs, but nobody loses players there.' },
    rules.playoffBonus || bonus === 0 ? null : { key: 'playoffs.bonus.off', en: 'The King’s bonus stops when the playoffs start.' },
    { key: 'champion', en: 'The playoff champion is crowned King of the Hill for the season.' },
    { key: 'renew', en: 'After that, the commissioner can start next season with the same rules. The crown starts open again in Week 1.' },
  ]
  return lines.flatMap((line) => (line ? [say(line, t)] : []))
}

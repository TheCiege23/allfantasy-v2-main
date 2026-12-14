/**
 * The weekly recap's awards as cards (2026-12-13).
 *
 * The recap names the week's awards in its text ("🚀 Boom of the week: Bench Mob, 142.3"). This module
 * is the ONE place that line is worded and the one place it is read back, so the cards under the recap
 * and the share image always say what the recap says.
 *
 * WHY READ THE TEXT RATHER THAN STORE THE AWARDS BESIDE IT:
 *  - every recap already posted gets cards, with no backfill;
 *  - a recap the commissioner edited in review (lib/recap-review) shows cards only for the award lines
 *    they kept, so a card never says something the commissioner removed;
 *  - the three post paths (Sleeper, native, review-approved) need no extra plumbing.
 * The cost is that writer and reader must agree. They share the constants below, and
 * __tests__/league-chat/recap-awards.test.ts round-trips every line.
 *
 * PURE and client-safe: no prisma, no fetch.
 */

export const RECAP_AWARD_KINDS = ['boom', 'bust', 'escape', 'hammer'] as const
export type RecapAwardKind = (typeof RECAP_AWARD_KINDS)[number]

/** A score award names one team and its points; a game award names a winner, a loser and the margin. */
const AWARD: Record<RecapAwardKind, { emoji: string; label: string; shape: 'score' | 'game' }> = {
  boom: { emoji: '🚀', label: 'Boom of the week', shape: 'score' },
  bust: { emoji: '🥀', label: 'Bust of the week', shape: 'score' },
  escape: { emoji: '😅', label: 'Narrow escape', shape: 'game' },
  hammer: { emoji: '🔨', label: 'Hammer of the week', shape: 'game' },
}

/** The section heading the award lines sit under in the recap text. */
export const RECAP_AWARDS_HEADING = '🏆 Weekly awards'

export function isRecapAwardKind(v: unknown): v is RecapAwardKind {
  return typeof v === 'string' && (RECAP_AWARD_KINDS as readonly string[]).includes(v)
}

export function recapAwardLabel(kind: RecapAwardKind): string {
  return AWARD[kind].label
}

const prefix = (kind: RecapAwardKind) => `${AWARD[kind].emoji} ${AWARD[kind].label}: `

/** "  🚀 Boom of the week: Bench Mob, 142.3" */
export function recapScoreAwardLine(kind: 'boom' | 'bust', name: string, points: number): string {
  return `  ${prefix(kind)}${name}, ${points.toFixed(1)}`
}

/** "  😅 Narrow escape: Bench Mob over Taco Tuesday by 0.4" */
export function recapGameAwardLine(kind: 'escape' | 'hammer', winner: string, loser: string, margin: number): string {
  return `  ${prefix(kind)}${winner} over ${loser} by ${margin.toFixed(1)}`
}

export type RecapAward = {
  kind: RecapAwardKind
  emoji: string
  label: string
  /** The team the award goes to: the scorer, or the game's winner. */
  name: string
  /** The beaten team, for a game award. Null for a score award. */
  opponent: string | null
  /** Points for a score award; the winning margin for a game award. */
  value: number
  unit: 'pts' | 'margin'
}

const SCORE = /^(.+), (-?\d+(?:\.\d+)?)$/
const GAME = /^(.+) by (\d+(?:\.\d+)?)$/

function readLine(kind: RecapAwardKind, rest: string): RecapAward | null {
  const { emoji, label, shape } = AWARD[kind]
  if (shape === 'score') {
    const m = SCORE.exec(rest)
    const value = m ? Number(m[2]) : NaN
    const name = m?.[1]?.trim()
    if (!name || !Number.isFinite(value)) return null
    return { kind, emoji, label, name, opponent: null, value, unit: 'pts' }
  }
  const m = GAME.exec(rest)
  const value = m ? Number(m[2]) : NaN
  const teams = m?.[1]?.trim()
  if (!teams || !Number.isFinite(value)) return null
  /*
   * "A over B". A team NAMED with " over " in it ("Game Over Brady") makes the split ambiguous, and a
   * wrong split would put half a team's name on a card. So only an unambiguous line is split; any
   * other keeps both teams together as the recap printed them.
   */
  const parts = teams.split(' over ')
  if (parts.length === 2 && parts[0]!.trim() && parts[1]!.trim()) {
    return { kind, emoji, label, name: parts[0]!.trim(), opponent: parts[1]!.trim(), value, unit: 'margin' }
  }
  return { kind, emoji, label, name: teams, opponent: null, value, unit: 'margin' }
}

/**
 * The awards a recap names, in the recap's own order. Each award at most once (the first line wins).
 * A line that was reworded or removed is simply not an award: nothing is guessed.
 */
export function parseRecapAwards(text: string | null | undefined): RecapAward[] {
  if (typeof text !== 'string' || !text) return []
  const out: RecapAward[] = []
  const seen = new Set<RecapAwardKind>()
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (!line) continue
    for (const kind of RECAP_AWARD_KINDS) {
      if (seen.has(kind) || !line.startsWith(prefix(kind))) continue
      const award = readLine(kind, line.slice(prefix(kind).length).trim())
      if (award) {
        out.push(award)
        seen.add(kind)
      }
      break
    }
  }
  return out
}

/**
 * The recap's text with the awards section taken out, for a screen that draws the awards as cards
 * (so each award is said once). Only the lines `parseRecapAwards` turned into cards are removed, and
 * the heading goes only when no award line is left under it — an award line that could not be read
 * stays in the text, where the reader can still see it.
 */
export function recapTextWithoutAwards(text: string): string {
  const awards = parseRecapAwards(text)
  if (awards.length === 0) return text
  const carded = new Set(awards.map((a) => a.kind))
  const taken = new Set<RecapAwardKind>()
  const kept: string[] = []
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    const kind = RECAP_AWARD_KINDS.find((k) => carded.has(k) && !taken.has(k) && line.startsWith(prefix(k)))
    if (kind && readLine(kind, line.slice(prefix(kind).length).trim())) {
      taken.add(kind)
      continue
    }
    kept.push(raw)
  }
  // Drop the heading when nothing is left under it (the next non-blank line is not an indented award line).
  const out: string[] = []
  for (let i = 0; i < kept.length; i += 1) {
    if (kept[i]!.trim() === RECAP_AWARDS_HEADING) {
      const next = kept[i + 1]
      const hasLineUnder = typeof next === 'string' && next.trim() !== '' && /^\s/.test(next)
      if (!hasLineUnder) {
        // Also drop the blank line that introduced the section.
        if (out.length > 0 && out[out.length - 1]!.trim() === '') out.pop()
        continue
      }
    }
    out.push(kept[i]!)
  }
  return out.join('\n')
}

/** The week a recap is for, from the card the post carries (`{ weeklyRecap, season, week }`). Null when absent. */
export function recapWeekOf(metadata: Record<string, unknown> | null | undefined): number | null {
  const w = metadata && typeof metadata === 'object' ? Number((metadata as Record<string, unknown>).week) : NaN
  return Number.isInteger(w) && w > 0 ? w : null
}

/** The season a recap is for, as the post recorded it ("2026"). Null when absent. */
export function recapSeasonOf(metadata: Record<string, unknown> | null | undefined): string | null {
  const s = metadata && typeof metadata === 'object' ? (metadata as Record<string, unknown>).season : null
  const text = typeof s === 'string' ? s.trim() : typeof s === 'number' && Number.isFinite(s) ? String(s) : ''
  return text || null
}

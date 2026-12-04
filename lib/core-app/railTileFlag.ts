import type { LeagueDot } from '@/lib/core-app/leagueDot'

/**
 * The one word under a flagged crest on the COLLAPSED league rail (AfCoreShell).
 *
 * The collapsed rail is a strip of 42px crests, and a flagged league showed its status by the dot's
 * colour alone: the words ("Fix lineup") lived only in a hover tooltip, which a finger cannot open —
 * and touch tablets default to the collapsed strip (af-core-shell.css, the 1281px note). So the strip
 * now carries a short word under the crest. Opening the rail by default on tablets was the other
 * option and is ruled out: a 300px list beside the nav leaves an iPad a ~290px page.
 *
 * One word per league, in the dot's own order of precedence (a lineup to fix outranks everything), so
 * the word and the dot's colour can never disagree. `mark` is /leagues' dot (leagueDot.ts) for a
 * league with no lineup check result; its colours map onto the same three words.
 */
export type RailTileFlagKind = 'lineup' | 'check' | 'drafting' | 'offer'
export type RailTileFlagTone = 'bad' | 'warn' | 'draft'

export function railTileFlag(input: {
  attention: ReadonlyArray<string> | null | undefined
  mark: LeagueDot | null | undefined
}): { kind: RailTileFlagKind; tone: RailTileFlagTone } | null {
  const attention = input.attention ?? []
  if (attention.includes('lineup')) return { kind: 'lineup', tone: 'bad' }
  if (input.mark === 'red') return { kind: 'lineup', tone: 'bad' }
  if (input.mark === 'cyan') return { kind: 'drafting', tone: 'draft' }
  if (input.mark === 'amber') return { kind: 'check', tone: 'warn' }
  if (attention.includes('check')) return { kind: 'check', tone: 'warn' }
  if (attention.includes('drafting')) return { kind: 'drafting', tone: 'draft' }
  if (attention.includes('offer')) return { kind: 'offer', tone: 'warn' }
  return null
}

import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))
vi.mock('@/lib/league-chat/chimmyMoments', () => ({ chimmyMomentDedupeCacheKey: () => 'k', postChimmyMoment: vi.fn() }))

import {
  parseRecapAwards,
  recapGameAwardLine,
  recapScoreAwardLine,
  recapSeasonOf,
  recapTextWithoutAwards,
  recapWeekOf,
} from '@/lib/league-chat/recapAwards'
import { weeklyAwardLines } from '@/lib/league-chat/weeklyRecapMoment'

/*
 * The weekly recap's awards as cards. The cards are read back from the recap's own text, so the line
 * the recap prints and the line the cards read must be the same line — pinned here in both directions.
 */

const RECAP = [
  '📺 Week 8 recap — Sunday Night Redraft (2026)',
  '',
  '🏈 Results',
  '  Bench Mob 142.3 def. Taco Tuesday 141.9',
  '',
  '📈 Top of the table: 1. Bench Mob (6-2) · 2. Taco Tuesday (5-3)',
  '',
  '🏆 Weekly awards',
  '  🚀 Boom of the week: Waiver Wire Wizards, 168.1',
  '  🥀 Bust of the week: Gridiron Ghosts, 59.3',
  '  😅 Narrow escape: Bench Mob over Taco Tuesday by 0.4',
  '  🔨 Hammer of the week: Waiver Wire Wizards over Gridiron Ghosts by 108.8',
  '',
  '🎙 My call',
  '  Bench Mob got past Taco Tuesday by 0.4. Survive and advance.',
  '',
  'Every number here comes from your real matchups. The full records book is in the Legacy tab.',
].join('\n')

describe('the award lines the recap prints', () => {
  it('🛑 are worded exactly as they were before the cards (a posted recap must not change)', () => {
    expect(recapScoreAwardLine('boom', 'MisterG201', 255)).toBe('  🚀 Boom of the week: MisterG201, 255.0')
    expect(recapScoreAwardLine('bust', 'Gooby', 59.32)).toBe('  🥀 Bust of the week: Gooby, 59.3')
    expect(recapGameAwardLine('escape', 'A', 'B', 0.84)).toBe('  😅 Narrow escape: A over B by 0.8')
    expect(recapGameAwardLine('hammer', 'A', 'B', 40)).toBe('  🔨 Hammer of the week: A over B by 40.0')
  })

  it('🛑 round-trip: what weeklyAwardLines writes, parseRecapAwards reads back', () => {
    const names: Record<string, string> = { a: 'Bench Mob', b: 'Taco Tuesday', c: 'Wizards', d: 'Ghosts' }
    const lines = weeklyAwardLines(
      {
        season: '2026',
        week: 8,
        topScore: { ownerId: 'c', points: 168.12, season: '2026', week: 8 },
        lowScore: { ownerId: 'd', points: 59.3, season: '2026', week: 8 },
        narrowEscape: { winnerOwnerId: 'a', loserOwnerId: 'b', margin: 0.4, season: '2026', week: 8 },
        biggestBlowout: { winnerOwnerId: 'c', loserOwnerId: 'd', margin: 108.8, season: '2026', week: 8 },
      },
      (id) => names[String(id)] ?? 'Manager',
    )
    expect(lines.slice(0, 2)).toEqual(['', '🏆 Weekly awards'])
    expect(parseRecapAwards(lines.join('\n'))).toEqual([
      { kind: 'boom', emoji: '🚀', label: 'Boom of the week', name: 'Wizards', opponent: null, value: 168.1, unit: 'pts' },
      { kind: 'bust', emoji: '🥀', label: 'Bust of the week', name: 'Ghosts', opponent: null, value: 59.3, unit: 'pts' },
      { kind: 'escape', emoji: '😅', label: 'Narrow escape', name: 'Bench Mob', opponent: 'Taco Tuesday', value: 0.4, unit: 'margin' },
      { kind: 'hammer', emoji: '🔨', label: 'Hammer of the week', name: 'Wizards', opponent: 'Ghosts', value: 108.8, unit: 'margin' },
    ])
  })
})

describe('parseRecapAwards', () => {
  it('reads the four awards out of a whole recap, in the recap’s order', () => {
    expect(parseRecapAwards(RECAP).map((a) => [a.kind, a.name, a.opponent, a.value])).toEqual([
      ['boom', 'Waiver Wire Wizards', null, 168.1],
      ['bust', 'Gridiron Ghosts', null, 59.3],
      ['escape', 'Bench Mob', 'Taco Tuesday', 0.4],
      ['hammer', 'Waiver Wire Wizards', 'Gridiron Ghosts', 108.8],
    ])
  })

  it('keeps a team name that has a comma in it whole', () => {
    const [a] = parseRecapAwards('  🚀 Boom of the week: Smith, Jr. & Sons, 140.2')
    expect(a).toMatchObject({ name: 'Smith, Jr. & Sons', value: 140.2 })
  })

  it('🛑 does not guess at a split when a team is NAMED with " over " in it', () => {
    const [a] = parseRecapAwards('  😅 Narrow escape: Game Over Brady over Bench Mob by 1.2')
    // Capital "Over" is not the separator, so this one still splits cleanly…
    expect(a).toMatchObject({ name: 'Game Over Brady', opponent: 'Bench Mob', value: 1.2 })
    // …but a lowercase " over " inside a name is ambiguous: both teams stay together, as printed.
    const [b] = parseRecapAwards('  😅 Narrow escape: Hung over Again over Bench Mob by 1.2')
    expect(b).toMatchObject({ name: 'Hung over Again over Bench Mob', opponent: null, value: 1.2 })
  })

  it('a line the commissioner reworded or removed in review is not an award', () => {
    const edited = RECAP.replace('  🥀 Bust of the week: Gridiron Ghosts, 59.3\n', '').replace(
      '🔨 Hammer of the week: Waiver Wire Wizards over Gridiron Ghosts by 108.8',
      '🔨 Hammer of the week goes to the Wizards, obviously',
    )
    expect(parseRecapAwards(edited).map((a) => a.kind)).toEqual(['boom', 'escape'])
  })

  it('names each award once, and nothing at all for text that is not a recap', () => {
    const twice = `${RECAP}\n  🚀 Boom of the week: Someone Else, 999.0`
    expect(parseRecapAwards(twice).filter((a) => a.kind === 'boom')).toHaveLength(1)
    expect(parseRecapAwards(twice)[0]!.name).toBe('Waiver Wire Wizards')
    for (const junk of [null, undefined, '', 'gg', 'Boom of the week: me, 1.0', '🚀 Boom of the week: , 1.0', '🚀 Boom of the week: me, lots']) {
      expect(parseRecapAwards(junk as never)).toEqual([])
    }
  })
})

describe('recapTextWithoutAwards', () => {
  it('🛑 takes the awards section out, heading included, and leaves the rest byte for byte', () => {
    const out = recapTextWithoutAwards(RECAP)
    expect(out).toBe(
      [
        '📺 Week 8 recap — Sunday Night Redraft (2026)',
        '',
        '🏈 Results',
        '  Bench Mob 142.3 def. Taco Tuesday 141.9',
        '',
        '📈 Top of the table: 1. Bench Mob (6-2) · 2. Taco Tuesday (5-3)',
        '',
        '🎙 My call',
        '  Bench Mob got past Taco Tuesday by 0.4. Survive and advance.',
        '',
        'Every number here comes from your real matchups. The full records book is in the Legacy tab.',
      ].join('\n'),
    )
  })

  it('🛑 an award line that could not be read stays in the text, under its heading', () => {
    const edited = RECAP.replace(
      '🔨 Hammer of the week: Waiver Wire Wizards over Gridiron Ghosts by 108.8',
      '🔨 Hammer of the week goes to the Wizards, obviously',
    )
    const out = recapTextWithoutAwards(edited)
    expect(out).toContain('🏆 Weekly awards\n  🔨 Hammer of the week goes to the Wizards, obviously')
    expect(out).not.toContain('Boom of the week')
  })

  it('returns a recap with no awards untouched', () => {
    const plain = '📺 Week 5 recap — Death Squad (2026)\n\nEvery number here comes from your real matchups.'
    expect(recapTextWithoutAwards(plain)).toBe(plain)
  })
})

describe('recapWeekOf / recapSeasonOf', () => {
  it('read the week and season the post recorded, or null', () => {
    expect(recapWeekOf({ weeklyRecap: true, season: '2026', week: 8 })).toBe(8)
    expect(recapSeasonOf({ weeklyRecap: true, season: '2026', week: 8 })).toBe('2026')
    expect(recapSeasonOf({ season: 2026 })).toBe('2026')
    for (const bad of [null, undefined, {}, { week: 0 }, { week: 'x' }, { week: 1.5 }]) expect(recapWeekOf(bad as never)).toBeNull()
    for (const bad of [null, undefined, {}, { season: '' }, { season: {} }]) expect(recapSeasonOf(bad as never)).toBeNull()
  })
})

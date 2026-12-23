// @vitest-environment node
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * On a phone the scoreboard reserved an empty win-chance column beside every score while the team
 * names were cut short ("Gridiron…" at 390px, nothing at all at 280px). A board where no team shows
 * a win chance now gives that column back to the names.
 *
 * Three more changes followed on 2026-12-23, pinned at the bottom of this file: phones drop the
 * empty home/away slot, the lead moves under the two teams, and the narrowest screens (a folded
 * phone's cover) drop the win chance.
 *
 * A stylesheet cannot be laid out here, so this pins the three things the rule's effect depends on:
 * where it sits (phones only), what it is decided on (the whole board), and the class names it reads
 * off the markup. The effect itself was measured in a browser; the numbers are in the pull request.
 */

const read = (file: string) => readFileSync(path.join(process.cwd(), file), 'utf8').replace(/\r\n/g, '\n')
const css = read('components/core-app/af-league-home.css')
const panel = read('components/core-app/screens/LeagueScoreboardPanel.tsx')

type Rule = { media: string; selector: string; body: string }

/**
 * Every style rule with the query it sits in ('' at the top level). Comments go first, so prose that
 * names a selector is never read as a rule.
 */
function rulesOf(sheet: string): Rule[] {
  const text = sheet.replace(/\/\*[\s\S]*?\*\//g, '')
  const out: Rule[] = []
  const queries: string[] = []
  let head = ''
  let i = 0
  while (i < text.length) {
    const ch = text[i]
    if (ch === '{') {
      const opener = head.trim().replace(/\s+/g, ' ')
      head = ''
      if (/^@(media|supports|container|layer)\b/.test(opener)) {
        queries.push(opener)
        i += 1
        continue
      }
      if (opener.startsWith('@')) {
        // @keyframes, @font-face: not style rules. Skip the whole block.
        let depth = 1
        i += 1
        while (i < text.length && depth > 0) {
          if (text[i] === '{') depth += 1
          else if (text[i] === '}') depth -= 1
          i += 1
        }
        continue
      }
      const end = text.indexOf('}', i)
      out.push({ media: queries.join(' '), selector: opener, body: text.slice(i + 1, end).replace(/\s+/g, ' ').trim() })
      i = end + 1
      continue
    }
    if (ch === '}') {
      queries.pop()
      head = ''
      i += 1
      continue
    }
    head += ch
    i += 1
  }
  return out
}

const PHONE = '@media (max-width: 640px)'
const BOARD_WITHOUT_A_WIN_CHANCE = '.af-sb:not(:has(.af-sb-win:not(.af-sb-win--none)))'
const tracksOf = (rule: Rule | undefined) => /grid-template-columns:\s*([^;]+);/.exec(rule?.body ?? '')?.[1]?.trim()

describe('phone scoreboard: an empty win column goes back to the team names', () => {
  const rules = rulesOf(css)
  const mine = rules.filter((r) => r.selector.startsWith(BOARD_WITHOUT_A_WIN_CHANCE))

  it('control: the reader sees each rule and the query it sits in', () => {
    expect(rules.length).toBeGreaterThan(200)
    expect(rules).toContainEqual({ media: '', selector: '.af-sb-win--none', body: 'visibility: hidden;' })
    expect(rules).toContainEqual({ media: PHONE, selector: '.af-sb-cols', body: 'display: none;' })
    expect(rulesOf('/* .a { color: red } */ @media (x) { .b { c: d } } .e { f: g }')).toEqual([
      { media: '@media (x)', selector: '.b', body: 'c: d' },
      { media: '', selector: '.e', body: 'f: g' },
    ])
  })

  it('drops the win column from every team line and hides its empty cell', () => {
    const side = mine.find((r) => r.selector === `${BOARD_WITHOUT_A_WIN_CHANCE} .af-sb-side`)
    const cell = mine.find((r) => r.selector === `${BOARD_WITHOUT_A_WIN_CHANCE} .af-sb-win`)
    expect(mine).toHaveLength(2)
    expect(cell?.body).toBe('display: none;')

    // The same phone grid with its last track taken off: the two cannot drift apart unnoticed.
    const phoneGrid = tracksOf(rules.find((r) => r.media === PHONE && r.selector === '.af-sb-side'))
    expect(phoneGrid).toBe('22px minmax(0, 1fr) 58px 42px')
    expect(tracksOf(side)).toBe(phoneGrid!.replace(/ 42px$/, ''))
  })

  it('applies on phones only, so wider screens keep the column under its WIN heading', () => {
    expect(mine.map((r) => r.media)).toEqual([PHONE, PHONE])
  })

  it('is decided for the whole board, never game by game', () => {
    // Game by game, a week where some games show a chance and others do not would put the points in
    // two different columns.
    const perGame = rules.filter((r) => /\.af-sb-(game|teams|side)[^ ]*:(not\()?:?has\([^)]*af-sb-win/.test(r.selector))
    expect(perGame).toEqual([])
    for (const rule of mine) expect(rule.selector.startsWith('.af-sb:not(')).toBe(true)
  })

  it('reads class names the scoreboard still renders', () => {
    // Rename one of these in the markup and the rule silently stops applying, or applies always.
    expect(panel).toContain('<div className="af-sb">')
    expect(panel).toContain('<div className="af-sb-side"')
    expect(panel).toContain('className="af-sb-win af-sb-win--none"')
    expect(panel).toMatch(/className="af-sb-win af-num"/)
  })
})

/** Track sizes, with the comma inside `minmax(0, 1fr)` kept together. */
const tracks = (list: string | undefined) => (list ?? '').split(/\s+(?![^(]*\))/).filter(Boolean)

describe('phone scoreboard: the empty home/away slot goes back to the team names', () => {
  const rules = rulesOf(css)
  const at = (media: string, selector: string) => rules.filter((r) => r.media === media && r.selector === selector)

  it('control: track lists are counted with minmax() as one track', () => {
    expect(tracks('16px 26px minmax(0, 1fr) 66px 34px 46px')).toHaveLength(6)
    expect(tracks('minmax(0, 1fr)')).toEqual(['minmax(0, 1fr)'])
  })

  it('hides the slot on phones and takes its track out of both phone grids', () => {
    expect(at(PHONE, '.af-sb-ha').map((r) => r.body)).toEqual(['display: none;'])
    expect(at(PHONE, '.af-sb-cov').map((r) => r.body)).toEqual(['display: none;'])
    // Six cells in the markup. A phone hides two (slot, coverage), so four tracks; a board with no
    // win chance hides a third. A hidden cell with its track left in shifts every cell one column.
    expect(tracks(tracksOf(at('', '.af-sb-side')[0]))).toHaveLength(6)
    const phone = tracks(tracksOf(at(PHONE, '.af-sb-side')[0]))
    const phoneNoWin = tracks(tracksOf(at(PHONE, `${BOARD_WITHOUT_A_WIN_CHANCE} .af-sb-side`)[0]))
    expect(phone).toEqual(['22px', 'minmax(0, 1fr)', '58px', '42px'])
    expect(phoneNoWin).toEqual(['22px', 'minmax(0, 1fr)', '58px'])
  })

  it('keeps the slot on wider screens, where it lines up with the column headings', () => {
    const hidden = rules.filter((r) => /(^|[\s,>])\.af-sb-ha$/.test(r.selector) && /display:\s*none/.test(r.body))
    expect(hidden.map((r) => r.media)).toEqual([PHONE])
    // The headings row uses the same six tracks as a team line: the two must not drift apart.
    expect(tracksOf(at('', '.af-sb-cols')[0])).toBe(tracksOf(at('', '.af-sb-side')[0]))
  })

  it('is still an empty, hidden cell in the markup: hiding it loses nothing', () => {
    expect(panel).toContain('<span className="af-sb-ha" aria-hidden />')
  })
})

describe('phone scoreboard: the lead sits under the two teams', () => {
  const rules = rulesOf(css)
  const layouts = rules.filter((r) => /(^|\s)\.af-sb-game$/.test(r.selector) && /grid-template-columns/.test(r.body))

  it('lays a game out as one column on phones, and as teams beside lead on wider screens', () => {
    expect(layouts.map((r) => [r.media, r.selector, tracksOf(r)])).toEqual([
      ['', '.af-sb-game', '1fr 78px'],
      [PHONE, '.af-sb-game', 'minmax(0, 1fr)'],
    ])
    expect(layouts[1]!.body).toContain('gap: 4px;')
  })

  it('needs no per-game exception: every phone game is one column, lead or no lead', () => {
    // The 2026-11-23 rule collapsed the column only for a game without a lead. It is gone, not kept
    // as dead weight that reads like a second layout.
    // A rule that lays a GAME out by what it contains. (The board-level rule that offsets the lead is not one.)
    const perGame = (selector: string) => /\.af-sb-game\S*:has\(/.test(selector)
    expect(perGame('.af-sb-game:not(:has(> .af-sb-margin))')).toBe(true)
    expect(perGame('.af-sb:has(.af-sb-win:not(.af-sb-win--none)) .af-sb-margin')).toBe(false)
    expect(rules.filter((r) => perGame(r.selector))).toEqual([])
  })

  it('lines the lead up under the points when the board shows win chances', () => {
    const WITH_WIN = '@media (min-width: 320px) and (max-width: 640px)'
    const BOARD_WITH_A_WIN_CHANCE = '.af-sb:has(.af-sb-win:not(.af-sb-win--none))'
    expect(rules.filter((r) => r.media === WITH_WIN)).toEqual([
      { media: WITH_WIN, selector: `${BOARD_WITH_A_WIN_CHANCE} .af-sb-margin`, body: 'padding-right: 52px;' },
    ])
    // 52px is the phone grid's last track plus the gap between cells. If either changes, so must this.
    const side = rules.find((r) => r.media === '' && r.selector === '.af-sb-side')
    const phone = rules.find((r) => r.media === PHONE && r.selector === '.af-sb-side')
    const gap = Number(/gap:\s*(\d+)px/.exec(side?.body ?? '')?.[1])
    const winTrack = Number(/(\d+)px$/.exec(tracksOf(phone) ?? '')?.[1])
    expect([winTrack, gap]).toEqual([42, 10])
    expect(winTrack + gap).toBe(52)
    // It starts exactly where the narrowest rule (which hides the win chance) stops.
    expect(rules.some((r) => r.media === '@media (max-width: 319px)' && r.selector === '.af-sb .af-sb-win')).toBe(true)
  })

  it('reads class names the scoreboard still renders', () => {
    expect(panel).toContain('className="af-sb-game"')
    expect(panel).toContain('<span className="af-sb-margin af-num">')
    expect(panel).toContain('<div className="af-sb-teams">')
  })
})

describe('narrowest screens: the win chance goes too', () => {
  const rules = rulesOf(css)
  const NARROWEST = '@media (max-width: 319px)'
  const mine = rules.filter((r) => r.media === NARROWEST)

  it('is two rules in their own query: three tracks, and the cell hidden', () => {
    expect(mine).toEqual([
      { media: NARROWEST, selector: '.af-sb .af-sb-side', body: 'grid-template-columns: 22px minmax(0, 1fr) 58px;' },
      { media: NARROWEST, selector: '.af-sb .af-sb-win', body: 'display: none;' },
    ])
  })

  it('uses the same three tracks as a phone board with no win chance', () => {
    const noWin = rules.find((r) => r.media === PHONE && r.selector === `${BOARD_WITHOUT_A_WIN_CHANCE} .af-sb-side`)
    expect(tracksOf(mine[0])).toBe(tracksOf(noWin))
  })

  it('outranks the plain phone grid by naming the board, whatever the order in the file', () => {
    const phone = rules.find((r) => r.media === PHONE && r.selector === '.af-sb-side')
    expect(phone).toBeTruthy()
    expect(mine[0]!.selector.split(/\s+/).length).toBeGreaterThan(phone!.selector.split(/\s+/).length)
  })

  it('is the only scoreboard rule keyed to a screen narrower than a phone', () => {
    const widthOf = (media: string) => Number(/max-width:\s*(\d+)px/.exec(media)?.[1] ?? Infinity)
    expect(rules.filter((r) => widthOf(r.media) < 640 && /\.af-sb(-|\b)/.test(r.selector) && !/af-sb-proj-flag/.test(r.selector))).toEqual(mine)
  })
})

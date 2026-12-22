// @vitest-environment node
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * On a phone the scoreboard reserved an empty win-chance column beside every score while the team
 * names were cut short ("Gridiron…" at 390px, nothing at all at 280px). A board where no team shows
 * a win chance now gives that column back to the names.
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
    expect(phoneGrid).toBe('14px 22px minmax(0, 1fr) 58px 42px')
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

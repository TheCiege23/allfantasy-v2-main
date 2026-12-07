import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Native Player search (2026-11-24, the simplify pass). Read from source, comments stripped, so a check
 * cannot match the comment that explains a removal.
 */
const src = readFileSync(join(process.cwd(), 'app/league/[leagueId]/tabs/PlayersTab.tsx'), 'utf8')
  .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
  .replace(/\/\*[\s\S]*?\*\//g, '')

describe('native Player search tab', () => {
  it('leaves Start A vs B to the Team tab (Players screen, approved 2026-12-05)', () => {
    expect(src).not.toContain('data-testid="players-tab-compare"')
    expect(src).not.toContain('StartVsComparisonLauncher')
    const team = readFileSync(join(process.cwd(), 'app/league/[leagueId]/tabs/TeamTab.tsx'), 'utf8')
    expect(team).toContain('<StartVsComparisonLauncher')
  })

  it('says what the list is once, without naming the data pipeline', () => {
    expect(src).not.toContain('normalized redraft player foundation')
    expect(src).not.toContain('league player feed when available')
  })

  it('has no button without a handler (the old Advanced filters icon)', () => {
    expect(src).not.toContain('players-tab-advanced-filters')
  })

  it('keeps the filter bar out of the way on a phone: sticky from md up, chips in one sideways row', () => {
    expect(src).toMatch(/className="rdp-bar z-10 space-y-3 md:sticky md:top-0/)
    expect(src).toMatch(/flex flex-nowrap gap-1\.5 overflow-x-auto sm:flex-wrap[^"]*" data-testid="players-tab-waiver-subnav"/)
    expect(src).toMatch(/flex flex-nowrap gap-1\.5 overflow-x-auto sm:flex-wrap[^"]*" data-testid="players-tab-positions"/)
  })

  // Polish pass, 2026-12-02 (phone review).
  it('opens on the league\'s current week, not Week 1', () => {
    expect(src).toMatch(/const currentWeek = Number\(league\.currentWeek\) > 0 \? Number\(league\.currentWeek\) : 1/)
    expect(src).toMatch(/\?\? currentWeek$/m)
    expect(src).not.toMatch(/activeCampusBoard\?\.week \?\? league\.currentWeek : null\) \?\? 1/)
  })

  it('on a phone: name + points (the 960px stat table from sm up) and the secondary filters behind "Filters"', () => {
    expect(src).toContain("footballStats ? 'min-w-0 sm:min-w-[960px]' : 'min-w-0'")
    expect(src).toMatch(/<div className="hidden sm:contents">\s*<RushStatRow/)
    expect(src).toContain('data-testid="players-tab-filters-toggle"')
    expect(src).toContain("const phoneFold = filtersOpen ? '' : 'max-sm:hidden'")
    expect(src).toMatch(/\$\{phoneFold\}`\} data-testid="players-tab-more-filters"/)
  })

  it('draws no crest initials beside the abbreviation', () => {
    expect(src).toMatch(/size=\{16\}\s*hideWhenMissing/)
  })
})

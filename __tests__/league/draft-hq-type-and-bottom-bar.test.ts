import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { draftTypeToShow } from '@/app/league/[leagueId]/components/league-settings-modal-utils'

describe('draft type shown on Draft HQ', () => {
  it('names the draft that will run when the creation setting disagrees with it', () => {
    expect(draftTypeToShow('devy_snake', 'linear')).toBe('linear')
    expect(draftTypeToShow('linear', 'snake')).toBe('snake')
    expect(draftTypeToShow('3rd_reversal', 'linear')).toBe('linear')
    expect(draftTypeToShow('snake', 'auction')).toBe('auction')
  })

  it('keeps the more specific setting when it agrees with the draft', () => {
    expect(draftTypeToShow('devy_snake', 'snake')).toBe('devy_snake')
    expect(draftTypeToShow('3rd_reversal', 'snake')).toBe('3rd_reversal')
    expect(draftTypeToShow('devy_auction', 'auction')).toBe('devy_auction')
  })

  it('uses whichever value exists, and leaves an unrecognised setting alone', () => {
    expect(draftTypeToShow('devy_snake', null)).toBe('devy_snake')
    expect(draftTypeToShow(null, 'linear')).toBe('linear')
    expect(draftTypeToShow('offline', 'snake')).toBe('offline')
    expect(draftTypeToShow(null, null)).toBeNull()
  })

  it('reads the draft type from the league\'s current draft session', () => {
    const page = readFileSync('app/league/[leagueId]/page.tsx', 'utf8')
    expect(page).toMatch(/select: \{ rounds: true, timerSeconds: true, draftType: true \}/)
    const shell = readFileSync('app/league/[leagueId]/LeagueShell.tsx', 'utf8')
    expect(shell).toContain('), draftSetupSession?.draftType) ?? \'snake\'')
  })
})

it('fills the phone screen so a short league tab keeps the bottom bar at the bottom', () => {
  const css = readFileSync('components/league/native/native-league.css', 'utf8')
  const start = css.indexOf('.af-core.nl-workspace{display:flex;flex-direction:column;height:100dvh')
  const phoneBlock = css.slice(start, css.indexOf('.nl-bottom-nav{display:flex', start))
  expect(start).toBeGreaterThan(0)
  expect(phoneBlock).toMatch(/^ {2}\.nl-main\{flex:1 1 auto\}/m)
})

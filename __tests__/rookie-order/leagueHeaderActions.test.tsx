import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { LeagueHomeActions } from '@/components/league-home/LeagueHomeActions'
import { isDynastyLeague } from '@/lib/league/isDynastyLeague'

function header(leagueVariant: string, commissioner = true) {
  return renderToStaticMarkup(
    <LeagueHomeActions leagueId="league" name="Test" commissioner={commissioner}
      dynasty={isDynastyLeague({ leagueVariant })} home={false} sleeperBoard={false} />,
  )
}

describe('league actions outside Home', () => {
  it.each(['dynasty', 'c2c', 'devy', 'merged_devy_c2c', 'devy_dynasty'])('keeps both buttons for %s commissioners', variant => {
    expect(header(variant)).toContain('Commissioner Hub')
    expect(header(variant)).toContain('Rookie Draft Order')
  })

  it('keeps the member board without management controls', () => {
    expect(header('devy', false)).toContain('Rookie Draft Order')
    expect(header('devy', false)).not.toContain('Commissioner Hub')
  })

  it('keeps existing redraft navigation', () => {
    expect(header('redraft')).not.toContain('Rookie Draft Order')
    expect(header('redraft', false)).toBe('')
  })
})

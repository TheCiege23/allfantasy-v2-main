import React from 'react'
import { expect, it, vi } from 'vitest'
import { fireEvent, render } from '@testing-library/react'
import { MatchupInsightsPanel } from '@/components/matchup-center/MatchupInsightsPanel'
import { GOOGLE_FONTS_STYLESHEET_HREF } from '@/lib/fonts/googleFontsStylesheet'

it('routes a lineup review to the selected league without comparing players on opposing teams', () => {
  const compare = vi.fn()
  const insights = {
    swingPlayers: ['A', 'B'], matchupEdge: 'Even', startSit: 'Start the opposing player',
    riskLevel: 'low', injuryNews: 'Unavailable', weather: 'Unavailable', floorVsCeiling: 'Even',
  } as React.ComponentProps<typeof MatchupInsightsPanel>['insights']
  const r = render(<MatchupInsightsPanel leagueId="a&b" insights={insights} partialData={false} onStartSit={compare} />)
  expect(r.getByRole('link', { name: 'Review my starting lineup' }).getAttribute('href')).toBe('/core/my-team?league=a%26b')
  expect(r.queryByText(/Start the opposing player/)).toBeNull()
  expect(compare).not.toHaveBeenCalled()
  fireEvent.click(r.getByRole('button', { name: 'Compare opposing starters' }))
  expect(compare).toHaveBeenCalledOnce()
})

it('loads the homepage and handwritten faces from the shared font loader', () => {
  const faces = new URL(GOOGLE_FONTS_STYLESHEET_HREF).searchParams.getAll('family').map(family => family.split(':')[0])
  expect(faces).toEqual(expect.arrayContaining(['Archivo', 'Anton', 'Sedgwick Ave Display', 'Permanent Marker']))
})

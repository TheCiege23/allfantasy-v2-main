/**
 * Best ball audit item F: both draft help layouts show the best ball notes under the room's one pick, and the room
 * carries them from `/api/draft/recommend` (with the draft's round count, which the urgent line counts picks from).
 */
import React from 'react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'

vi.mock('@/components/i18n/LanguageProviderClient', () => ({
  useLanguage: () => ({ language: 'en', t: (k: string) => k, setLanguage: () => {} }),
  useOptionalLanguage: () => ({ language: 'en', t: (k: string) => k }),
}))
vi.mock('@/hooks/useAIAssistantAvailability', () => ({ useAIAssistantAvailability: () => ({ enabled: false, loading: false }) }))
vi.mock('@/components/subscription/FeatureGate', () => ({ FeatureGate: ({ children }: { children: React.ReactNode }) => <>{children}</> }))
vi.mock('@/components/monetization/InContextMonetizationCard', () => ({ InContextMonetizationCard: () => null }))
vi.mock('@/components/war-room/WarRoomPanel', () => ({ WarRoomPanel: () => null }))
vi.mock('@/components/chimmy/ChimmyChatPanel', () => ({ default: () => null }))
vi.mock('@/components/chimmy/ChimmyActionCardTray', () => ({ default: () => null }))
vi.mock('@/components/draft/ai/DraftWarRoom', () => ({ DraftWarRoom: () => null }))
vi.mock('@/components/app/draft-room/DraftLiveBrainPremiumBlock', () => ({ DraftLiveBrainPremiumBlock: () => null }))

import { DraftHelperPanel, type DraftHelperPanelProps } from '@/components/app/draft-room/DraftHelperPanel'

afterEach(cleanup)

const props = (over: Partial<DraftHelperPanelProps> = {}): DraftHelperPanelProps => ({
  loading: false,
  error: null,
  recommendation: { player: { name: 'Runner One', position: 'RB', team: 'KC' }, reason: 'Best value left.', confidence: 80 },
  alternatives: [],
  reachWarning: null,
  valueWarning: null,
  scarcityInsight: null,
  stackInsight: null,
  correlationInsight: null,
  formatInsight: null,
  byeNote: null,
  explanation: '',
  evidence: [],
  caveats: [],
  uncertainty: null,
  sport: 'NFL',
  round: 3,
  pick: 4,
  onRefresh: () => {},
  ...over,
})

const NOTES = { short: 'RB 1 of 4, TE 0 of 2', urgent: 'Only 1 pick left and no TE yet. Take a TE now: Tight End One is the top one left (ADP 90).' }

describe.each([
  ['the redraft snake layout', 'redraft_snake' as const],
  ['the default layout', 'default' as const],
])('%s', (_name, presentationVariant) => {
  it('shows the depth line and the urgent line under the pick', () => {
    const r = render(<DraftHelperPanel {...props({ presentationVariant, bestBallNotes: NOTES })} />)
    expect(r.getByTestId('best-ball-draft-depth').textContent).toBe('Still short: RB 1 of 4, TE 0 of 2.')
    const urgent = r.getByTestId('best-ball-draft-urgent')
    expect(urgent.getAttribute('role')).toBe('alert')
    expect(urgent.textContent).toBe(NOTES.urgent)
    // One pick, not two: the notes never add a player card.
    expect(r.getAllByText('Runner One').length).toBe(1)
  })

  it('says every target is met when nothing is short', () => {
    const r = render(<DraftHelperPanel {...props({ presentationVariant, bestBallNotes: { short: null, urgent: null } })} />)
    expect(r.queryByTestId('best-ball-draft-notes')).toBeNull()
    cleanup()
    const r2 = render(<DraftHelperPanel {...props({ presentationVariant, bestBallNotes: { short: null, urgent: 'Only 1 pick left and no K yet. None are left on the board.' } })} />)
    expect(r2.getByTestId('best-ball-draft-depth').textContent).toBe('Every position has the depth a best ball lineup needs.')
  })

  it('shows nothing outside a best ball league', () => {
    const r = render(<DraftHelperPanel {...props({ presentationVariant, byeNote: 'Bye week 7; plan coverage if needed.' })} />)
    expect(r.queryByTestId('best-ball-draft-notes')).toBeNull()
    expect(r.getByText('Bye week 7; plan coverage if needed.')).toBeTruthy()
  })
})

describe('the room carries the notes', () => {
  const src = readFileSync(join(process.cwd(), 'components/app/draft-room/DraftRoomPageClient.tsx'), 'utf8')
  it('sends the round count, keeps the notes, and hands them to the panel', () => {
    expect(src).toMatch(/totalTeams: session\.teamCount,\s*totalRounds: session\.rounds,/)
    expect(src).toMatch(/bestBallNotes: data\.bestBallNotes \?\? null,/)
    expect(src).toMatch(/bestBallNotes=\{recommendationResult\?\.bestBallNotes \?\? null\}/)
  })
})

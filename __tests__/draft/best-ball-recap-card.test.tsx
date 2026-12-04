/**
 * Best ball audit item H, on screen: the post-draft Recap tab and the draft recap page show the best ball card. It
 * has the league line, then each team with your own first, and it never shows up as a raw object.
 */
import React from 'react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BestBallRecapCard } from '@/components/app/draft-room/BestBallRecapCard'
import { DraftRecap } from '@/components/draft/DraftRecap'
import type { BestBallDraftRecap } from '@/lib/post-draft/bestBallRecap'

const RECAP: BestBallDraftRecap = {
  headline: 'Best ball: 1 of 2 teams finished short of a depth target, most often QB. 1 of 2 drafted a QB stack.',
  teams: [
    {
      rosterId: 'r1', displayName: 'Gridiron Gang', counts: [{ position: 'QB', count: 2 }, { position: 'RB', count: 4 }],
      short: null, stacks: [{ team: 'KC', players: ['P. Arrow', 'R. Rice'] }], byeClusters: [], line: 'l1',
    },
    {
      rosterId: 'r2', displayName: 'Bench Mob', counts: [{ position: 'QB', count: 1 }, { position: 'RB', count: 6 }],
      short: 'QB 1 of 2', stacks: [], byeClusters: [{ week: 7, count: 5 }], line: 'l2',
    },
  ],
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('BestBallRecapCard', () => {
  it('shows the league line, then every team, yours first and marked', () => {
    render(<BestBallRecapCard recap={RECAP} currentUserRosterId="r2" />)
    expect(screen.getByTestId('best-ball-recap-headline').textContent).toBe(RECAP.headline)
    const rows = screen.getAllByTestId(/^best-ball-recap-team-/)
    expect(rows.map((r) => r.getAttribute('data-testid'))).toEqual(['best-ball-recap-team-r2', 'best-ball-recap-team-r1'])
    expect(within(rows[0]!).getByText('You')).toBeTruthy()
    expect(within(rows[1]!).queryByText('You')).toBeNull()
  })

  it('a team’s counts, depth, stacks and bye pile-ups', () => {
    render(<BestBallRecapCard recap={RECAP} currentUserRosterId={null} />)
    const mine = screen.getByTestId('best-ball-recap-team-r1')
    expect(within(mine).getByTestId('best-ball-recap-counts').textContent).toBe('QB 2 · RB 4')
    expect(within(mine).getByTestId('best-ball-recap-depth').textContent).toBe('Every best ball depth target met')
    expect(within(mine).getByTestId('best-ball-recap-stacks').textContent).toBe('QB stack: KC (P. Arrow, R. Rice)')
    expect(within(mine).queryByTestId('best-ball-recap-bye')).toBeNull()
    const theirs = screen.getByTestId('best-ball-recap-team-r2')
    expect(within(theirs).getByTestId('best-ball-recap-depth').textContent).toBe('Short of best ball depth: QB 1 of 2')
    expect(within(theirs).getByTestId('best-ball-recap-bye').textContent).toBe('5 players share the week 7 bye')
    expect(within(theirs).queryByTestId('best-ball-recap-stacks')).toBeNull()
  })

  it('renders nothing outside a best ball league', () => {
    const { container } = render(<BestBallRecapCard recap={null} />)
    expect(container.innerHTML).toBe('')
  })
})

describe('the recap surfaces', () => {
  it('the draft room’s Recap tab shows the card, above the team grades', () => {
    const src = readFileSync(resolve(__dirname, '../../components/app/draft-room/PostDraftView.tsx'), 'utf8')
    const card = src.indexOf('<BestBallRecapCard recap={activeRecapSections.bestBallRecap} currentUserRosterId={currentUserRosterId} />')
    expect(card).toBeGreaterThan(0)
    expect(card).toBeLessThan(src.indexOf('data-testid="post-draft-recap-card-team-grades"'))
  })

  it('🛑 the recap page shows the card and never prints the object raw', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      recap: 'Chimmy debrief.',
      sections: { leagueNarrativeRecap: 'Ballers completed a draft.', bestBallRecap: RECAP },
    }), { status: 200 })))
    render(<DraftRecap draftId="d1" />)
    expect((await screen.findByTestId('best-ball-recap-headline')).textContent).toBe(RECAP.headline)
    expect(document.body.textContent).not.toContain('"headline"')
    expect(screen.queryByText('bestBallRecap')).toBeNull()
  })
})

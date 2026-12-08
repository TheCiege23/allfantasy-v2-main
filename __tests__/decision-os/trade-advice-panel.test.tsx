import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { TradeAdvicePanel } from '@/components/trades/TradeAdvicePanel'
import type { TradeAdvice } from '@/lib/decision-os/trade/tradeAdvice'

describe('trade advice panel', () => {
  it('shows which required starting slot changes after the offer', () => {
    const advice: TradeAdvice = {
      action: 'accept', headline: 'Accept', reasons: [], leagueValuePct: 0, partner: null,
      valuationBasis: 'Uses estimated replacements for the league’s starting slots.',
      you: { name: 'My team', season: null, rosterGap: null, futureAssets: 0,
        lineup: {
          before: 20, after: 34, delta: 14, unit: 'fantasy points', period: 'League scoring', starts: ['Incoming QB'], leaves: [],
          slotChanges: [{ slot: 'QB', before: ['Starting QB'], after: ['Starting QB', 'Incoming QB'], vacanciesBefore: 1, vacanciesAfter: 0 }],
        },
      },
    }
    render(<TradeAdvicePanel advice={advice} />)
    expect(screen.getByText('Starting slot changes')).toBeVisible()
    expect(screen.getByText('QB')).toBeVisible()
    expect(screen.getByText('How the offer was valued')).toBeVisible()
    expect(screen.getByText(advice.valuationBasis!)).toBeInTheDocument()
    expect(screen.getByText('Starting QB, 1 open → Starting QB, Incoming QB')).toBeVisible()
  })
})

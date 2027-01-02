// @vitest-environment jsdom
/**
 * FantasyCalc is named, and linked, wherever its values are shown (their Terms of Use, "Use of Data" c and d),
 * and never beside a sport it does not price.
 */
import React from 'react'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { FantasyCalcCredit, LinkedFantasyCalc } from '@/components/attribution/FantasyCalcCredit'
import { LanguageProviderClient } from '@/components/i18n/LanguageProviderClient'
import { WarRoomTradeGradeLine } from '@/app/league/[leagueId]/tabs/WarRoomTradeGradeLine'
import { DraftPickTradeGradeLine } from '@/components/app/draft-room/DraftPickTradeGradeLine'
import { TradeCardView, type TradeCard } from '@/components/core-app/comms/TradeCardView'
import { buildPendingTradeOfferEmail } from '@/lib/trade-intel/tradeGradeEmail'
import { FANTASYCALC_CREDIT_TEXT, fantasyCalcCreditMessages, mayShowFantasyCalc, tradeUsesFantasyCalc } from '@/lib/fantasycalc-credit'

afterEach(cleanup)

const credits = (el: Element) => Array.from(el.querySelectorAll<HTMLAnchorElement>('a[href="https://fantasycalc.com"]'))
const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')

describe('the credit itself', () => {
  it('names FantasyCalc and links to it, in the HTML the server sends', () => {
    const html = renderToStaticMarkup(<FantasyCalcCredit />)
    expect(html).toContain('NFL trade values:')
    expect(html).toMatch(/<a href="https:\/\/fantasycalc\.com"[^>]*>FantasyCalc<\/a>/)
  })

  it('says it in Spanish to a Spanish reader', () => {
    const html = renderToStaticMarkup(<LanguageProviderClient initialLanguage="es"><FantasyCalcCredit /></LanguageProviderClient>)
    expect(html).toContain('Valores de intercambio de la NFL:')
    expect(html).not.toContain('NFL trade values:')
    expect(fantasyCalcCreditMessages.es.source).not.toBe(fantasyCalcCreditMessages.en.source)
  })

  it('claims a source and nothing more: no partnership, no endorsement', () => {
    for (const text of [FANTASYCALC_CREDIT_TEXT, fantasyCalcCreditMessages.en.source, fantasyCalcCreditMessages.es.source]) {
      expect(text).not.toMatch(/partner|official|powered|endors|oficial|socio/i)
    }
  })

  it('links the name inside a sentence that already has it, and leaves other sentences alone', () => {
    const { container, rerender } = render(<p><LinkedFantasyCalc text="Prices from FantasyCalc, daily." /></p>)
    expect(container.textContent).toBe('Prices from FantasyCalc, daily.')
    expect(credits(container)).toHaveLength(1)
    rerender(<p><LinkedFantasyCalc text="League value, on this league's chart." /></p>)
    expect(container.textContent).toBe("League value, on this league's chart.")
    expect(credits(container)).toHaveLength(0)
  })
})

describe('only NFL values are credited', () => {
  it('knows the sport, or reads it from the players', () => {
    expect(mayShowFantasyCalc('NFL')).toBe(true)
    expect(mayShowFantasyCalc('nfl')).toBe(true)
    expect(mayShowFantasyCalc(null)).toBe(true)
    for (const sport of ['NBA', 'NHL', 'MLB', 'NCAAF', 'NCAAB', 'SOCCER']) expect(mayShowFantasyCalc(sport), sport).toBe(false)
    expect(tradeUsesFantasyCalc(['PG', 'C'])).toBe(false)
    expect(tradeUsesFantasyCalc(['LB', 'WR'])).toBe(true)
    // Picks alone are priced from its pick prices.
    expect(tradeUsesFantasyCalc([null, undefined])).toBe(true)
  })

  const graded = { graded: true as const, letter: 'A' as const, partnerLetter: 'C' as const, label: 'Good for you', giveValue: 1000, getValue: 1400 }

  it.each([['NFL', 1], ['NBA', 0], ['NHL', 0]])('War Room grade in %s', (sport, n) => {
    const { container } = render(<WarRoomTradeGradeLine grade={graded} testId="g" sport={sport} />)
    expect(credits(container)).toHaveLength(n)
  })

  it.each([['NFL', 1], ['NBA', 0]])('draft room pick grade in %s', (sport, n) => {
    const { container } = render(<DraftPickTradeGradeLine grade={{ ...graded, recommendation: '' }} sport={sport} />)
    expect(credits(container)).toHaveLength(n)
  })

  it('a grade that was not made credits nobody', () => {
    const { container } = render(<WarRoomTradeGradeLine grade={{ graded: false, reason: 'No price for one player.' }} testId="g" sport="NFL" />)
    expect(credits(container)).toHaveLength(0)
  })

  const card = (position: string, valueBasis: TradeCard['valueBasis'] = 'league'): TradeCard => ({
    manager: 'Ann', partner: 'Bo', gave: [{ id: '1', name: 'One Player', position }], got: [{ id: '2', name: 'Two Player', position }],
    picksGave: 0, picksGot: 0, season: 2026, week: 3, valueGave: 1000, valueGot: 1200, valueBasis,
  })

  it('a chat trade card: once for football, once when the line already names it, never for basketball', () => {
    expect(credits(render(<TradeCardView card={card('WR')} />).container)).toHaveLength(1)
    cleanup()
    expect(credits(render(<TradeCardView card={card('WR', 'market')} />).container)).toHaveLength(1)
    cleanup()
    expect(credits(render(<TradeCardView card={card('PG')} />).container)).toHaveLength(0)
  })
})

describe('trade emails', () => {
  const grade = { graded: true, letter: 'B', partnerLetter: 'C', percentDiff: 9, sideAdvantage: 'you', label: 'Slightly favors you', recommendation: 'You come out a little ahead.', giveValue: 4980, getValue: 5420, giveMarket: 4980, getMarket: 5420, basis: "This league's values", lines: [] }
  const email = (position: string, withGrade = true) => buildPendingTradeOfferEmail({
    leagueName: 'L', proposerName: 'Bo', reviewUrl: 'https://af.test/x', baseUrl: 'https://af.test', grade: withGrade ? grade : null,
    youGet: [{ playerId: null, playerName: 'One Player', position, team: 'AAA' }], youGive: [{ playerId: null, playerName: 'Two Player', position, team: 'BBB' }],
  } as unknown as Parameters<typeof buildPendingTradeOfferEmail>[0]).html

  it('credits a graded football offer, and no other', () => {
    expect(email('WR')).toMatch(/NFL trade values: <a href="https:\/\/fantasycalc\.com"[^>]*>FantasyCalc<\/a>/)
    expect(email('PG')).not.toContain('FantasyCalc')
    expect(email('WR', false)).not.toContain('FantasyCalc')
  })
})

/*
 * Every screen, email and share picture that shows these values. The list is the check: a file here that stops
 * naming FantasyCalc is showing its values without the credit its terms ask for. A NEW screen that shows trade
 * values belongs here too.
 */
const SCREENS = [
  'components/core-app/player-card/PlayerCardSheet.tsx',
  'components/core-app/screens/TradeCenter.tsx',
  'components/core-app/screens/Trades.tsx',
  'components/core-app/screens/GenericTradeAnalyzer.tsx',
  'components/core-app/screens/ProposeTradeFlow.tsx',
  'components/core-app/screens/TradeComparisonSnapshots.tsx',
  'components/core-app/screens/Dash3ATriageView.tsx',
  'components/core-app/screens/DashTradeBandView.tsx',
  'components/core-app/screens/ReceiptsCard.tsx',
  'components/core-app/screens/DecisionLogScreen.tsx',
  'components/core-app/screens/PlayerFinder.tsx',
  'components/core-app/screens/MyTeam.tsx',
  'components/core-app/screens/LeagueHome.tsx',
  'components/core-app/screens/DevyLeagueTab.tsx',
  'components/core-app/screens/DraftSpecialtyValues.tsx',
  'components/core-app/player-finder/ValueTrend.tsx',
  'components/core-app/player-finder/TradeVisual.tsx',
  'components/core-app/player-finder/FreeAgentBids.tsx',
  'components/core-app/boards/TradesBoard.tsx',
  'components/core-app/portfolio/PortfolioBoard.tsx',
  'components/core-app/rankings/power/PowerRankingsPanel.tsx',
  'components/core-app/WaiverLineupBoard.tsx',
  'components/core-app/commissioner/CommissionerSnapshot.tsx',
  'components/core-app/comms/TradeCardView.tsx',
  'components/core-app/comms/ChimmyTrades.tsx',
  'components/core-app/comms/ChimmyScenario.tsx',
  'components/core-app/comms/LeagueActivityFeed.tsx',
  'components/feed/LeagueFeed.tsx',
  'components/app/commissioner/AICommissionerPanel.tsx',
  'components/trade-market/TradeMarketMovers.tsx',
  'components/trade-review/TradeReviewPanel.tsx',
  'components/trades/TradeSettlementReview.tsx',
  'components/decide/WaiverIntel.tsx',
  'components/decide/ThisWeekStrip.tsx',
  'components/waivers/AIWaiverRecommendationsPanel.tsx',
  'components/decide/DraftIntelHome.tsx',
  'components/decide/TradeFinder.tsx',
  'components/decide/TradeLedgerGraded.tsx',
  'components/league/native/screens/NativeTradesScreen.tsx',
  'app/league/[leagueId]/tabs/TrendTab.tsx',
  'app/league/[leagueId]/tabs/TradesTab.tsx',
  'app/league/[leagueId]/tabs/ProposeTradeModal.tsx',
  'app/league/[leagueId]/tabs/redraft/TradeCenter.tsx',
  'app/league/[leagueId]/tabs/redraft/TradeCenterModal.tsx',
  'app/league/[leagueId]/tabs/redraft/MarketValuePanel.tsx',
  'app/draft/components/DraftPlayerModal.tsx',
  'app/player/[playerId]/components/PlayerHeaderCard.tsx',
  'app/player-values/page.tsx',
  'app/trade-evaluator/page.tsx',
  'app/trade/[id]/page.tsx',
  'components/player-comparison-lab/PlayerComparisonPage.tsx',
  'components/LeagueRankingsV2Panel.tsx',
  'components/AdaptiveRankings.tsx',
  'components/EnhancedRankingsPanel.tsx',
  'components/core-app/screens/CareerShare.tsx',
  'app/af-legacy/page.tsx',
  'components/TradeFinderV2.tsx',
  'components/MarketTimingAlerts.tsx',
  'components/legacy/LegacyOneGrade.tsx',
  'lib/trade-intel/tradeGradeEmail.ts',
  'app/api/cron/morning-briefing/route.ts',
  'app/api/push-card/trade/route.tsx',
  'app/api/share/proposal-card/route.tsx',
]

describe('every place that shows the values names the source', () => {
  it.each(SCREENS)('%s', (file) => {
    expect(existsSync(join(process.cwd(), file))).toBe(true)
    // An import alone credits nobody.
    const used = read(file).replace(/^import .*$/gm, '')
    expect(used).toMatch(/<(?:FantasyCalcCredit|LinkedFantasyCalc)\b|\bFANTASYCALC_(?:CREDIT_TEXT|SITE)\b/)
  })

  it('takes the league deck’s own light ink: the deck stays navy in light mode, where the page’s ink is dark', () => {
    expect(read('components/decide/broadcast-deck.css')).toMatch(/^\.bdx \[data-fantasycalc-credit\] \{ --text2: var\(--bdx-ink-mid\); \}/m)
  })

  it('every War Room tells its grade line the sport, so an NFL grade is credited', () => {
    for (const room of ['best-ball/BestBall', 'dynasty/Dynasty', 'guillotine/Guillotine', 'keeper/Keeper', 'redraft/Redraft']) {
      expect(read(`app/league/[leagueId]/tabs/${room}WarRoomPanel.tsx`), room).toMatch(/<WarRoomTradeGradeLine [^>]*sport=\{context\.sport\}/)
    }
  })
})

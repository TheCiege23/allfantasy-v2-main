import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { TradeLeagueStrip, stateOf } from '@/components/core-app/screens/TradeLeagueStrip'
import { __resetTradesPanelShare } from '@/components/core-app/screens/tradesPanelFetch'
import React from 'react'

import { TradeCenter } from '@/components/core-app/screens/TradeCenter'
import { StockMark } from '@/components/core-app/screens/TradeAssetPicker'
import { tradeDeviceDraftKey } from '@/components/core-app/screens/tradeDeviceDraft'

const SRC = readFileSync(
  resolve(process.cwd(), 'components/core-app/screens/TradeCenter.tsx'),
  'utf8',
)
const PAGE = readFileSync(resolve(process.cwd(), 'app/core/(shell)/[[...screen]]/page.tsx'), 'utf8')
const HISTORY_SECTION = readFileSync(resolve(process.cwd(), 'components/core-app/screens/TradesHistorySection.tsx'), 'utf8')

const LEAGUE = { id: 'l1', name: 'Last League Left', format: 'Dynasty · PPR', teamCount: 12 }

function text(ui: React.ReactElement): string {
  return (render(ui).container.textContent ?? '').replace(/\s+/g, ' ')
}

describe('Trade Center renders and is reachable', () => {
  it('shows the league context and only asset kinds the builder can add', () => {
    const t = text(<TradeCenter league={LEAGUE} />)
    expect(t).toContain('Trades · Last League Left')
    expect(t).toContain('Build a trade and get it graded')
    expect(t).toContain('Player · any position, incl. IDP')
    expect(t).toContain('Pick')
    expect(t).toContain('FAAB')
    expect(t).not.toContain('Idol · Survivor')
    expect(t).not.toContain('Weapon · Zombie')
    expect(t).not.toContain('Serum · Zombie')
  })

  it('⚠ is wired into /core/trades and does not replace the history', () => {
    /*
     * Additive rather than a swap — nothing that already works is lost while the
     * new surface settles.
     */
    expect(PAGE).toContain('<TradeCenter')
    // The history streams into the Trade Center's slot (TradesHistorySection), still the same screen.
    expect(PAGE).toContain('<TradesHistorySlot')
    expect(HISTORY_SECTION).toContain('<Trades data={resolved} hidePending />')
  })

  it('⚠ posts to the EXISTING analyze route, not a new one', () => {
    // The repo sits at the platform's route ceiling and a page is not worth one.
    expect(SRC).toContain("'/api/trade-value/analyze'")
    expect(SRC).toContain('NO NEW API ROUTE')
  })

  it('says the deadline when the league has one — as the headline, once (2026-11-13)', () => {
    const t = text(<TradeCenter league={LEAGUE} deadlineLabel="Deadline · week 11" />)
    expect(t).toContain('Trade deadline: week 11')
    expect(t).not.toContain('Deadline · week 11')
  })
})

describe('⚠ the honesty rules the design called load-bearing', () => {
  it('renders an unpriced asset as an em dash, never a zero', () => {
    /*
     * A defender the market feed cannot price is not worthless. money() returns
     * an em dash for null and totalOf skips unpriced lines rather than counting
     * them as zero.
     */
    expect(SRC).toContain('AN UNPRICED ASSET IS AN EM DASH, NEVER A ZERO')
    expect(SRC).toContain('Sum that ignores unpriced lines')
  })

  it('⚠ suppresses the verdict when the format blocks the deal', () => {
    /*
     * A score beneath a "this cannot happen" banner still gets read as a score.
     * The blocked banner leads and the verdict does not render at all.
     */
    expect(SRC).toContain('THE VERDICT IS SUPPRESSED WHEN THE FORMAT BLOCKS')
    expect(SRC).toContain('result && !blocked')
  })

  // Withheld-grade behavior is covered by the rendered analysis regression in
  // trades/trade-center-league-value.test.tsx, including legacy numeric payloads.

  it('⚠ keeps the note groups visually separate from the verdict', () => {
    // That separation is product logic, not decoration — the design brief said
    // so and so does the engine.
    expect(SRC).toContain('Additive context. Never merged with the verdict')
  })
})

describe('⚠ what was deliberately NOT built', () => {
  it('does not fake multi-team or cross-platform', () => {
    /*
     * Neither has backing schema. 3+ teams needs the two-sided input shape
     * replaced AND a real answer for how fairness generalises past two sides; a
     * linked deal needs a LinkedTradeProposal with a status machine, because no
     * platform can enforce the other leg. Rendering either would be a UI
     * promising a transaction the system cannot make.
     */
    expect(SRC).toContain('MULTI-TEAM AND CROSS-PLATFORM ARE NOT BUILT')
    /*
     * Checked by IMPLEMENTATION, not vocabulary — the header names what those
     * states would require, which is the point of documenting the gap. What must
     * be absent is the machinery: no leg grouping, no third team.
     */
    expect(SRC).not.toContain('legId')
    expect(SRC).not.toContain('legGroups')
  })

  it('does not reimplement the preview-state switcher', () => {
    /*
     * The design ships a five-way toggle so a reviewer can see every layout. In
     * production those are situations the page falls into on its own.
     */
    expect(SRC).toContain('THE THREE STATES ARE ORGANIC, NOT A PREVIEW SWITCHER')
  })
})

describe('the asset picker', () => {
  const PICKER = readFileSync(
    resolve(process.cwd(), 'components/core-app/screens/TradeAssetPicker.tsx'),
    'utf8',
  )

  it('⚠ uses the EXISTING player-search route', () => {
    // It was already built for exactly this and returns name/position/team/value.
    expect(PICKER).toContain('/api/trade-value/player-search')
    expect(PICKER).toContain('NO NEW API ROUTE')
  })

  it('offers only the three asset kinds the engine accepts', () => {
    expect(PICKER).toContain("'player' | 'pick' | 'faab'")
  })

  it('⚠ NAMES idols, weapons and serums rather than offering them', () => {
    /*
     * They are real assets in Survivor and Zombie leagues and they appear in the
     * legend — but TradeConsoleAnalyzeInput accepts player, pick and faab only.
     * A control that built one would produce an asset the engine rejects.
     */
    expect(PICKER).toContain('THE FORMAT-SPECIFIC CLASSES ARE NAMED, NOT OFFERED')
    expect(PICKER).toContain('cannot be added')
  })

  it('⚠ does not ask the manager to guess a pick slot', () => {
    /*
     * The slot is projected from the sending team's record. A field here would
     * let a hunch override a computed answer.
     */
    expect(PICKER).toContain('NO SLOT FIELD ON PURPOSE')
  })

  it('⚠ shows an em dash for an unpriced search result here too', () => {
    // The picker must not imply zero any more than the deal rows do.
    // Since item #5 the dash is one component, which also carries the reason.
    expect(PICKER).toMatch(/r\.value == null \? \(\s*<UnpricedValue reason=\{r\.unpricedReason\} \/>/)
    expect(PICKER).toMatch(/export function UnpricedValue[\s\S]{0,600}?\{'(?:—|\\u2014)'\}/)
  })

  it('debounces rather than firing a request per keystroke', () => {
    expect(PICKER).toContain('DEBOUNCE_MS')
  })
})

describe('the builder holds the deal, not the engine echo', () => {
  it('⚠ a line the manager added survives the feed failing to price it', () => {
    /*
     * The engine's echo is used only for the prices it resolved. Rendering FROM
     * that echo would make an unpriced player vanish from the deal he is part of.
     */
    expect(SRC).toContain('a line the manager added must not disappear because')
    // Rows are still built FROM the builder's assets; since 2026-09-24 the engine's lines ride
    // along only to supply the league value the grade used, never to decide which rows exist.
    expect(SRC).toContain('const give = toLines(giveAssets, result?.players?.give)')
  })

  it('sends the real deal to the analyzer', () => {
    // The builder's own assets, less only what the verdict cannot value (a pick with no round).
    expect(SRC).toContain('const sendGive = giveAssets.filter(valuedByVerdict)')
    expect(SRC).toContain('const sendGet = getAssets.filter(valuedByVerdict)')
    expect(SRC).toContain('sideGive: sendGive.map(toInput)')
    expect(SRC).toContain('sideGet: sendGet.map(toInput)')
  })

  it('⚠ allows a player with no id, by name', () => {
    // The FantasyCalc search path returns no id, so requiring one would make the
    // most common search result unusable.
    expect(SRC).toContain('A PLAYER WITHOUT AN ID GOES BY NAME')
  })

  it('updates immutably, which the design brief called out by name', () => {
    expect(SRC).toContain('Immutable update')
    expect(SRC).toContain('prev.filter((_, i) => i !== index)')
  })
})

describe('phase 1 — the seams', () => {
  const FINDER = readFileSync(
    resolve(process.cwd(), 'components/core-app/screens/TradeFinderPanel.tsx'),
    'utf8',
  )

  it('⚠ Ask Chimmy PREFILLS, it never sends', () => {
    /*
     * The comms contract is explicit: a screen that fires a question off on the
     * user's behalf has spent their request allowance on something they never
     * typed and cannot take back.
     */
    expect(SRC).toContain('PREFILL, NEVER SEND')
    expect(SRC).toContain('COMMS_OPEN_EVENT')
    expect(SRC).toContain("tab: 'chimmy'")
  })

  it('names the actual assets in the question', () => {
    // The drawer does not carry the builder's state, so "explain this trade"
    // would produce a vague answer to a vague question.
    // Built by lib/core-app/tradeExplainPrompt.ts from the builder's own assets, in the "X for Y"
    // shape Chimmy's trade grader reads (its naming is pinned in __tests__/core-app/trade-explain-prompt).
    expect(SRC).toContain('prefill: tradeExplainPrompt({')
    expect(SRC).toMatch(/give: giveAssets,\s*\n\s*get: getAssets,/)
  })

  it('⚠ Trade Finder keeps its four refusals apart', () => {
    /*
     * Unsupported platform, unlinked account, outage, and genuinely nothing to
     * suggest are different answers. Collapsing them would tell a Yahoo manager
     * there are no trades available when the truth is we never looked.
     */
    expect(FINDER).toContain('FOUR REFUSALS, AND THEY ARE DIFFERENT ANSWERS')
    expect(FINDER).toContain('supported === false')
    expect(FINDER).toContain('linked === false')
    expect(FINDER).toContain('proposals.length === 0')
  })

  it('says an empty result is a real answer, not a gap', () => {
    expect(FINDER).toContain('That is a real answer')
  })

  it('⚠ renders rationale verbatim rather than summarising it', () => {
    // The service types it as checkable facts only; a paraphrase would turn a
    // fact into an opinion.
    expect(FINDER).toContain('would turn a fact into an opinion')
  })

  it('surfaces what the finder was missing', () => {
    expect(FINDER).toContain('Working without:')
  })

  it('uses the existing finder route', () => {
    expect(FINDER).toContain('/api/league/trade-finder')
  })
})

describe('phase 2 — mobile and drafts', () => {
  /*
   * ⚠ NORMALISED, BECAUSE THIS REPO CHECKS OUT CRLF. `core.autocrlf=true` means
   * the same file is LF in CI and CRLF on a Windows working tree, so an
   * assertion spanning a line break passes in one place and fails in the other
   * — it did, immediately after a rebase re-checked the file out. The rule is
   * the same one that bit the migration checksums: never let a test depend on
   * which machine wrote the newline.
   */
  const CSS = readFileSync(
    resolve(process.cwd(), 'components/core-app/af-trade-center.css'),
    'utf8',
  ).replace(/\r\n/g, '\n')

  it('⚠ does NOT draw its own bottom bar — the bottom edge belongs to the shell', () => {
    /*
     * This used to assert "NO BOTTOM TAB BAR HERE", reasoning that /core had no bottom nav
     * anywhere. The shell has one now (plus a league pill and the Comms launcher), so the rule
     * survives with its reason inverted: the tab bar is still core chrome, and it is exactly why
     * this screen may not put anything of its own at the bottom.
     */
    expect(CSS).toContain('THE BOTTOM EDGE BELONGS TO THE SHELL')
    expect(CSS).not.toMatch(/\.af-tabbar\s*\{/)
  })

  it('scrolls chip rows on mobile rather than wrapping into a wall', () => {
    // Six asset pills wrapping on a 390px screen is four lines of legend above
    // the thing the page is for.
    expect(CSS).toContain('overflow-x: auto')
    expect(CSS).toContain('.af-tc-context .af-tc-spacer')
  })

  it('sticks the phone step bar to the TOP and drops the caption first', () => {
    /*
     * The action row used to stick to the bottom; measured at 390px, the shell's tab bar, league
     * pill and Comms launcher covered all three of its buttons. The persistent control moved into
     * a top-sticky step bar — pinned in detail by __tests__/trades/trade-center-mobile-steps.
     */
    // Offset by the safe-area inset since 2026-09-24, or it slides under the home-screen status strip.
    expect(CSS).toContain('position: sticky;\n    top: calc(6px + env(safe-area-inset-top, 0px));')
    // The caption is context, not a control.
    expect(CSS).toContain('.af-tc-caption {\n    display: none;')
  })

  it('respects the 44px touch minimum used elsewhere in /core', () => {
    expect(CSS).toContain('min-height: 44px')
    expect(CSS).toContain('env(safe-area-inset-bottom')
  })

  it('🛑 the phone inbox track has a ZERO minimum, or the filter row scrolls the whole page sideways', () => {
    /*
     * `1fr` is `minmax(auto, 1fr)`: the track grew to the timeline filter row's min-content (381px
     * in a 366px inbox) and /core/trades was 393px wide at 390 — measured in WebKit and Chromium.
     * The rule must sit in the phone block; outside it `repeat(auto-fit, minmax(280px, 1fr))` has
     * a fixed minimum and is not affected.
     */
    const phoneInbox = CSS.match(/@media \(max-width: 720px\) \{[\s\S]*?\.af-tc-inbox \{\n\s*grid-template-columns: ([^;]+);/)
    expect(phoneInbox?.[1]).toBe('minmax(0, 1fr)')
    // [control] the pattern above really reads the phone rule, not the desktop one.
    expect(CSS).toContain('grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));')
  })

  it('⚠ a draft says which copy it got', () => {
    /*
     * Phase 2 shipped this device-local, with the banner saying so, because no
     * table existed. `TradeDraft` exists now and the account copy is preferred
     * — but the rule that made the original honest is the one that survives:
     * "Saved" with no qualifier implies it will be on their phone later, and
     * when the account is unreachable it will not be.
     */
    expect(SRC).toContain('THE ACCOUNT FIRST, THE BROWSER AS A FALLBACK')
    expect(SRC).toContain('Saved to your account')
    expect(SRC).toContain('Saved on this device only')
  })

  it('⚠ says when the browser refused, rather than failing silently', () => {
    // Private browsing and full quotas both throw, and silence reads as success.
    // Private browsing and full quotas both throw, and so does being offline.
    // Neither may report a save that did not happen.
    expect(SRC).toContain('Nothing could store this draft')
  })

  it('⚠ clears the verdict when a draft is restored', () => {
    // A restored deal is not an analysed one — leaving the old verdict up would
    // attach a score to a trade it was never computed for.
    expect(SRC).toContain('A restored deal is not an analysed one')
    expect(SRC).toContain('analyse it again to get a verdict')
  })

  it('isolates device drafts between accounts as well as leagues', () => {
    expect(tradeDeviceDraftKey('account-a', 'league-a')).not.toBe(tradeDeviceDraftKey('account-b', 'league-a'))
    expect(tradeDeviceDraftKey('account-a', 'league-a')).not.toBe(tradeDeviceDraftKey('account-a', 'league-b'))
    expect(tradeDeviceDraftKey(null, 'league-a')).toBeNull()
  })
})

describe('⚠ naming the other side is what turns the counterparty layer on', () => {
  const ROSTERS = readFileSync(
    resolve(process.cwd(), 'app/api/leagues/[leagueId]/trades/rosters/route.ts'),
    'utf8',
  ).replace(/\r\n/g, '\n')
  const PICKER = readFileSync(
    resolve(process.cwd(), 'components/core-app/screens/TradeAssetPicker.tsx'),
    'utf8',
  ).replace(/\r\n/g, '\n')

  it('sends the opponent id, without which buildTradeContextNotes returns no leverage at all', () => {
    /*
     * `buildLeverageNotes` bails on `if (!opponentTeamExternalId) return []`.
     * Their roster holes, the waiver wire they would replace from, and how they
     * have historically paid for the position all sit behind that one id — so
     * an anonymous "Their team" column silently discards half the ledger.
     */
    expect(SRC).toContain('opponentTeamExternalId: partnerRoster?.teamExternalId ?? null')
  })

  it('⚠ uses LeagueTeam.externalId, not a roster id and not a user id', () => {
    // An id from the wrong space returns no opponent rather than an error: the
    // notes simply never appear and nothing says why.
    expect(ROSTERS).toContain('externalIdByPlatformId')
    expect(SRC).toContain('NOT A ROSTER ID AND NOT A USER')
  })

  it('clears the verdict when the counterparty changes', () => {
    // The score on screen was computed against the previous manager's roster.
    expect(SRC).toContain('The verdict belonged to the previous counterparty.')
  })

  it('gives each column the picks its OWN roster holds', () => {
    // Passing the wrong side's would offer a manager a pick they do not hold,
    // and the engine would refuse it on send.
    // One resolution of "whose roster is this side", then every roster-derived prop reads it —
    // shared by the inline and phone-sheet pickers. Behaviour pinned by trade-center-mobile-steps
    // ("each side's picker offers its OWN roster's picks").
    expect(SRC).toContain("const r = side === 'give' ? myRoster : partnerRoster")
    expect(SRC).toContain('rosterPicks={r?.picks ?? []}')
  })

  it('offers real picks above the hand-typed fallback, and labels which is which', () => {
    expect(PICKER).toContain('On the roster — can be proposed')
    expect(PICKER).toContain('proposals require a pick listed on the roster')
  })

  it('never claims a roster holds no picks when we do not know whose roster it is', () => {
    // "No picks on this roster" and "we do not know which roster" are different
    // facts, and only the first is safe to print.
    expect(PICKER).toContain('props.rosterKnown ? (')
  })
})

describe('⚠ two questions about the viewer, and one field cannot answer both', () => {
  const ROSTERS = readFileSync(
    resolve(process.cwd(), 'app/api/leagues/[leagueId]/trades/rosters/route.ts'),
    'utf8',
  ).replace(/\r\n/g, '\n')
  const PANEL = readFileSync(
    resolve(process.cwd(), 'components/core-app/screens/TradeProposePanel.tsx'),
    'utf8',
  ).replace(/\r\n/g, '\n')

  it('returns them as separate fields', () => {
    /*
     * `viewerRosterId` answers "can I propose from this roster" and is the
     * engine's exact equality. `viewerTeamRosterId` answers "which team is mine
     * on screen" and resolves the way every other league surface does.
     */
    expect(ROSTERS).toContain('viewerRosterId: viewerRosterId?.id ?? null')
    expect(ROSTERS).toContain('viewerTeamRosterId,')
  })

  it('⚠ the strict predicate is null on every imported league, so identity cannot use it', () => {
    /*
     * On an import `Roster.platformUserId` holds the SLEEPER user id, so
     * `platformUserId === userId` never holds. Filtering "everyone but me" by
     * it filtered NOTHING and offered the manager their own team to trade with.
     */
    expect(SRC).toContain('r.rosterId !== rosterData?.viewerTeamRosterId')
    expect(SRC).not.toContain('r.rosterId !== rosterData?.viewerRosterId')
  })

  it('resolves identity the way the rest of the league surfaces do', () => {
    expect(ROSTERS).toContain('claimedByUserId: userId')
    expect(ROSTERS).toContain('sleeperUserId: true')
  })

  it('keeps the propose gate on the strict one', () => {
    // Anything looser lights up a Propose button createAfLeagueTrade refuses.
    expect(PANEL).toContain('const myRosterId = props.viewerRosterId')
  })
})

describe('core visual upgrade — design-refs/trade-center-handoff', () => {
  const STRIP = readFileSync(
    resolve(process.cwd(), 'components/core-app/screens/TradeLeagueStrip.tsx'),
    'utf8',
  ).replace(/\r\n/g, '\n')

  it('scopes the supported asset legend to the known format', () => {
    /*
     * A redraft league has no future draft to send a pick into — the format
     * banner refuses one — so the legend must not advertise it. Keyed on the
     * resolved type key, never on a display string.
     */
    const redraft = text(<TradeCenter league={LEAGUE} leagueType="redraft" />)
    expect(redraft).toContain('Available in this builder for this format')
    expect(redraft).toContain('FAAB')
    expect(redraft).not.toContain('DPick')
    expect(redraft).not.toContain('Idol · Survivor')
    expect(redraft).not.toContain('Weapon · Zombie')

    const zombie = text(<TradeCenter league={LEAGUE} leagueType="redraft" leagueVariant="zombie" />)
    expect(zombie).not.toContain('Weapon · Zombie')
    expect(zombie).not.toContain('Serum · Zombie')
    expect(zombie).not.toContain('Idol · Survivor')
  })

  it('shows builder-supported types without claiming unknown league rules', () => {
    const t = text(<TradeCenter league={LEAGUE} />)
    expect(t).toContain('Supported by this builder')
    expect(t).toContain('DPick')
    expect(t).not.toContain('Idol · Survivor')
  })

  it('⚠ the cross-league strip never renders "nothing waiting" for a league it did not read', () => {
    // The same rule TradeInbox carries, for the same reason.
    expect(STRIP).toContain('NOT SCANNED IS CHECKED BEFORE EMPTY')
    expect(stateOf({ pending: { scanned: false, reason: 'Source unavailable', platform: 'espn' } }))
      .toMatchObject({ kind: 'unread', reason: 'Source unavailable' })
    /*
     * ⚠ ASSERTS THAT IT READS THE PANEL, NOT WHERE THE URL LITERAL LIVES. This used to pin
     * '/api/league/trades-panel?leagueId=' in this file; the literal moved into the shared
     * `tradesPanelFetch` module and the test went red while the RULE was untouched. A test that
     * fails on a refactor it does not care about is noise the next person deletes.
     */
    expect(STRIP).toMatch(/fetchTradesPanel\(|\/api\/league\/trades-panel/)
  })

  it('caps how many leagues it reads at once', () => {
    // Each read may sweep a provider's pending transactions.
    expect(STRIP).toContain('MAX_LEAGUES_READ')
  })

  it('lets a manager inspect leagues beyond the first eight on demand', () => {
    render(<TradeLeagueStrip leagues={Array.from({ length: 10 }, (_, index) => ({
      id: `league-${index + 1}`, name: `League ${index + 1}`, platform: 'espn', mark: 'E',
    }))} activeLeagueId={null} />)
    expect(screen.queryByText('League 9')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Show 2 more leagues' }))
    expect(screen.getByText('League 9')).toBeTruthy()
    expect(screen.getByText('League 10')).toBeTruthy()
  })

  it('takes a native incoming offer to the league response controls', async () => {
    const original = globalThis.fetch
    globalThis.fetch = vi.fn(() => Promise.resolve({
      ok: true,
      json: async () => ({
        pending: { scanned: true }, pendingOffers: [],
        activeTrades: [{ direction: 'incoming', partnerName: 'Manager B', status: 'pending' }],
      }),
    } as Response)) as unknown as typeof fetch
    try {
      render(<TradeLeagueStrip leagues={[{ id: 'league-1', name: 'League 1', platform: 'af', mark: 'A' }]} activeLeagueId={null} />)
      await screen.findByText(/1 offer waiting/)
      const link = screen.getByText('League 1').closest('a')
      expect(link?.getAttribute('href')).toBe('/league/league-1?view=trades')
      expect(link?.textContent).toContain('Respond in league')
    } finally {
      globalThis.fetch = original
    }
  })

  /*
   * 🛑 THE PANEL FETCH IS DEDUPED BEHIND A MODULE-LEVEL SHARE WINDOW, so a league read by an
   * EARLIER case in this file is still shared when a later one runs — which showed up as
   * "expected 6 calls, got 5". Production wants that sharing; tests want isolation.
   */
  beforeEach(() => __resetTradesPanelShare())

  it('🛑 does not fire a single request on mount — the current league goes first', async () => {
    /*
     * 🛑 THE STRIP IS DECORATION AND IT WAS OUTRANKING THE LEAGUE ON SCREEN. Eight panel reads
     * fired the instant the page mounted. A browser allows ~6 connections per host and each read
     * can take tens of seconds, so THIS league's own roster request queued behind seven leagues
     * nobody asked about — a large part of "the managers load in slow, the assets load in slow".
     */
    const fetchMock = vi.fn(() =>
      Promise.resolve({ ok: true, json: async () => ({ pending: { scanned: true } }) } as Response),
    )
    const original = globalThis.fetch
    globalThis.fetch = fetchMock as unknown as typeof fetch
    try {
      render(
        <TradeLeagueStrip
          leagues={[{ id: 'a', name: 'A', platform: 'sleeper' }] as never}
          activeLeagueId={null}
        />,
      )
      /* Synchronously after mount: nothing has gone out yet. */
      expect(fetchMock).not.toHaveBeenCalled()
      /* But "later" must mean later, not never. */
      await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    } finally {
      globalThis.fetch = original
    }
  })

  it('⚠ never runs more than two league reads at once', async () => {
    /*
     * Bounded so the strip can never own the connection pool. Unbounded is what let eight
     * decorative reads starve the page's own data.
     */
    let inFlight = 0
    let maxInFlight = 0
    const fetchMock = vi.fn(async () => {
      inFlight += 1
      maxInFlight = Math.max(maxInFlight, inFlight)
      await new Promise((r) => setTimeout(r, 5))
      inFlight -= 1
      return { ok: true, json: async () => ({ pending: { scanned: true } }) } as Response
    })
    const original = globalThis.fetch
    globalThis.fetch = fetchMock as unknown as typeof fetch
    try {
      render(
        <TradeLeagueStrip
          leagues={
            ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => ({ id, name: id, platform: 'sleeper' })) as never
          }
          activeLeagueId={null}
        />,
      )
      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(6))
      expect(maxInFlight).toBeGreaterThan(0)
      expect(maxInFlight).toBeLessThanOrEqual(2)
    } finally {
      globalThis.fetch = original
    }
  })

  it('🛑 one slow league does not hold the other tiles on "Checking…"', async () => {
    /*
     * Guap: "it takes anywhere from 10-30 seconds to load". Part of that was real work, and part
     * was this: the strip awaited `Promise.allSettled` over ALL leagues and called `setStates`
     * ONCE, so every tile sat on "Checking…" until the SLOWEST league returned. Measured on the
     * dev server, panel reads in a single page load ranged 506ms to 23,534ms — so seven answers
     * existed and were invisible for twenty-odd seconds.
     *
     * The fan-out is unchanged; only the reporting is. This test fails if anyone re-batches it.
     */
    const never = new Promise<Response>(() => {})
    const fetchMock = vi.fn((url: string) =>
      url.includes('slow-league')
        ? never
        : Promise.resolve({
            ok: true,
            json: async () => ({ pending: { scanned: true }, pendingOffers: [], activeTrades: [] }),
          } as Response),
    )
    const original = globalThis.fetch
    globalThis.fetch = fetchMock as unknown as typeof fetch
    try {
      render(
        <TradeLeagueStrip
          leagues={[
            { id: 'fast-league', name: 'Fast', platform: 'sleeper' },
            { id: 'slow-league', name: 'Slow', platform: 'sleeper' },
          ] as never}
          activeLeagueId={null}
        />,
      )
      /* The fast league answers "no offers waiting" while the slow one is still outstanding. */
      await waitFor(() => {
        expect(screen.getByText('Fast')).toBeTruthy()
        expect(document.body.textContent).toContain('Checking')
      })
      await waitFor(() => {
        const body = document.body.textContent ?? ''
        /* Exactly one tile still checking — the slow one — not both. */
        expect((body.match(/Checking/g) ?? []).length).toBe(1)
      })
    } finally {
      globalThis.fetch = original
    }
  })

  it('does not render the strip without a leagues list', () => {
    expect(text(<TradeCenter league={LEAGUE} />)).not.toContain('Offers across your leagues')
  })

  it('⚠ names which way the fairness track tilts', () => {
    /*
     * fairnessScore is signed — 50 + 50·tanh(...) — and a dot on an unlabelled
     * bar told a manager nothing about whether 41 was good or bad for them.
     */
    expect(SRC).toContain('THE TRACK IS SIGNED, AND THE ENDS SAY WHICH WAY')
    expect(SRC).toContain('Favours you')
  })

  it('⚠ the value balance excludes unpriced lines and hides under a format block', () => {
    expect(SRC).toContain('UNPRICED LINES ARE EXCLUDED, AND THE RAIL SAYS SO')
    expect(SRC).toContain('balance && !blocked')
  })

  it('renders the contender and rebuilder reads the engine already returned', () => {
    expect(SRC).toContain('Contender read')
    expect(SRC).toContain('Rebuilder read')
  })
})

describe('🛑 a draft pick reaches the TOTAL, not just the row', () => {
  const SRC = readFileSync(
    resolve(process.cwd(), 'components/core-app/screens/TradeCenter.tsx'),
    'utf8',
  )
  const code = SRC.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')

  it('the scan is reading the right file', () => {
    // Positive control: a scan matching nothing satisfies the assertions below vacuously.
    expect(code).toContain('unpricedCount')
    expect(code).toContain("position: 'PICK'")
  })

  it("🛑 the pick line does not hardcode marketValue: null", () => {
    /*
     * Guap's report was about the TOTAL: "Total · 1 unpriced · 3,183" on a side holding a
     * first-round pick. The row and the total are separate paths — pricing the row while the
     * builder still stamped `marketValue: null` would have looked fixed and summed wrong.
     *
     * A mutation control proved this was needed: reverting the builder to the hardcoded null left
     * all 71 tests in this area GREEN. Nothing covered the total.
     */
    const pickBranch = /position: 'PICK'[\s\S]{0,220}?marketValue:\s*([^,}]+)/.exec(code)
    expect(pickBranch).not.toBeNull()
    expect(pickBranch![1].trim()).not.toBe('null')
    expect(pickBranch![1]).toContain('readPickPreviewValue')
  })

  it('FAAB is priced by the ANALYSIS only — never a number invented on this screen', () => {
    /*
     * This test used to pin "FAAB is still deliberately unpriced". The user changed that on
     * 2026-09-16 ("yes change FAAB"): FAAB now shows the value the verdict gave it. What must
     * still never happen is the screen inventing its own FAAB number — the verdict converts
     * against the league's budget, which this screen does not know.
     */
    const faabBranch = /if \(a\.kind === 'faab'\) \{([\s\S]{0,900}?)\r?\n\s*\}\r?\n/.exec(code)
    expect(faabBranch).not.toBeNull()
    const body = faabBranch![1]
    expect(body).toContain('pricedBy.get(`faab $${a.amount}`)')
    expect(body).not.toMatch(/normalizedFaabValue|pickValueByOverall|marketValue:\s*\d/)
  })

  it('uses the server league quote for picks, including restored draft values', () => {
    expect(code).toContain('readPickPreviewValue')
    expect(code).toContain('book: rosterData?.pickPreviewBook')
    expect(code).toContain('year: a.year, round: a.round')
  })

  it('refreshes quotes when the league or server book changes', () => {
    expect(code).toContain('[pricedBy, props.league?.id, props.league?.teamCount, props.sport, rosterData?.pickPreviewBook]')
  })
})

describe('🛑 a trade line shows the player, not just his name', () => {
  const SRC = readFileSync(
    resolve(process.cwd(), 'components/core-app/screens/TradeCenter.tsx'),
    'utf8',
  )
  const code = SRC.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')

  it('the scan is reading the right file', () => {
    expect(code).toContain('af-tc-row-value')
    expect(code).toContain('glyphFor')
  })

  it('🛑 the headshot does not REPLACE the glyph, it falls back to it', () => {
    /*
     * Every pick, every FAAB line and every player added by search has no image. Replacing the
     * glyph outright would leave those rows with a hole where the others have a face, on the same
     * side of the same trade.
     */
    expect(code).toContain('af-tc-headshot')
    expect(code).toMatch(/l\.imageUrl \?[\s\S]{0,400}?glyphFor\(l\)/)
  })

  it('carries imageUrl onto the line rather than dropping it at the boundary', () => {
    // Threading it into the type but not the builder is a silent no-op, which is how the pick
    // VALUE was lost for the total earlier in this same file.
    expect(code).toMatch(/imageUrl: a\.imageUrl \?\? null/)
  })

  it('🛑 reuses the picker’s logo resolver instead of adding a sixth', () => {
    /*
     * This repo already carries five team-logo functions. The logo beside a player in the builder
     * must be the same asset as the logo beside him in the list he was picked from — and both read
     * the safe helper, which returns null for a club it does not know. `resolveTeamLogoUrlSync`
     * guessed a path for anything, so every free agent ("FA") drew a broken image.
     */
    expect(code).toContain("from '@/lib/core-app/teamLogo'")
    expect(code).not.toContain('resolveTeamLogoUrlSync')
    expect(readFileSync(resolve(process.cwd(), 'components/core-app/screens/TradeAssetPicker.tsx'), 'utf8')).toContain("from '@/lib/core-app/teamLogo'")
    expect(code).not.toMatch(/function\s+\w*[tT]eamLogo\w*\s*\(/)
  })

  it('renders the abbreviation beside the logo, not instead of it', () => {
    // An unknown team resolves to null; the row must still say which team it is.
    expect(code).toMatch(/af-tc-row-team[\s\S]{0,320}?\{l\.team\}/)
  })
})

describe('🛑 the stock mark says which way, and says nothing when it does not know', () => {
  function mark(stock: 'up' | 'down' | 'flat' | null, delta?: number | null) {
    return render(<StockMark stock={stock} delta={delta} />).container
  }

  it('draws a distinct glyph for each of the three directions', () => {
    /*
     * ⚠ COLOUR IS NOT THE ONLY CHANNEL. Green-up and red-down are the SAME mark to a colour-blind
     * manager and in a monochrome screenshot, so the assertion that matters is that the three
     * characters differ from each other — not that any particular arrow was chosen.
     */
    const up = mark('up').textContent
    const down = mark('down').textContent
    const flat = mark('flat').textContent
    expect(new Set([up, down, flat]).size).toBe(3)
    expect(up).toBeTruthy()
    expect(down).toBeTruthy()
    expect(flat).toBeTruthy()
  })

  it('tags the direction on the element so the stylesheet can colour it', () => {
    expect(mark('up').querySelector('.af-tc-stock')?.getAttribute('data-dir')).toBe('up')
    expect(mark('down').querySelector('.af-tc-stock')?.getAttribute('data-dir')).toBe('down')
    expect(mark('flat').querySelector('.af-tc-stock')?.getAttribute('data-dir')).toBe('flat')
  })

  it('🛑 renders NOTHING when there is no reading — unmeasured is not unmoved', () => {
    /*
     * This is the case a pick, a kicker and a team defence all land in. A mark here would state a
     * fact about a player nobody tracks.
     */
    expect(mark(null).textContent).toBe('')
    expect(mark(null).querySelector('.af-tc-stock')).toBeNull()
  })

  it('says in words what the arrow means, for a screen reader', () => {
    const el = mark('up', 1200).querySelector('.af-tc-stock')
    expect(el?.getAttribute('aria-label')).toContain('up')
    // The flat mark must not describe itself as a rise or a fall.
    const flat = mark('flat').querySelector('.af-tc-stock')?.getAttribute('aria-label') ?? ''
    expect(flat).toContain('no real change')
  })

  it('carries the number when it has one, and stays legible when it does not', () => {
    expect(mark('up', 1200).querySelector('.af-tc-stock')?.getAttribute('aria-label')).toContain(
      '1,200',
    )
    // A direction with no delta is still a direction; it must not render "undefined".
    const noDelta = mark('down').querySelector('.af-tc-stock')?.getAttribute('aria-label') ?? ''
    expect(noDelta).toContain('down')
    expect(noDelta).not.toContain('undefined')
    expect(noDelta).not.toContain('NaN')
  })
})


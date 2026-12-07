/**
 * Redraft snake draft room, Sleeper pass 5 (owner, 2026-11-28: "start with snake for redraft … each draft has its
 * own functions so we have to be very specific"). The simple room is a plain REDRAFT league's snake / linear room
 * only; keeper, best ball, dynasty, devy, auction and specialty rooms keep everything they had.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const read = (p: string) => readFileSync(resolve(__dirname, '../..', p), 'utf8')
const pc = read('components/app/draft-room/DraftRoomPageClient.tsx')
const tb = read('components/app/draft-room/DraftTopBar.tsx')
const shell = read('components/app/draft-room/DraftRoomShell.tsx')
const panel = read('components/app/draft-room/PlayerPanel.tsx')

describe('which rooms are simple', () => {
  const gate = pc.slice(pc.indexOf('const simpleRoom ='), pc.indexOf('const { data: authSession }'))

  it('a redraft league\'s snake, linear or auction room, read from the league itself', () => {
    expect(gate).toContain('!isDynasty')
    expect(gate).toContain("String(leagueType ?? '').trim().toLowerCase() === 'redraft'")
    expect(gate).toContain("presentationVariant === 'redraft_snake' || String(draftType ?? initialSnapshot?.draftType ?? '').toLowerCase() === 'auction'")
    // The route gives every non-dynasty, non-auction snake/linear room `redraft_snake`; the leagueType check narrows it.
    expect(read('app/drafts/[draftId]/page.tsx')).toContain('leagueType={context.leagueType}')
  })

  it('linear rides the snake route, so it gets `redraft_snake` like snake does', () => {
    // 2026-11-28 ("now simplify the linear and auction draft rooms too"): nothing but auction and lottery leave it.
    const ctx = read('lib/draft/resolve-draft-context.ts')
    expect(ctx).toMatch(/session\.draftType === 'auction'\s*\?\s*'auction'\s*:\s*orderMode\?\.draftOrderMode === 'weighted_lottery'[\s\S]*?:\s*'snake'/)
  })

  it('auction arrives from its own route with its draft type, which picks the simple auction room', () => {
    expect(read('app/draft/[draftId]/auction/page.tsx')).toContain('draftType={context.draftType}')
    expect(read('components/draft/DraftBoard.tsx')).toContain('draftType={props.draftType ?? null}')
  })
})

describe('what the simple AUCTION room changes (and keeps)', () => {
  const spot = read('components/app/draft-room/AuctionSpotlightPanel.tsx')
  it('drops the "Nominating next" chips, keeps who is nominating, the block, the bid dock and budgets', () => {
    expect(spot).toContain('const upcoming = props.simple ? [] : upcomingNominators(')
    expect(pc).toContain('simple: simpleRoom,')
    expect(spot).toContain('data-testid="auction-current-nominator"')
    expect(pc).toContain('mobileBidDock={auctionPanelProps ? <AuctionBidDock {...auctionPanelProps} /> : undefined}')
    expect(spot).toContain('data-testid="auction-teams-fold"')
  })
  it('no pick numbers in the clock bar, no "Trades" in the … menu, no dead Draft button on players', () => {
    expect(pc).toContain('currentPick != null && !(simpleRoom && draftRoomState.isAuction) ? currentPick.pickLabel')
    expect(pc).toContain('onTradesClick={simpleRoom && draftRoomState.isAuction ? undefined : openPickTradePanel}')
    expect(panel).toContain('simpleRoom && auctionRoom && !canNominate ? null : canNominate && onNominateRequest ? (')
    expect(panel).toContain('auctionRoom={Boolean(onNominate)}')
  })
  it('uses draft guidance instead of a next-pick card in dynasty auctions', () => {
    const node = pc.slice(pc.indexOf('const simpleChimmyTabNode = ('), pc.indexOf('const chimmyTabNode = ('))
    expect(node).toContain("{session.draftType !== 'auction' ? intelPanelNode : focusedDynastyRoom ? helperPanelNode : null}")
  })
})

describe('what the simple room changes', () => {
  it('top bar: no AI pick chip; music and the settings gear move into the "…" menu', () => {
    expect(pc).toContain('aiRecommendationOverlay={showAiOverlays && !simpleRoom ? recommendationOverlaySummary : null}')
    expect(pc).toContain('extraMenuItems={simpleRoom ? simpleRoomMenuItems : undefined}')
    expect(pc).toMatch(/id: 'draft-settings', label: 'Draft settings'[\s\S]*?id: 'music',[\s\S]*?tab: 'music'/)
    expect(tb).toContain('{simpleRoom ? null : controlsSlot}')
    expect(tb).toContain('{onOpenDraftRoomSettings && !simpleRoom ? (')
  })

  it('player cards: no Compare; the Table/Card switch and Chimmy toggles leave the phone Filters', () => {
    expect(panel).toContain('compareAction={simpleRoom ? undefined :')
    expect(panel).toContain("className={`${simpleRoom ? 'max-md:hidden ' : ''}ml-auto inline-flex")
    expect(panel).toContain('{hasAiOverlaySignals && !simpleRoom ? (')
  })

  it('phone tray: no Chat tab, and the chat bubble is mounted (the draft room never had one)', () => {
    expect(shell).toContain("(tab.id !== 'chat' || !hidePhoneChatTab)")
    expect(pc).toContain('hidePhoneChatTab={simpleRoom}')
    expect(pc).toMatch(/\{simpleRoom && leagueId \? \(\s*<div className="md:hidden" data-testid="draft-room-chat-bubble">\s*<CommsDock/)
  })

  it('Chimmy tab: the next-pick card, Ask Chimmy, the overlays switch, and everything else under "More from Chimmy"', () => {
    const node = pc.slice(pc.indexOf('const simpleChimmyTabNode = ('), pc.indexOf('const chimmyTabNode = ('))
    expect(node).toContain('intelPanelNode')
    expect(node).toContain('data-testid="draft-chimmy-ask"')
    expect(node).toContain('data-testid="draft-chimmy-overlays-toggle"')
    expect(node).toMatch(/More from Chimmy[\s\S]*\{draftIntelSuggestionsNode\}[\s\S]*\? helperPanelNode : null\}[\s\S]*<DraftTeamPanel/)
  })
})

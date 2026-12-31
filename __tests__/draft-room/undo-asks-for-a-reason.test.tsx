// @vitest-environment jsdom
/**
 * Both Undo controls (the top bar's menu and the commissioner panel) ask for a reason and send it.
 * The controls route answers 400 UNDO_REASON_REQUIRED without one, and until 2026-12-27 the top bar
 * sent none, so its Undo was refused in every draft type. The stand-in server below refuses the same way.
 */
import React, { useRef } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DraftTopBar } from '@/components/app/draft-room/DraftTopBar'
import { CommissionerControlCenterModal } from '@/components/app/draft-room/CommissionerControlCenterModal'
import { LanguageProviderClient } from '@/components/i18n/LanguageProviderClient'
import { useCommissionerActions } from '@/hooks/useCommissionerActions'

vi.mock('next/image', () => ({ default: ({ alt }: { alt?: string }) => <span aria-label={alt} /> }))

type Sent = { action?: string; reason?: string }
const sent: Sent[] = []
let refuseWith: string | null = null

function Room({ draftType, control }: { draftType: string; control: 'top bar' | 'panel' }) {
  const inflight = useRef(0)
  const nothing = async () => undefined
  const { handleCommissionerAction, handleCommissionerUndoPick } = useCommissionerActions({
    leagueId: 'lg-1', controlActionInflightRef: inflight, setSession: vi.fn(), setCommissionerLoading: vi.fn(), setGovernanceBanner: vi.fn(),
    fetchSession: nothing, fetchQueue: nothing, fetchChat: nothing, fetchDraftPool: nothing, fetchDraftAssistantContext: nothing, fetchDraftSettings: nothing,
  })
  return control === 'top bar' ? (
    <DraftTopBar
      leagueName="League" sport="NFL" draftType={draftType} teamCount={8} rounds={3} currentManagerOnClock="A" pickLabel="1.02" overallPickNumber={2}
      timerStatus="paused" timerRemainingSeconds={30} isCommissioner draftStatus="in_progress" onUndoPick={(reason) => handleCommissionerUndoPick(reason)}
    />
  ) : (
    <CommissionerControlCenterModal
      leagueId="lg-1" draftStatus="in_progress" draftType={draftType} draftUISettings={null} timerSeconds={90}
      onClose={() => {}} onAction={handleCommissionerAction} onSettingsPatch={async () => undefined} onResync={() => {}}
    />
  )
}

function openUndo(draftType: string, control: 'top bar' | 'panel') {
  render(<LanguageProviderClient><Room draftType={draftType} control={control} /></LanguageProviderClient>)
  if (control === 'top bar') {
    fireEvent.click(screen.getByTestId('draft-topbar-menu-toggle'))
    fireEvent.click(screen.getByTestId('draft-topbar-undo-pick'))
  } else {
    fireEvent.click(screen.getByTestId('draft-commissioner-undo'))
  }
}
const reasonBox = () => screen.getByTestId('draft-commissioner-undo-reason')
const confirm = () => screen.getByTestId('draft-commissioner-undo-confirm') as HTMLButtonElement
const undos = () => sent.filter((body) => body.action === 'undo_pick')

beforeEach(() => {
  sent.length = 0
  refuseWith = null
  window.confirm = vi.fn(() => true)
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (!String(url).endsWith('/draft/controls')) return Response.json({})
    const body = JSON.parse(String(init?.body)) as Sent
    sent.push(body)
    if (!body.reason?.trim()) return Response.json({ error: 'reason required', code: 'UNDO_REASON_REQUIRED' }, { status: 400 })
    if (refuseWith) return Response.json({ error: refuseWith }, { status: 400 })
    return Response.json({ ok: true, action: body.action, session: null })
  })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe.each(['top bar', 'panel'] as const)('Undo from the %s', (control) => {
  it.each(['snake', 'linear', 'auction'])('sends the reason in a %s draft, then closes', async (draftType) => {
    openUndo(draftType, control)
    expect(confirm().disabled).toBe(true)
    fireEvent.change(reasonBox(), { target: { value: '  wrong player picked  ' } })
    await act(async () => { fireEvent.click(confirm()) })
    expect(undos()).toEqual([{ action: 'undo_pick', reason: 'wrong player picked' }])
    expect(screen.queryByTestId('draft-commissioner-undo-prompt')).toBeNull()
  })

  it('sends nothing for spaces, Cancel or Escape', () => {
    openUndo('snake', control)
    fireEvent.change(reasonBox(), { target: { value: '   ' } })
    expect(confirm().disabled).toBe(true)
    fireEvent.click(screen.getByTestId('draft-commissioner-undo-cancel'))
    expect(screen.queryByTestId('draft-commissioner-undo-prompt')).toBeNull()

    cleanup()
    openUndo('snake', control)
    fireEvent.keyDown(reasonBox(), { key: 'Escape' })
    expect(screen.queryByTestId('draft-commissioner-undo-prompt')).toBeNull()
    expect(undos()).toEqual([])
  })

  it('stays open and says why when the server refuses', async () => {
    refuseWith = 'No pick to undo'
    openUndo('snake', control)
    fireEvent.change(reasonBox(), { target: { value: 'wrong player' } })
    await act(async () => { fireEvent.click(confirm()) })
    expect(screen.getByTestId('draft-commissioner-undo-prompt').textContent).toContain('No pick to undo')
    expect((reasonBox() as HTMLTextAreaElement).value).toBe('wrong player')
  })
})

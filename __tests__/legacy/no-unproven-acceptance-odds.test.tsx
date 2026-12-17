/**
 * No screen may show a chance that a manager accepts a trade until one is measured. We hold completed trades and
 * almost no rejected ones, so every percentage these screens used to show was a hand-picked sum.
 */
import { readFileSync } from 'node:fs'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/telemetry/usage', () => ({ withApiUsage: () => (h: unknown) => h }))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))
vi.mock('@/lib/legacy/requireLegacySleeperIdentity', () => ({ requireLegacySleeperIdentity: vi.fn() }))
vi.mock('@/lib/api-auth', () => ({ validateRequestOrigin: () => true, forbiddenResponse: () => new Response(null, { status: 403 }) }))

import DecisionGuardianModal from '@/components/DecisionGuardianModal'
import { pickTradePartnerView } from '@/components/MockDraftSimulatorClient'
import { POST } from '@/server/api-route-modules/legacy/decision-guardian/evaluate/route'

const evaluate = async (action: Record<string, unknown>) => {
  const req = new Request('http://x/api', {
    method: 'POST',
    body: JSON.stringify({ action: { actionType: 'trade', sideAPlayers: ['Star Back'], sideBPlayers: ['Depth Receiver'], ...action } }),
  })
  return (await (POST as unknown as (r: Request) => Promise<Response>)(req)).json()
}
const LOSING = { tradeGrade: 'F', verdict: 'Strongly favors B', fairnessScore: 5, netDelta: -6000 }

afterEach(cleanup)

describe('trade warning', () => {
  it('warns about a bad deal in plain words, with no chance, badge or factors attached', async () => {
    const { showModal, evaluation } = await evaluate(LOSING)
    expect(showModal).toBe(true)
    expect(evaluation.title).toBe("You're giving up more than you get")
    expect(evaluation.body).toBe('Depth Receiver may not replace the value of Star Back (graded F).')
    for (const key of ['acceptancePct', 'confidenceState', 'driversTop3', 'failureRiskLine']) expect(evaluation).not.toHaveProperty(key)
  })

  it('never goes quiet as a deal gets worse', async () => {
    const shown: boolean[] = []
    for (const [netDelta, fairnessScore, tradeGrade] of [[-600, 60, 'C'], [-1600, 45, 'D'], [-3000, 25, 'D'], [-6000, 5, 'F']] as const) {
      shown.push((await evaluate({ netDelta, fairnessScore, tradeGrade, verdict: 'Favors B' })).showModal)
    }
    expect(shown.lastIndexOf(false)).toBeLessThan(shown.indexOf(true))
    expect(shown.at(-1)).toBe(true)
  })

  it('stays out of the way on a fair deal', async () => {
    const { showModal, evaluation } = await evaluate({ tradeGrade: 'B', verdict: 'Fair', fairnessScore: 92, netDelta: 40 })
    expect(showModal).toBe(false)
    expect(evaluation.title).toBeUndefined()
  })
})

describe('trade warning pop-up', () => {
  const fetchMock = vi.fn(async () => new Response('{}'))
  beforeEach(() => { fetchMock.mockClear(); vi.stubGlobal('fetch', fetchMock) })
  afterEach(() => vi.unstubAllGlobals())

  it('shows no percentage, and saves the choice in the shape the server accepts', async () => {
    const onCancel = vi.fn()
    const { evaluation } = await evaluate(LOSING)
    const { container } = render(
      <DecisionGuardianModal evaluation={evaluation} interventionId="3f2b8c1e-5d7a-4a3b-9c2d-1e4f5a6b7c8d" actionType="trade" onProceed={vi.fn()} onCancel={onCancel} onClose={vi.fn()} />,
    )
    expect(container.textContent).not.toMatch(/acceptance|league culture|high confidence/i)
    fireEvent.click(screen.getByRole('button', { name: /adjust trade/i }))
    await waitFor(() => expect(onCancel).toHaveBeenCalled())
    const sent = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, { body: string }])[1].body)
    expect(sent).toEqual({ action: 'resolve', interventionId: '3f2b8c1e-5d7a-4a3b-9c2d-1e4f5a6b7c8d', userDecision: 'cancel' })
  })
})

describe('other screens', () => {
  it('describes a pick swap from the values on its card', () => {
    const swap = (gives: number, gets: number) => pickTradePartnerView({ userGives: [{ value: gives }], userGets: [{ value: gets }] })
    expect(swap(110, 80)).toBe('They gain value')
    expect(swap(100, 100)).toBe('About even')
    expect(swap(60, 100)).toBe("They'd want more")
  })

  it('keeps acceptance percentages off the trade idea and mock draft screens', () => {
    for (const file of ['app/af-legacy/page.tsx', 'components/MockDraftSimulatorClient.tsx', 'components/DecisionGuardianModal.tsx', 'server/api-route-modules/legacy/trade-ideas/route.ts']) {
      expect(readFileSync(file, 'utf8'), file).not.toMatch(/acceptanceOdds|acceptancePct|idea\.acceptanceProbability|"acceptanceProbability"|Accept Rate/)
    }
  })
})

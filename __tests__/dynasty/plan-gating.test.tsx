// @vitest-environment jsdom
/**
 * Dynasty plan gating, owner's decisions 2026-11-30:
 *  1. Dynasty AI (War Room Ask, dynasty outlook/insights, the 3-5 year plan, devy/C2C member advice) is AF Pro,
 *     AF Legacy and AF Supreme. Before: the War Room Ask took AF Legacy only, the roadmap and outlook AF Legacy
 *     only, devy member advice AF Pro + AF Commissioner only — while Chimmy's chat gave the same dynasty War
 *     Room advice to AF Pro. Nobody who had access loses it: devy/C2C member advice still takes AF Commissioner.
 *  2. AF Legacy holders get the Chimmy daily allowance (they asked Chimmy as free users).
 *  3. A locked dynasty AI button shows its lock BEFORE it is pressed.
 */
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'

const m = vi.hoisted(() => ({
  plans: [] as string[],
  entitled: new Set<string>(),
  access: { featureAccess: true, loading: false },
}))
vi.mock('server-only', () => ({}))
vi.mock('next-auth', () => ({ getServerSession: vi.fn(async () => ({ user: { id: 'u1', email: null } })) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/prisma', () => ({ prisma: { apiRateLimitRecord: { findFirst: vi.fn(async () => null) } } }))
vi.mock('@/lib/ai-protection/costGate', () => ({ aiCostGate: vi.fn(async () => null) }))
vi.mock('@/lib/subscription/EntitlementResolver', () => ({
  EntitlementResolver: vi.fn().mockImplementation(function (this: Record<string, unknown>) {
    this.resolveForUser = vi.fn(async (_u: string, featureId: string) => ({
      hasAccess: m.entitled.has(featureId),
      message: 'Upgrade',
      entitlement: { plans: m.plans, status: 'active' },
    }))
  }),
}))
vi.mock('@/hooks/useEntitlement', () => ({
  useEntitlement: () => ({ ...m.access, upgradePath: '/upgrade?plan=pro' }),
}))

import { tiersFor } from '../monetization/tierMatrixHarness'
import { requireDynastyMemberPlayerAi, requireMemberPlayerAi } from '@/lib/subscription/memberPlayerAiGate'
import { readChimmyPlanAllowance } from '@/lib/chimmy/planAllowance'
import { PlanLockedButton } from '@/components/subscription/PlanLockedButton'

beforeEach(() => {
  m.plans = []
  m.entitled = new Set()
  m.access = { featureAccess: true, loading: false }
})
afterEach(cleanup)

describe('Dynasty AI is AF Pro, AF Legacy and AF Supreme', () => {
  it('dynasty_ai opens for exactly those three', async () => {
    expect(await tiersFor('dynasty_ai')).toEqual(['pro', 'legacy', 'supreme'])
  })

  it('every dynasty AI route reads it', async () => {
    const { readFileSync } = await import('node:fs')
    const reads = (file: string, re: RegExp) => expect([file, re.test(readFileSync(file, 'utf8'))]).toEqual([file, true])
    reads('app/api/leagues/[leagueId]/dynasty-war-room/[action]/route.ts', /^\s*const gate = await requireEntitlement\('dynasty_ai'\)$/m)
    for (const f of ['app/api/dynasty-outlook/route.ts', 'app/api/dynasty-intelligence/route.ts', 'app/api/rankings/dynasty-roadmap/route.ts', 'app/api/franchise-roadmap/route.ts']) {
      reads(f, /featureId: 'dynasty_ai'/)
    }
    reads('server/api-route-modules/legacy/devy-board/route.ts', /requireLegacyPlan\('dynasty_ai', 'the devy board'\)/)
  })
})

describe('devy and C2C member advice', () => {
  it('AF Legacy alone gets in on the dynasty form, and still not on the IDP form', async () => {
    m.entitled = new Set(['dynasty_ai'])
    expect(await requireDynastyMemberPlayerAi()).toBe('u1')
    const idp = await requireMemberPlayerAi()
    expect(typeof idp === 'string' ? idp : idp.status).toBe(402)
  })

  it('AF Commissioner keeps it (af_intelligence still counts)', async () => {
    m.entitled = new Set(['af_intelligence'])
    expect(await requireDynastyMemberPlayerAi()).toBe('u1')
  })

  it('no plan: refused with the first gate’s 402', async () => {
    const res = await requireDynastyMemberPlayerAi()
    expect(typeof res === 'string' ? res : res.status).toBe(402)
  })
})

describe('the Chimmy allowance', () => {
  it('AF Legacy holders get it, named as AF Legacy', async () => {
    m.plans = ['war_room']
    const state = await readChimmyPlanAllowance({ userId: 'u1' })
    expect(state?.planName).toBe('AF Legacy')
  })

  it('CONTROL: no plan, no allowance', async () => {
    expect(await readChimmyPlanAllowance({ userId: 'u1' })).toBeNull()
  })
})

describe('a locked dynasty AI button shows its lock first', () => {
  it('without the plan: a link to the upgrade page naming the plans, and no action button', () => {
    m.access = { featureAccess: false, loading: false }
    const view = render(
      <PlanLockedButton featureId="dynasty_ai" label="Generate 3–5 Year Plan" testId="locked">
        <button type="button">Generate 3–5 Year Plan</button>
      </PlanLockedButton>,
    )
    const link = view.getByTestId('locked')
    expect(link.getAttribute('href')).toBe('/upgrade?plan=pro')
    expect(link.textContent).toBe('Generate 3–5 Year Plan· AF Pro or AF Legacy')
    expect(view.queryByRole('button')).toBeNull()
  })

  it('with the plan: the real button, unchanged', () => {
    const view = render(
      <PlanLockedButton featureId="dynasty_ai" label="x" testId="locked">
        <button type="button">Go</button>
      </PlanLockedButton>,
    )
    expect(view.getByRole('button').textContent).toBe('Go')
    expect(view.queryByTestId('locked')).toBeNull()
  })
})

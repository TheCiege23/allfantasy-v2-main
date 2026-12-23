// @vitest-environment node
/**
 * Who is acting on the demo admin screen when the admin session names no account.
 *
 * On 2026-12-22 two freezes were refused on production while the owner's account was signed in to
 * the same browser: the admin session came from the admin sign-in alone and carried no account id,
 * and the route never looked at the account beside it. These tests pin the rule that replaced that:
 * an admin account signed in to the browser supplies the id, and nothing less does.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Candidate = { status: 'admin' | 'forbidden' | 'unauthenticated'; source: string; user?: { id?: string; email?: string } }

const state = {
  candidate: { status: 'unauthenticated', source: 'none' } as Candidate,
  candidateThrows: false,
}
const getAppSessionAdminCandidate = vi.fn(async () => {
  if (state.candidateThrows) throw new Error('session store unreachable')
  return state.candidate
})
// Called through an arrow: the mock is set up before the line above has run.
vi.mock('@/lib/adminAuth', () => ({ getAppSessionAdminCandidate: () => getAppSessionAdminCandidate() }))

import { NO_ACCOUNT_SIGNED_IN, NOT_AN_ADMIN_ACCOUNT, resolveDemoAdminActor } from '@/lib/demo-league/adminActor'

beforeEach(() => {
  state.candidate = { status: 'unauthenticated', source: 'none' }
  state.candidateThrows = false
  getAppSessionAdminCandidate.mockClear()
})

describe('resolveDemoAdminActor', () => {
  it('uses the admin session when it names an account, and never asks about the browser account', async () => {
    state.candidate = { status: 'admin', source: 'app_session', user: { id: 'usr-other', email: 'other@example.test' } }
    expect(await resolveDemoAdminActor({ id: 'usr-admin', email: 'owner@example.test' })).toEqual({ ok: true, id: 'usr-admin', email: 'owner@example.test' })
    expect(getAppSessionAdminCandidate).not.toHaveBeenCalled()
  })

  it('takes the id from an admin account signed in to the same browser', async () => {
    state.candidate = { status: 'admin', source: 'app_session', user: { id: 'usr-owner', email: 'owner-account@example.test' } }
    // An admin session from the emailed sign-in link: an email, no id. Its email stays the one checked.
    expect(await resolveDemoAdminActor({ email: 'owner@example.test' })).toEqual({ ok: true, id: 'usr-owner', email: 'owner@example.test' })
    // An admin session from the shared password: nobody named at all. The account's email is used.
    expect(await resolveDemoAdminActor({})).toEqual({ ok: true, id: 'usr-owner', email: 'owner-account@example.test' })
    expect(await resolveDemoAdminActor(undefined)).toEqual({ ok: true, id: 'usr-owner', email: 'owner-account@example.test' })
  })

  it('refuses when no account is signed in, and says that is what is missing', async () => {
    expect(await resolveDemoAdminActor({ email: 'owner@example.test' })).toEqual({ ok: false, say: NO_ACCOUNT_SIGNED_IN })
    expect(NO_ACCOUNT_SIGNED_IN).toMatch(/not signed in to an AllFantasy account/)
  })

  it('refuses an ordinary account signed in beside an admin session', async () => {
    // The account is real and signed in, but the allowlist does not name it: it must not become the actor.
    state.candidate = { status: 'forbidden', source: 'app_session', user: { id: 'usr-member', email: 'member@example.test' } }
    expect(await resolveDemoAdminActor({ email: 'owner@example.test' })).toEqual({ ok: false, say: NOT_AN_ADMIN_ACCOUNT })
    expect(await resolveDemoAdminActor({})).toEqual({ ok: false, say: NOT_AN_ADMIN_ACCOUNT })
    expect(NOT_AN_ADMIN_ACCOUNT).toMatch(/not an admin account/)
  })

  it('refuses an admin answer that names no account, and a session it cannot read', async () => {
    state.candidate = { status: 'admin', source: 'app_session', user: {} }
    expect(await resolveDemoAdminActor({})).toEqual({ ok: false, say: NO_ACCOUNT_SIGNED_IN })
    state.candidate = { status: 'admin', source: 'app_session', user: { id: 'usr-owner' } }
    state.candidateThrows = true
    expect(await resolveDemoAdminActor({})).toEqual({ ok: false, say: NO_ACCOUNT_SIGNED_IN })
  })

  it('never says "admin password": the old message named the wrong thing', async () => {
    for (const say of [NO_ACCOUNT_SIGNED_IN, NOT_AN_ADMIN_ACCOUNT]) {
      expect(say).not.toMatch(/admin password/i)
      expect(say).toMatch(/^Your admin sign-in worked/)
    }
  })
})

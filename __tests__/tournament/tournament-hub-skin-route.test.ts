// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

/**
 * PATCH /api/tournament/[id]/settings/update — the hub's skin.
 *
 * Same rule as a league's own settings: picking a skin is AF Commissioner, going back to Standard is always
 * free (so a lapsed plan can still turn one off), and the check is on the server.
 */
const h = vi.hoisted(() => ({
  userId: 'boss' as string | null,
  hasPlan: true,
  hubSettings: {} as Record<string, unknown>,
  plan: vi.fn(),
  update: vi.fn(async (_args: { where: unknown; data: Record<string, unknown> }) => ({})),
}))

vi.mock('next-auth', () => ({ getServerSession: async () => (h.userId ? { user: { id: h.userId } } : null) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/tournament-mode/TournamentAuditService', () => ({ logTournamentAudit: async () => undefined }))
vi.mock('@/lib/entitlements/afCommissionerPlan', () => ({ hasAfCommissionerPlan: h.plan }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    legacyTournament: {
      findUnique: async () => ({
        creatorId: 'boss',
        name: 'Open',
        settings: { faabBudgetDefault: 100 },
        hubSettings: h.hubSettings,
        status: 'active',
      }),
      update: h.update,
    },
  },
}))

import { PATCH } from '@/app/api/tournament/[tournamentId]/settings/update/route'

const save = async (body: unknown) => {
  const res = await PATCH(new NextRequest('http://localhost/x', { method: 'PATCH', body: JSON.stringify(body) }), {
    params: Promise.resolve({ tournamentId: 't1' }),
  })
  return { status: res.status, body: await res.json() }
}
const saved = () => h.update.mock.calls[0]?.[0].data

beforeEach(() => {
  h.userId = 'boss'
  h.hasPlan = true
  h.hubSettings = { description: 'Friends only' }
  h.update.mockClear()
  h.plan.mockReset()
  h.plan.mockImplementation(async () => h.hasPlan)
})

describe('tournament hub skin', () => {
  it('saves a pick beside the other hub settings and leaves the tournament settings alone', async () => {
    expect(await save({ leagueSkin: 'cyberpunk' })).toMatchObject({ status: 200, body: { changed: ['leagueSkin'] } })
    expect(saved()).toEqual({ hubSettings: { description: 'Friends only', af_league_skin: 'cyberpunk' } })
  })

  it('refuses a pick without AF Commissioner, and writes nothing', async () => {
    h.hasPlan = false
    expect(await save({ leagueSkin: 'cyberpunk' })).toMatchObject({
      status: 403,
      body: { code: 'LEAGUE_SKIN_REQUIRES_AF_COMMISSIONER' },
    })
    expect(h.update).not.toHaveBeenCalled()
  })

  it('going back to Standard is free, and removes the key', async () => {
    h.hasPlan = false
    h.hubSettings = { description: 'Friends only', af_league_skin: 'cyberpunk' }
    expect((await save({ leagueSkin: 'standard' })).status).toBe(200)
    expect(saved()).toEqual({ hubSettings: { description: 'Friends only' } })
    expect(h.plan).not.toHaveBeenCalled()
  })

  it('re-saving the skin that is already on is not a new pick', async () => {
    h.hasPlan = false
    h.hubSettings = { af_league_skin: 'retro-arcade' }
    expect(await save({ leagueSkin: 'retro-arcade' })).toMatchObject({ status: 200, body: { changed: [] } })
    expect(h.update).not.toHaveBeenCalled()
  })

  it('refuses a skin that does not exist, for everyone', async () => {
    expect((await save({ leagueSkin: 'hot-pink' })).status).toBe(400)
    expect(h.update).not.toHaveBeenCalled()
  })

  it('refuses anyone who is not the commissioner', async () => {
    h.userId = 'someone-else'
    expect((await save({ leagueSkin: 'cyberpunk' })).status).toBe(403)
    h.userId = null
    expect((await save({ leagueSkin: 'cyberpunk' })).status).toBe(401)
    expect(h.update).not.toHaveBeenCalled()
  })
})

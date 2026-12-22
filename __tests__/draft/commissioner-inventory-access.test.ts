// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

const auth = vi.hoisted(() => ({
  session: vi.fn(), access: vi.fn(), mirrored: vi.fn(), tournament: vi.fn(), inventory: vi.fn(),
}))
vi.mock('next-auth', () => ({ getServerSession: auth.session }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/league/commissionerAccess', () => ({ commissionerAccessResponse: auth.access }))
vi.mock('@/lib/draft-room/commissionerDraftActions', () => ({ refuseIfSleeperMirrored: auth.mirrored }))
vi.mock('@/lib/tournament/seasonDraftMutationGate', () => ({ isSeasonTournamentDraft: auth.tournament }))
vi.mock('@/lib/live-draft-engine/commissionerInventory', () => ({
  commissionerInventory: auth.inventory, InventoryConflict: class extends Error {},
}))

import { GET, PUT } from '@/app/api/leagues/[leagueId]/draft/inventory/route'

const context = { params: Promise.resolve({ leagueId: 'league' }) }
const save = { sessionId: 'draft', version: 2, copies: 2, selections: [] }
const request = () => new Request('http://localhost/api/leagues/league/draft/inventory', { method: 'PUT', body: JSON.stringify(save) })

beforeEach(() => {
  vi.clearAllMocks()
  auth.session.mockResolvedValue({ user: { id: 'actor' } })
  auth.access.mockResolvedValue(null)
  auth.mirrored.mockResolvedValue(null)
  auth.tournament.mockResolvedValue(false)
  auth.inventory.mockResolvedValue({ ...save, version: 3 })
})

describe('commissioner inventory access', () => {
  for (const handler of [GET, PUT]) {
    it(handler.name + ' protects inventory from anonymous and unauthorized users', async () => {
      auth.session.mockResolvedValueOnce(null)
      expect((await handler(request(), context)).status).toBe(401)
      auth.access.mockResolvedValueOnce(new Response(null, { status: 403 }))
      expect((await handler(request(), context)).status).toBe(403)
      expect(auth.access).toHaveBeenCalledWith('league', 'actor', 'league')
      expect(auth.inventory).not.toHaveBeenCalled()
    })
    it(handler.name + ' refuses mirrored and tournament boards', async () => {
      auth.mirrored.mockResolvedValueOnce(new Response(null, { status: 409 }))
      expect((await handler(request(), context)).status).toBe(409)
      auth.tournament.mockResolvedValueOnce(true)
      expect((await handler(request(), context)).status).toBe(409)
      expect(auth.inventory).not.toHaveBeenCalled()
    })
  }
  it('binds the change to the session actor and reports serialization conflicts', async () => {
    expect((await PUT(request(), context)).status).toBe(200)
    expect(auth.inventory).toHaveBeenCalledWith('league', 'actor', save)
    auth.inventory.mockRejectedValueOnce({ code: 'P2034' })
    expect((await PUT(request(), context)).status).toBe(409)
    expect((await GET(request(), context)).headers.get('Cache-Control')).toContain('no-store')
  })
})

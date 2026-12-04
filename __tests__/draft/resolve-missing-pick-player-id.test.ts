/**
 * 🛑 A DRAFT PICK SAVED WITH NO PLAYER ID SCORES ZERO ALL SEASON.
 *
 * Seen in a live NFL draft, 2026-11-19: two autopicks (Kenneth Walker III at 16, Caleb Williams at 17)
 * carried a name, position and team but no id. At draft finish such a pick got an id made from its
 * name, which no stat row is filed under. The registry rows below are the shapes production held.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/prisma', () => ({ prisma: {} }))

import { pickRegistryId, resolveMissingNflPickPlayerId } from '@/lib/draft/resolveMissingPickPlayerId'

const row = (sleeperId: string | null, name: string, position: string | null, team: string | null) => ({ sleeperId, name, position, team })

describe('pickRegistryId', () => {
  it('the same player listed by three sources is one id', () => {
    const rows = [row('11560', 'Caleb Williams', 'QB', 'Chicago Bears'), row('11560', 'Caleb Williams', 'QB', 'Chicago Bears'), row('11560', 'Caleb Williams', 'QB', 'Chicago Bears')]
    expect(pickRegistryId({ playerName: 'Caleb Williams', position: 'QB' }, rows)).toBe('11560')
  })
  it('a suffix on either side still matches, and a retired namesake with no team loses to the active one', () => {
    const rows = [row('4634', 'Kenneth Walker', 'RB', ''), row('8151', 'Kenneth Walker III', 'RB', 'Kansas City Chiefs'), row('8151', 'Kenneth Walker', 'RB', 'Kansas City Chiefs')]
    expect(pickRegistryId({ playerName: 'Kenneth Walker III', position: 'RB' }, rows)).toBe('8151')
  })
  it('position separates namesakes', () => {
    const rows = [row('1', 'Josh Allen', 'QB', 'Buffalo Bills'), row('2', 'Josh Allen', 'LB', 'Jacksonville Jaguars')]
    expect(pickRegistryId({ playerName: 'Josh Allen', position: 'QB' }, rows)).toBe('1')
  })
  it('🛑 two active namesakes at one position resolve to nothing, never a guess', () => {
    const rows = [row('1', 'Mike Williams', 'WR', 'Team A'), row('2', 'Mike Williams', 'WR', 'Team B')]
    expect(pickRegistryId({ playerName: 'Mike Williams', position: 'WR' }, rows)).toBeNull()
  })
  it('a different name, or a row with no id, is never used', () => {
    expect(pickRegistryId({ playerName: 'Caleb Williams', position: 'QB' }, [row('9', 'Caleb Williamson', 'QB', 'X'), row(null, 'Caleb Williams', 'QB', 'X')])).toBeNull()
  })
})

describe('resolveMissingNflPickPlayerId', () => {
  const db = { sportsPlayer: { findMany: vi.fn(async () => [row('11560', 'Caleb Williams', 'QB', 'Chicago Bears')]) } }
  it('fills the id for an NFL pick that has none', async () => {
    expect(await resolveMissingNflPickPlayerId({ sport: 'NFL', playerName: 'Caleb Williams', position: 'QB' }, db)).toBe('11560')
  })
  it('leaves a pick that already has an id, a skipped pick, and college football alone', async () => {
    db.sportsPlayer.findMany.mockClear()
    expect(await resolveMissingNflPickPlayerId({ sport: 'NFL', playerName: 'Caleb Williams', position: 'QB', playerId: '11560' }, db)).toBeNull()
    expect(await resolveMissingNflPickPlayerId({ sport: 'NFL', playerName: '(Skipped)', position: 'SKIP' }, db)).toBeNull()
    // NCAAF's pool mixes CFBD and Rolling Insights ids: no single answer to give.
    expect(await resolveMissingNflPickPlayerId({ sport: 'NCAAF', playerName: 'Caleb Williams', position: 'QB' }, db)).toBeNull()
    expect(db.sportsPlayer.findMany).not.toHaveBeenCalled()
  })

  /*
   * 2026-11-29, production: Jayson Tatum, Anthony Edwards and Jaylen Brown were autopicked without an id in an
   * NBA redraft league (2026-10-27) and sat on a roster under made-up ids. NBA rosters and stats share Rolling
   * Insights ids — the registry rows below are production's.
   */
  it('fills an NBA pick with the Rolling Insights id, and never the Sleeper or TheSportsDB one', async () => {
    const nba = { sportsPlayer: { findMany: vi.fn(async (args: any) => {
      expect(args.where).toMatchObject({ sport: 'NBA', source: 'rolling_insights' })
      return [{ externalId: '651', name: 'Jayson Tatum', position: 'SF', team: 'Boston Celtics' }]
    }) } }
    expect(await resolveMissingNflPickPlayerId({ sport: 'NBA', playerName: 'Jayson Tatum', position: 'SF' }, nba as any)).toBe('651')
  })

  it.each(['NHL', 'MLB', 'NCAAB', 'SOCCER'])('%s reads its Rolling Insights registry too', async (sport) => {
    const reader = { sportsPlayer: { findMany: vi.fn(async (args: any) => (args.where.source === 'rolling_insights' && args.where.sport === sport ? [{ externalId: '77', name: 'Some Player', position: 'C', team: 'X' }] : [])) } }
    expect(await resolveMissingNflPickPlayerId({ sport, playerName: 'Some Player', position: 'C' }, reader as any)).toBe('77')
  })

  it('two Rolling Insights namesakes at one position resolve to nothing', async () => {
    const reader = { sportsPlayer: { findMany: vi.fn(async () => [
      { externalId: '1', name: 'Jalen Johnson', position: 'F', team: 'Atlanta Hawks' },
      { externalId: '2', name: 'Jalen Johnson', position: 'F', team: 'Duke' },
    ]) } }
    expect(await resolveMissingNflPickPlayerId({ sport: 'NCAAB', playerName: 'Jalen Johnson', position: 'F' }, reader as any)).toBeNull()
  })
  it('a failed lookup resolves to nothing', async () => {
    expect(await resolveMissingNflPickPlayerId({ sport: 'NFL', playerName: 'Caleb Williams', position: 'QB' }, { sportsPlayer: { findMany: async () => { throw new Error('down') } } })).toBeNull()
  })
})

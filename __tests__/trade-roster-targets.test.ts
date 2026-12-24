import { describe, expect, it } from 'vitest'
import { availableRosterTargets } from '@/lib/trade-value-console/rosterTargets'

describe('the players you could still ask the other team for', () => {
  it('excludes both the selected Yahoo identity and its verified Sleeper alias without conflating equal numeric IDs', () => {
    const targets = [
      { id: 'selected-yahoo', name: 'Same Name', position: 'LB', marketValue: 300, providerIdentity: { provider: 'yahoo' as const, id: '42' } },
      { id: 'same-canonical', name: 'Same Name', position: 'LB', marketValue: 300, providerIdentity: { provider: 'sleeper' as const, id: '999' } },
      { id: 'distinct-sleeper', name: 'Same Name', position: 'DB', marketValue: 300, providerIdentity: { provider: 'sleeper' as const, id: '42' } },
    ]
    expect(availableRosterTargets({ targets,
      selected: [{ kind: 'player', name: 'Same Name', providerIdentity: { provider: 'yahoo', id: '42' } }],
      selectedProviderIds: [{ provider: 'sleeper', id: '999' }],
    }).map(t => t.id)).toEqual(['distinct-sleeper'])
  })
  it('keeps the visible target list free of selected players without dropping distinct same-name players', () => {
    const targets = ['42', '43', '44'].map(id => ({ id, name: 'Same Name', position: 'LB', marketValue: id === '44' ? 0 : 300,
      providerIdentity: { provider: 'sleeper' as const, id } }))
    expect(availableRosterTargets({ targets: [...targets, targets[1]],
      selected: [{ kind: 'player', name: 'Same Name', playerId: 'NFL:42' }],
      selectedProviderIds: [{ provider: 'sleeper', id: '42' }],
    }).map(t => t.id)).toEqual(['43'])
    expect(availableRosterTargets({ targets, selected: [{ kind: 'player', name: 'Same Name' }] })).toEqual([])
  })
  it('leaves out a player with no price', () => {
    const targets = [{ id: 'a', name: 'Priced', position: 'WR', marketValue: 300 }, { id: 'b', name: 'Unpriced', position: 'WR', marketValue: 0 }]
    expect(availableRosterTargets({ targets, selected: [] }).map(t => t.id)).toEqual(['a'])
  })
})

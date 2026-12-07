import { render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DraftBoard } from '@/app/draft/components/DraftBoard'
import { DraftResultsView } from '@/app/draft/components/DraftResultsView'
import { DraftPlayerModal } from '@/app/draft/components/DraftPlayerModal'
import { QueuePanel } from '@/app/draft/components/QueuePanel'
import { RosterPanel } from '@/app/draft/components/RosterPanel'
import type { DraftPickRecord, DraftPlayerRow, DraftStatePayload } from '@/app/draft/types'

const { boardProps } = vi.hoisted(() => ({ boardProps: vi.fn() }))
vi.mock('@/components/app/draft-room/DraftBoardPreview', () => ({
  DraftBoardPreview: (props: unknown) => {
    boardProps(props)
    return null
  },
}))
vi.mock('@/components/i18n/LanguageProviderClient', () => ({ useLanguage: () => ({ t: (key: string) => key }) }))
vi.mock('@/components/app/draft-room/PlayerAvatar', () => ({
  PlayerAvatar: ({ headshotUrl, teamLogoUrl, position, sport }: Record<string, string>) => (
    <span data-testid="avatar" data-headshot={headshotUrl} data-crest={teamLogoUrl}
      data-position-code={position} data-sport={sport} />
  ),
}))

const portrait = 'https://a.espncdn.com/i/headshots/soccer/players/full/42.png'
const crest = 'https://a.espncdn.com/i/teamlogos/soccer/500/359.png'
const defender: DraftPlayerRow = {
  id: '42', name: 'Sample Defender', position: 'DEF', team: 'ARS', adp: 14, bye: null, keyStat: '', proj: null,
  imageUrl: portrait, teamLogoUrl: crest, statSeason: '2026', display: { stats: { cleanSheets: 5, goals: 0 } },
}
const pick: DraftPickRecord = {
  id: 'pick1', round: 1, pickNumber: 1, overallPick: 1, originalOwnerId: '1', currentOwnerId: '1',
  playerId: defender.id, playerName: defender.name, position: defender.position, team: defender.team,
  isTraded: false, autopicked: false, timestamp: '',
}
const pool = { [defender.id]: defender }
afterEach(() => vi.unstubAllGlobals())

function expectDefenderAvatar() {
  const avatar = screen.getByTestId('avatar')
  expect(avatar).toHaveAttribute('data-sport', 'SOCCER')
  expect(avatar).toHaveAttribute('data-position-code', 'DEF')
  expect(avatar).toHaveAttribute('data-headshot', portrait)
  expect(avatar).toHaveAttribute('data-crest', crest)
}

describe('legacy mock draft presentation', () => {
  it('feeds the room sport and drafted-player media to the board tile', () => {
    render(<DraftBoard numTeams={2} numRounds={1} pickOrder={[]} picks={[pick]}
      currentOverall={2} sport="SOCCER" playersById={pool} />)
    expect(boardProps).toHaveBeenCalledWith(expect.objectContaining({
      sport: 'SOCCER',
      poolPlayerById: {
        [defender.id]: expect.objectContaining({
          display: expect.objectContaining({ assets: expect.objectContaining({ headshotUrl: portrait, teamLogoUrl: crest }) }),
        }),
      },
    }))
  })

  it('reloads completed mock results with the room sport and drafted-player media', async () => {
    const state: DraftStatePayload = {
      id: 'mock-session', mode: 'mock', status: 'complete', currentPick: 2, currentRound: 1, currentTeamIndex: 0,
      timerEndsAt: null, timerPaused: false, pickOrder: [], leagueId: null, roomId: 'mock-room',
      numTeams: 1, numRounds: 1, timerSeconds: 60, updatedAt: '',
    }
    const fetchPlayers = vi.fn(async () => Response.json({ players: [defender] }))
    vi.stubGlobal('fetch', fetchPlayers)
    render(<DraftResultsView state={state} picks={[pick]} sessionId={state.id}
      sport="SOCCER" playersById={{}} mockDraftId="mock-room" />)
    await waitFor(() => expect(boardProps).toHaveBeenLastCalledWith(expect.objectContaining({
      sport: 'SOCCER',
      poolPlayerById: {
        [defender.id]: expect.objectContaining({
          display: expect.objectContaining({ assets: expect.objectContaining({ headshotUrl: portrait, teamLogoUrl: crest }) }),
        }),
      },
    })))
    expect(fetchPlayers).toHaveBeenCalledWith('/api/draft/players?sport=SOCCER&mockDraftId=mock-room', expect.anything())
  })

  it('shows the cached portrait, crest and recorded stats in the queue', () => {
    render(<QueuePanel queue={[defender]} sport="SOCCER" onQueueChange={vi.fn()} />)
    expectDefenderAvatar()
    expect(screen.getByText('CS 5 · G 0')).toBeInTheDocument()
  })

  it('shows the real drafted position and recorded stats on the mock roster', () => {
    render(<RosterPanel myPicks={[pick]} sport="SOCCER" playersById={pool} />)
    expectDefenderAvatar()
    expect(screen.getByText('CS 5 · G 0')).toBeInTheDocument()
    expect(screen.queryByText(/^QB$/)).not.toBeInTheDocument()
  })

  it('uses the same media in details and reveals recorded season stats', () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})))
    render(<DraftPlayerModal open playerId={defender.id} player={defender} sport="SOCCER" onClose={vi.fn()} />)
    expectDefenderAvatar()
    expect(screen.getByText('Season stats · 2026')).toBeInTheDocument()
    expect(screen.getByText('CS')).toBeInTheDocument()
  })
})

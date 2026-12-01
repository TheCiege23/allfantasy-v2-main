/**
 * Launch-gate style checks for draft board chrome — avoids brittle RTL coupling.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = resolve(__dirname, '..', '..')

describe('draft board layout — snake/linear single header row', () => {
  it('DraftRoomPageClient: no team strip above any board; the board headers carry the managers', () => {
    const src = readFileSync(
      resolve(root, 'components/app/draft-room/DraftRoomPageClient.tsx'),
      'utf8',
    )
    // Snake and linear dropped it first (their sticky header has the managers). Auction followed on
    // 2026-12-01: its column headers now show money left, max bid and who is nominating, and the strip
    // only took the board's height ("the full draft board doesn't show").
    expect(src).not.toMatch(/<DraftTeamStrip\b/)
    const board = readFileSync(resolve(root, 'components/app/draft-room/DraftBoard.tsx'), 'utf8')
    expect(board).toContain('auction-board-team-money')
    expect(board).toContain('auction-board-nominating')
  })

  it('DraftBoard team header carries what the strip showed for snake/linear', () => {
    const src = readFileSync(resolve(root, 'components/app/draft-room/DraftBoard.tsx'), 'utf8')
    expect(src).toContain('teamMetaByRoster')
    expect(src).toContain('meta?.avatarUrl')
    expect(src).toContain('draft-board-team-header-orphan-')
  })

  it('DraftBoard retains sticky team header for column alignment', () => {
    const src = readFileSync(resolve(root, 'components/app/draft-room/DraftBoard.tsx'), 'utf8')
    expect(src).toContain('draft-board-team-header')
    expect(src).toContain('sticky')
  })
})

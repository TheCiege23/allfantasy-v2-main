import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { DraftBoardPreview } from '@/components/app/draft-room/DraftBoardPreview'
import { DraftRoundOneAnnouncementOverlay } from '@/components/app/draft-room/DraftRoundOneAnnouncementOverlay'
import { positionTintHex } from '@/lib/draft-room/positionTint'
import type { DraftPickSnapshot } from '@/lib/live-draft-engine/types'

const teams = [{id:'a', slot:1, name:'Alex Reed'}, {id:'b',slot:2,name:'Jordan Hall'}]
const pick: DraftPickSnapshot = {
  id:'p', overall:1, round:1, slot:1, rosterId:'a', displayName:'Alex Reed',
  playerName:'Jamie Bell', position:'C', team:'NY', playerId:'01', byeWeek:null,
  tradedPickMeta:null, source:'user', pickLabel:'1.01',createdAt:'',
}

describe('Universal draft view', () => {
  it.each(['NFL','NBA','NHL','MLB','NCAAF','NCAAB','SOCCER'])('shares the board for %s', sport => {
    const props = {sport, teams, teamCount:2, rounds:2, picks:[pick], currentOverall:2,
      room:{id:'shared',manager:'Jordan Hall',mine:true}}
    const view = render(<DraftBoardPreview {...props} draftType="snake"/>)
    expect(screen.getByTestId('draft-board')).toHaveAttribute('data-draft-view','option-a')
    expect(screen.getByTestId('draft-board-team-header-slot-2')).toHaveAttribute('data-turn','true')
    expect(screen.getByText('Your pick')).toBeInTheDocument()
    expect(screen.queryByTestId('draft-round-one-announcement')).toBeNull()
    view.rerender(<DraftBoardPreview {...props} draftType="linear"/>)
    expect(screen.getByTestId('draft-board')).toHaveAttribute('data-draft-format','linear')
    view.rerender(<DraftBoardPreview {...props} draftType="auction"/>)
    expect(screen.queryByText('Your pick')).toBeNull()
    expect(screen.getByTestId('draft-board')).toHaveAttribute('data-draft-format','auction')
  })

  it('announces a new shared mock pick once and skips historical picks', () => {
    const props = {sport:'NBA', teams, teamCount:2, rounds:2,room:{id:'shared',mine:false}}
    const view = render(<DraftBoardPreview {...props} picks={[]} currentOverall={1}/>)
    view.rerender(<DraftBoardPreview {...props} picks={[pick]} currentOverall={2}/>)
    expect(screen.getByTestId('draft-round-one-announcement')).toHaveAttribute('data-variant','toast')
    fireEvent.click(screen.getByTestId('draft-round-one-announcement-skip'))
    view.rerender(<DraftBoardPreview {...props} picks={[pick]} currentOverall={2}/>)
    expect(screen.queryByTestId('draft-round-one-announcement')).toBeNull()
  })

  it.each(['MLB','NHL','NBA'])('colors the first-round popup from the %s board palette', sport => {
    const dismiss = vi.fn()
    render(<DraftRoundOneAnnouncementOverlay sportLabel={sport} onDismissFront={dismiss}
      queue={[{id:'p',pick,headshotUrl:null,teamLogoUrl:null}]}/>)
    expect(screen.getByTestId('draft-round-one-card')).toHaveAttribute('data-pick', '1.01')
    expect(screen.getByRole('dialog')).toHaveTextContent('Jamie Bell')
    expect(screen.getByText('C')).toHaveStyle({backgroundColor:positionTintHex('C',sport)!})
    fireEvent.keyDown(window,{key:'Escape'})
    expect(dismiss).toHaveBeenCalledOnce()
  })
})

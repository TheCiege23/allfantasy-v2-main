import { it, expect, vi } from 'vitest'
import { nativeBoard, validateFinalBoard } from '@/lib/live-draft-engine/validateFinalBoard'
import { preparationText } from '@/components/app/draft-room/DraftPreparation'

vi.mock('@/components/i18n/LanguageProviderClient', () => ({ useOptionalLanguage: () => ({ language: 'en' }) }))
const seats = ['A','B']
function board(type = 'snake') {
  return {
    id: 'd', sessionKind: 'live', sleeperDraftId: null, draftType: type, teamCount: 2, rounds: 2,
    thirdRoundReversal: false, slotOrder: seats.map((rosterId,i) => ({ rosterId, slot: i + 1 })),
    auctionBudgets: { A: 13, B: 13 }, auctionBudgetPerTeam: 23,
    picks: (type === 'snake' ? [1,2,2,1] : [1,2,1,2]).map((slot,i) => ({
      sessionId: 'd', overall: i+1, round: i<2?1:2, slot, rosterId: seats[slot-1], source: 'user',
      playerId: String(i), playerName: 'P'+i, position: 'G', amount: 5,
    })),
  } as unknown as Parameters<typeof validateFinalBoard>[0]
}

it.each(['snake','linear','auction'])('accepts %s', type => expect(validateFinalBoard(board(type), seats)).toEqual(seats))
it.each(['NFL','NBA','NHL','MLB','NCAAF','NCAAB','SOCCER'])('%s board uses persisted order', sport => {
  const s = board()
  s.sportType = sport
  expect(validateFinalBoard(s,seats)).toEqual(seats)
})
it.each(['rookie','supplemental','startup'])('accepts ordered %s boards', label => {
  const s = board()
  s.draftModeLabel = label
  expect(validateFinalBoard(s,seats)).toEqual(seats)
})
it.each([
  { playerId: null }, { playerId: '1' }, { overall: 2 }, { overall: 0 }, { slot: 2 }, { round: 2 },
  { pickMetadata: { pickEditorEmpty: true } }, { rosterId: 'B' }, { rosterId: 'other' },
  { originalRosterId: 'B' }, { sessionId: 'other' }, { source: 'keeper' }, { position: 'SKIP' }, { playerName: '' },
])('blocks corrupt pick %j', patch => {
  const s = board()
  Object.assign(s.picks[0],patch)
  expect(() => validateFinalBoard(s,seats)).toThrow()
})
it('rejects missing destination', () => expect(() => validateFinalBoard(board(),['A'])).toThrow('membership'))
it('rejects missing last pick', () => {
  const s=board()
  s.picks.pop()
  expect(() => validateFinalBoard(s,seats)).toThrow('inventory')
})
it('accepts authorized skip but never a cleared skip', () => {
  const s=board()
  Object.assign(s.picks[0],{position:'SKIP',playerName:'(Skipped)',playerId:null,source:'auto'})
  expect(validateFinalBoard(s,seats)).toEqual(seats)
  s.picks[0].pickMetadata={pickEditorEmpty:true}
  expect(() => validateFinalBoard(s,seats)).toThrow()
})
it('honors the traded owner', () => {
  const s=board()
  s.tradedPicks=[{round:1,originalRosterId:'A',newRosterId:'B'}]
  expect(() => validateFinalBoard(s,seats)).toThrow('ownership')
  s.picks[0].rosterId='B'
  expect(validateFinalBoard(s,seats)).toEqual(seats)
})
it('charges the keeper round exactly once', () => {
  const s=board()
  s.keeperSelections=[{roundCost:2,rosterId:'A',playerId:'3'}]
  expect(() => validateFinalBoard(s,seats)).toThrow('keeper')
  s.picks[3].source='keeper'
  expect(validateFinalBoard(s,seats)).toEqual(seats)
})
it.each([{currentBid:1},{currentNomination:{}},{currentBidderRosterId:'A'}])('blocks outstanding auction %j', state => {
  const s=board('auction')
  s.auctionState=state
  expect(() => validateFinalBoard(s,seats)).toThrow('open_bid')
})
it('checks budget and price', () => {
  const s=board('auction')
  s.picks[0].amount=6
  expect(() => validateFinalBoard(s,seats)).toThrow('budget')
  s.picks[0].amount=0
  expect(() => validateFinalBoard(s,seats)).toThrow('price')
})
it('excludes mock and mirrored boards', () => {
  expect(nativeBoard({sessionKind:'mock',sleeperDraftId:null})).toBe(false)
  expect(nativeBoard({sessionKind:'live',sleeperDraftId:'external'})).toBe(false)
})
it.each(['ready','blocked','retry','processing'])('localizes %s', state => {
  const job={state,step:'season',graded:false}
  expect(preparationText(job,true)).not.toEqual(preparationText(job,false))
  expect(preparationText(job,false).includes('ready')).toBe(state==='ready')
})

it('accepts documented commissioner and forfeiture markers', () => {
  const s = board()
  Object.assign(s.picks[0], { source:'commissioner', position:'SKIP', playerName:'(Skipped)', playerId:null })
  Object.assign(s.picks[1], { source:'commissioner', position:'SKIP', playerName:'Forfeit', pickMetadata:{forfeited:true}, playerId:null })
  expect(validateFinalBoard(s,seats)).toEqual(seats)
})

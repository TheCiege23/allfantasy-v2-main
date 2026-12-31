import { it, expect } from 'vitest'
import { reviewRounds, type PickReview } from '@/lib/rookie-order/pickReview'

const review:PickReview={
  teams:['a','b','c','d'].map(id=>({id,name:id,pending:['c','d'].includes(id)})),
  rounds:4,format:'linear',trades:[{round:2,original:'c',owner:'a'}],
  finalists:['c','d'],baseline:['b','a','c','d'],
}
it('applies a trade only in its round and moves it with the finalist',()=>{
  const first=reviewRounds(review,'c')
  expect(first.picks.map(round=>round[3].owner?.id)).toEqual(['c','a','c','c'])
  expect(first.picks[1][3]).toMatchObject({label:'2.04',traded:true,previous:3,pending:true})
  expect(reviewRounds(review,'d').picks[1][2].owner?.id).toBe('a')
  expect(reviewRounds(review).picks[0][0].previous).toBe(2)
  expect(review.teams.map(t=>t.id)).toEqual(['a','b','c','d'])
})
it('reverses even rounds only in snake and never guesses an unmapped trade',()=>{
  expect(reviewRounds({...review,format:'snake'}).picks[1][1]).toMatchObject({owner:{id:'a'},label:'2.02'})
  expect(reviewRounds({...review,trades:[{original:'z',owner:'a',round:1}]}).known).toBe(false)
  expect(reviewRounds({...review,trades:null}).known).toBe(false)
})

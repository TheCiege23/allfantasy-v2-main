'use client'
import { useEffect, useState } from 'react'
import { RookiePickReview } from './RookiePickReview'
import type { PickReview } from '@/lib/rookie-order/pickReview'

export default function MemberRookiePicks({leagueId}:{leagueId:string}) {
  const [review,setReview] = useState<PickReview|null>()
  useEffect(()=>{
    const controller = new AbortController()
    setReview(undefined)
    fetch('/api/leagues/'+encodeURIComponent(leagueId)+'/rookie-picks',{signal:controller.signal,cache:'no-store'})
      .then(r=>r.ok?r.json():null).then(data=>{if(!controller.signal.aborted)setReview(data)})
      .catch(()=>{if(!controller.signal.aborted)setReview(null)})
    return ()=>controller.abort()
  },[leagueId])
  if (!review) return <p>{review===undefined?'Loading picks…':'No automatic projection available. Check the commissioner’s draft order.'}</p>
  return <RookiePickReview review={review} />
}

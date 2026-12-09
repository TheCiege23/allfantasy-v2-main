'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { getAppIntlLocale } from '@/lib/i18n/appLocale'
import { boardFromImportedView, boardFromNativeSummary, type NativeBoardSummary, type SurvivalBoard } from '@/lib/guillotine/survivalBoardModel'

type Field = { inPlay: number; eliminated: number }

export function CommissionerElimination({ leagueId, format, native, field }: {
  leagueId: string
  format: string
  native: boolean
  field?: Field | null
}) {
  const guillotine = format === 'guillotine' || format === 'survivor_guillotine'
  const [board, setBoard] = useState<SurvivalBoard | null>()
  const id = encodeURIComponent(leagueId)
  useEffect(() => {
    if (!guillotine) return
    const request = new AbortController()
    const path = native ? 'summary' : 'imported'
    void fetch('/api/leagues/' + id + '/guillotine/' + path + '?outlook=1', { signal: request.signal, cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) throw new Error('Could not read the cut line')
        if (native) return boardFromNativeSummary(await response.json() as NativeBoardSummary)
        const data = await response.json() as { view: Parameters<typeof boardFromImportedView>[0]; myRosterId?: string | null; outlook?: Parameters<typeof boardFromImportedView>[2] }
        return boardFromImportedView(data.view, data.myRosterId, data.outlook)
      })
      .then((value) => { if (!request.signal.aborted) setBoard(value) })
      .catch(() => { if (!request.signal.aborted) setBoard(null) })
    return () => request.abort()
  }, [id, guillotine, native])

  const rows = board?.choppingBlock
  const href = guillotine ? '/league/' + id + '?view=matchup'
    : format === 'survivor' && native ? '/survivor/' + id + '/commissioner'
    : '/league/' + id + '?view=standings'
  return <>
    <h3>{guillotine ? 'Cut line' : 'Elimination status'}</h3>
    {field && <p><strong>{field.inPlay} still in</strong> · {field.eliminated} eliminated</p>}
    {guillotine && rows?.length ? <>
      <p>{board?.choppingBlockBasis === 'projected' ? 'Projected finish' : 'Scores so far'} · {board?.roto ? 'Roto points' : 'Fantasy points'}</p>
      <ul className="af-ch-signal-list">{[...rows].reverse().slice(0, 3).map((row) => <li key={row.rosterId}>
        <strong>{row.name}</strong>
        <span>{row.onTheBlade ? 'In the cut zone · ' : ''}{row.value.toLocaleString(getAppIntlLocale(), { maximumFractionDigits: 1 })}</span>
      </li>)}</ul>
    </> : guillotine ? <p>{board === undefined ? 'Loading cut line…' : 'No current cut line is available.'}</p>
      : !field && <p>Verified elimination status is unavailable.</p>}
    <Link href={href}>{guillotine ? 'Open survival board' : 'View league standings'}</Link>
  </>
}

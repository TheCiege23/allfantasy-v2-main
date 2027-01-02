'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useMessages } from '@/components/i18n/useMessages'
import { commissionerSnapshotMessages } from '@/lib/core-app/messages/commissionerSnapshot'
import { getAppIntlLocale } from '@/lib/i18n/appLocale'
import { boardFromImportedView, boardFromNativeSummary, type NativeBoardSummary, type SurvivalBoard } from '@/lib/guillotine/survivalBoardModel'

type Field = { inPlay: number; eliminated: number }

export function CommissionerElimination({ leagueId, format, native, field }: {
  leagueId: string
  format: string
  native: boolean
  field?: Field | null
}) {
  const m = useMessages(commissionerSnapshotMessages)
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
    <h3>{guillotine ? m.cutLine : m.eliminationStatus}</h3>
    {field && <p><strong>{m.stillIn(field.inPlay)}</strong> · {m.eliminated(field.eliminated)}</p>}
    {guillotine && rows?.length ? <>
      <p>{board?.choppingBlockBasis === 'projected' ? m.projectedFinish : m.scoresSoFar} · {board?.roto ? m.rotoPoints : m.fantasyPoints}</p>
      <ul className="af-ch-signal-list">{[...rows].reverse().slice(0, 3).map((row) => <li key={row.rosterId}>
        <strong>{row.name}</strong>
        <span>{row.onTheBlade ? m.inCutZone + ' · ' : ''}{row.value.toLocaleString(getAppIntlLocale(), { maximumFractionDigits: 1 })}</span>
      </li>)}</ul>
    </> : guillotine ? <p>{board === undefined ? m.cutLoading : m.cutNone}</p>
      : !field && <p>{m.eliminationNone}</p>}
    <Link href={href}>{guillotine ? m.openSurvival : m.viewLeagueStandings}</Link>
  </>
}

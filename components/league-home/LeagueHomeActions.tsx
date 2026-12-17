'use client'

import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { ListOrdered, ShieldCheck, X } from 'lucide-react'
import type { HomeRookieOrder } from '@/lib/rookie-order/homeRookieOrder'
import './league-home-actions.css'

const LiveOrder = lazy(() => import('@/components/league-settings/LiveRookieOrderPanel').then(m => ({ default: m.LiveRookieOrderPanel })))
const SleeperBoard = lazy(() => import('@/components/core-app/commissioner/SleeperRookieBoard').then(m => ({ default: m.SleeperRookieBoard })))
const Operations = lazy(() => import('@/components/core-app/commissioner/HubOperations').then(m => ({ default: m.HubOperations })))

type Props = {
  leagueId: string
  name: string
  commissioner: boolean
  home?: boolean
  dynasty: boolean
  sleeperBoard: boolean
  order?: HomeRookieOrder | null
}

export function LeagueHomeActions({ leagueId, name, commissioner, home = true, dynasty, sleeperBoard, order }: Props) {
  const [panel, setPanel] = useState<'hub' | 'order' | null>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const title = panel === 'hub' ? 'Commissioner Hub' : 'Rookie Draft Order'
  const hub = '/core/commissioner?league=' + encodeURIComponent(leagueId)
  useEffect(() => {
    const node = dialog.current
    if (!panel || !node) return
    node.showModal()
    return () => node.close()
  }, [panel])

  const showOrder = home || dynasty
  if (!showOrder && !commissioner) return null

  return (
    <div className="league-home-actions" data-dynasty={dynasty}>
      {commissioner && <button type="button" aria-haspopup="dialog" onClick={() => setPanel('hub')}>
        <ShieldCheck aria-hidden size={20} /> Commissioner Hub
      </button>}
      {showOrder && <button type="button" aria-haspopup="dialog" onClick={() => setPanel('order')}>
        <ListOrdered aria-hidden size={20} /> Rookie Draft Order
      </button>}
      {panel && <dialog ref={dialog} aria-label={title} onClose={e => {
        if (!e.currentTarget.open) setPanel(null)
      }} onClick={e => {
        if (e.target === e.currentTarget) dialog.current?.close()
      }}>
        <div className="league-popup-head">
          <div><small>{name}</small><h2>{title}</h2></div>
          <button type="button" aria-label="Close" onClick={() => dialog.current?.close()}><X aria-hidden /></button>
        </div>
        <div className="league-popup-body">
          <Suspense fallback={<p role="status">Loading league tools…</p>}>
            {panel === 'hub' && commissioner ? <>
              <nav aria-label="Commissioner tools">
                <a href={hub}>Open full Commissioner Hub →</a>
                <a href={hub + '#ch-health'}>League health</a>
                <a href={hub + '#ch-members'}>Member activity</a>
                <a href={hub + '#ch-rules'}>League rules</a>
              </nav>
              <Operations leagueId={leagueId} panel="connected" />
              <Operations leagueId={leagueId} panel="integrity" />
            </> : <>
              {order && <section>
                <h3>{order.year} final order</h3>
                <ol>{order.slots.map(row => <li key={row.slot} value={row.slot}>{row.name}</li>)}</ol>
              </section>}
              {commissioner && dynasty ? (
                sleeperBoard ? <SleeperBoard id={leagueId} /> : <LiveOrder leagueId={leagueId} />
              ) : !order && <p>{dynasty
                ? 'The final rookie draft order hasn’t been saved yet. Check with your commissioner for the projected order.'
                : 'This league has no separate rookie draft order.'}</p>}
            </>}
          </Suspense>
        </div>
      </dialog>}
    </div>
  )
}

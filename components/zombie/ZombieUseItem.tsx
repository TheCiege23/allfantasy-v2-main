'use client'

import { ZombieArmory, type InvPayload } from './ZombieArmory'
import { zombieArt } from '@/lib/zombie/zombieArt'
import { type ComponentProps, useCallback, useEffect, useRef, useState } from 'react'
import { BetaItemControls } from '@/app/zombie/components/chimmy/BetaItemControls'
import { zombieItemArt } from '@/lib/zombie/zombie-visual-system'

type Inventory = ComponentProps<typeof BetaItemControls>['data'] & InvPayload

export function ZombieUseItem({ leagueId, onChange }: { leagueId: string; onChange: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [open, setOpen] = useState(false)
  const [inventory, setInventory] = useState<Inventory | null>(null)
  const [error, setError] = useState(false)
  const [revision, setRevision] = useState(0)
  const refresh = useCallback(() => setRevision(value => value + 1), [])
  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    fetch('/api/zombie/inventory?leagueId=' + encodeURIComponent(leagueId), { signal: controller.signal })
      .then(res => { if (!res.ok) throw new Error(); return res.json() })
      .then(data => { if (!controller.signal.aborted) { setInventory(data); setError(false) } })
      .catch(() => { if (!controller.signal.aborted) setError(true) })
    return () => controller.abort()
  }, [leagueId, open, revision])
  return <>
    <button type="button" aria-haspopup="dialog" className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-lime-200 px-4 font-bold text-lime-950 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-lime-200" onClick={() => {
      setInventory(null); setError(false); setOpen(true); dialog.current?.showModal()
    }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={zombieItemArt('serum', 64)} alt="" aria-hidden width={20} height={20} className="h-5 w-5" />Use item
    </button>
    <dialog ref={dialog} aria-label="Use item" onClose={() => setOpen(false)} className="m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-[38rem] overflow-auto rounded-2xl max-sm:mb-0 max-sm:w-full max-sm:max-w-none max-sm:rounded-b-none border border-lime-200/30 bg-[#111822] p-4 text-white backdrop:bg-black/75">
      <div className="mb-3 flex items-center justify-between gap-3"><h2 className="text-xl font-bold">Use item</h2><form method="dialog"><button className="min-h-11 rounded-lg border border-white/20 px-3">Close</button></form></div>
      {error ? <p role="alert">Could not load items. <button className="min-h-11 underline" onClick={refresh}>Retry</button></p>
      : !inventory ? <p role="status">Loading your items…</p>
      : inventory.hordeTakeoverWeek != null ? <div className="space-y-3">
        <img src={zombieArt('horde')} alt="" className="aspect-[3/2] w-full rounded-xl object-cover" />
        <p role="status">The Horde took over in {inventory.periodLabel ?? 'Week'} {inventory.hordeTakeoverWeek}. Regular matchups continue.</p>
      </div>
      : inventory.itemPolicy === 'beta_2025' ? <BetaItemControls leagueId={leagueId} data={inventory} onChange={() => { refresh(); onChange() }} />
      : <ZombieArmory leagueId={leagueId} embedded initialData={inventory} onChange={onChange} />}
    </dialog>
  </>
}

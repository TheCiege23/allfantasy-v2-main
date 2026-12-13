'use client'

import clsx from 'clsx'
import Image from 'next/image'
import { useRef } from 'react'
import { Crown, EyeOff, Sparkles } from 'lucide-react'
import { zombieIcon } from '@/lib/zombie/zombieArt'

export function ZombieWhispererCard({
  revealed,
  displayName,
  ambushesRemaining,
  hordeSize,
  selectionMode,
}: {
  revealed: boolean
  displayName?: string | null
  ambushesRemaining: number
  hordeSize: number
  selectionMode?: string | null
}) {
  const reveal = useRef<HTMLDialogElement>(null)
  const method = selectionMode === 'beta_2025_offer'
    ? 'Veterans received the first offers, then every other manager, in a draw held separately from the draft order.'
    : selectionMode === 'offer_random' ? 'Managers were offered the role one at a time, in a random draw held separately from the draft order.'
    : selectionMode === 'veteran_priority' ? 'Returning eligible managers had priority in the draw.'
    : selectionMode === 'random' ? 'The Whisperer was selected by a random draw.'
    : selectionMode === 'manual' ? 'The commissioner selected the Whisperer.'
    : 'The league records the Whisperer selection in its role history.'
  return (
    <div
      className={clsx(
        'relative overflow-hidden rounded-2xl border p-4 sm:p-5',
        'border-fuchsia-500/35 bg-gradient-to-br from-fuchsia-950/50 via-[#140818]/90 to-black/80',
        'shadow-[inset_0_1px_0_rgba(232,121,249,0.15),0_12px_40px_rgba(0,0,0,0.45)]',
      )}
    >
      <div
        className="pointer-events-none absolute -right-6 -top-6 h-28 w-28 rounded-full bg-fuchsia-500/15 blur-2xl"
        aria-hidden
      />
      <div className="relative flex items-start gap-3">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-fuchsia-400/35 bg-black/40 shadow-[0_0_18px_rgba(217,70,239,0.25)]">
          <Crown className="h-5 w-5 text-fuchsia-200" aria-hidden />
        </div>
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.22em] text-fuchsia-200/90">
            <Sparkles className="h-3.5 w-3.5" aria-hidden />
            Whisperer
          </p>
          {revealed && displayName ? (
            <>
              <p className="mt-2 truncate text-lg font-black tracking-tight text-white">{displayName ?? 'Unknown'}</p>
              <p className="mt-2 text-[13px] leading-snug text-white/65">
                Ambushes remaining: <span className="font-semibold text-fuchsia-100">{ambushesRemaining}</span>
                <span className="text-white/40"> · </span>
                Horde command: <span className="font-semibold text-lime-200/90">{hordeSize}</span>
              </p>
              <button type="button" className="mt-2 min-h-11 rounded-lg border border-fuchsia-300/40 px-3 text-sm font-semibold text-fuchsia-100 focus-visible:outline focus-visible:outline-fuchsia-300" onClick={() => reveal.current?.showModal()}>Meet the Whisperer</button>
              <dialog ref={reveal} aria-label="Meet the Whisperer" className="m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-[26rem] overflow-auto rounded-2xl border border-fuchsia-300/40 bg-[#160c20] p-5 text-white backdrop:bg-black/75">
                <div className="flex items-center gap-3">
                  <Image src={zombieIcon('whisperer', 256)} width={80} height={80} alt="" className="shrink-0 rounded-full" />
                  <div><p className="text-sm text-fuchsia-200">The Whisperer</p><h2 className="break-words text-xl font-bold">{displayName}</h2></div>
                </div>
                <p className="mt-3 text-sm leading-relaxed text-white/80">{method}</p>
                <p className="mt-2 text-sm text-white/80">Every other team began as a Survivor.</p>
                <form method="dialog" className="mt-4 flex justify-end"><button autoFocus className="min-h-11 rounded-lg bg-fuchsia-200 px-4 font-bold text-fuchsia-950">Close</button></form>
              </dialog>
            </>
          ) : (
            <>
              <p className="mt-3 flex items-center gap-2 text-[13px] font-medium text-white/72">
                <EyeOff className="h-4 w-4 text-white/45" aria-hidden />
                The Whisperer is hidden. Someone in this league is one.
              </p>
              <p className="mt-2 text-[12px] text-white/45">Watch matchups, items, and league chat for tells.</p>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

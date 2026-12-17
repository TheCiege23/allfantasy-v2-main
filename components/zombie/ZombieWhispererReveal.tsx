'use client'

import { useEffect, useRef } from 'react'
import Image from 'next/image'
import { zombieIcon } from '@/lib/zombie/zombieArt'
import { whispererMethod, type WhispererReveal } from '@/lib/zombie/whispererReveal'

/*
 * "The Whisperer is revealed": shown once per member after the draw, in a league that plays an open Whisperer
 * (lib/zombie/whispererReveal.ts decides who gets one; a secret league sends none). It names the Whisperer, says
 * how they were picked and what it means for you. Remembered in this browser; if storage is blocked it can show
 * again, which is the safe failure. The name uses the landing page's brush lettering.
 */
const SEEN_KEY = (leagueId: string) => `af_zombie_whisperer_seen_${leagueId}`

function seen(leagueId: string): string | null {
  try {
    return window.localStorage.getItem(SEEN_KEY(leagueId))
  } catch {
    return null
  }
}

export function ZombieWhispererReveal({
  leagueId,
  reveal,
  lossToWhispererInfects,
  es = false,
}: {
  leagueId: string
  reveal: WhispererReveal | null | undefined
  lossToWhispererInfects: boolean
  es?: boolean
}) {
  const dialog = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const el = dialog.current
    if (!el || !reveal || el.open || seen(leagueId) === reveal.key) return
    el.showModal?.()
  }, [leagueId, reveal])

  if (!reveal) return null
  const many = reveal.names.length > 1
  const remember = () => {
    try {
      window.localStorage.setItem(SEEN_KEY(leagueId), reveal.key)
    } catch {
      /* blocked storage: it may show again, never breaks */
    }
  }

  return (
    <dialog
      ref={dialog}
      onClose={remember}
      aria-labelledby="zombie-whisperer-reveal-title"
      data-testid="zombie-whisperer-reveal"
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-3xl border border-fuchsia-300/35 bg-[radial-gradient(120%_80%_at_50%_0%,#3b1250_0%,#150a1f_55%,#0b0d14_100%)] p-5 text-center text-white shadow-2xl backdrop:bg-black/85 backdrop:backdrop-blur-sm sm:p-7"
    >
      <Image src={zombieIcon('whisperer', 256)} width={112} height={112} alt="" priority className="mx-auto rounded-full [@media(max-height:500px)]:hidden" />
      <h2 id="zombie-whisperer-reveal-title" className="mt-3 text-base font-semibold text-fuchsia-100">
        {es ? (many ? 'Los Whisperers son' : 'El Whisperer es') : many ? 'The Whisperers are' : 'The Whisperer is'}
      </h2>
      {reveal.names.map((name) => (
        <p
          key={name}
          className="mt-1 text-balance break-words text-[clamp(1.5rem,min(9vw,8dvh),2.75rem)] leading-tight text-cyan-300 [font-family:var(--af-script-face)]"
        >
          {name}
        </p>
      ))}
      <p className="mt-4 text-[15px] [@media(max-height:500px)]:mt-2 leading-relaxed text-white/85">{whispererMethod(reveal.selectionMode, es)}</p>
      <p className="mt-2 text-[15px] leading-relaxed text-white/85">
        {lossToWhispererInfects
          ? es
            ? 'Los demás empiezan como Survivors. Si pierdes contra el Whisperer, te conviertes en Zombie.'
            : 'Everyone else starts as a Survivor. Lose to the Whisperer and you become a Zombie.'
          : es
            ? 'Los demás empiezan como Survivors.'
            : 'Everyone else starts as a Survivor.'}
      </p>
      <form method="dialog" className="mt-6 [@media(max-height:500px)]:mt-3">
        <button autoFocus className="min-h-[48px] w-full rounded-xl bg-cyan-300 px-5 text-base font-bold text-slate-950 hover:bg-cyan-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-200">
          {es ? 'Entendido' : 'Got it'}
        </button>
      </form>
    </dialog>
  )
}

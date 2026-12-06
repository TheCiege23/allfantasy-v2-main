'use client'

import { useEffect, useId, useRef } from 'react'
import { Button } from '@/components/ui/button'
import type { LeagueIntroVideoData } from '@/components/league/types'

export default function IntroVideoModal({
  data,
  open,
  onClose,
  closeLabel = 'Continue',
}: {
  data: LeagueIntroVideoData
  open: boolean
  onClose: () => void
  closeLabel?: string
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()

  useEffect(() => {
    const element = dialog.current
    if (open && !element?.open) element?.showModal()
  }, [open])

  if (!open) return null

  return (
    <dialog
      ref={dialog}
      onClose={onClose}
      aria-labelledby={titleId}
      className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-xl overflow-y-auto rounded-3xl border border-white/10 bg-[#081124] p-5 shadow-2xl backdrop:bg-black/80"
    >
      <div className="mb-4">
        <h2 id={titleId} className="text-lg font-semibold text-white">{data.title}</h2>
        {data.subtitle ? <p className="mt-1 text-sm text-white/65">{data.subtitle}</p> : null}
      </div>
      <div className="overflow-hidden rounded-2xl border border-white/10 bg-[#030816]">
        {data.introVideo ? (
          <video
            className="aspect-video w-full"
            controls
            autoPlay
            muted
            playsInline
            poster={data.thumbnail}
          >
            <source src={data.introVideo} />
          </video>
        ) : (
          <p className="flex aspect-video items-center justify-center px-6 text-center text-sm text-white/60">
            {data.fallbackCopy}
          </p>
        )}
      </div>
      <form method="dialog" className="mt-4 flex justify-end">
        <Button type="submit" className="min-h-11">{closeLabel}</Button>
      </form>
    </dialog>
  )
}

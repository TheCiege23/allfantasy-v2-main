'use client'
import { useRef } from 'react'
import { useMessages } from '@/components/i18n/useMessages'
import { chimmyTabMessages } from '@/lib/core-app/messages/chimmyTab'
export function ChimmyScreenshot({ src, name }: { src: string; name?: string }) {
  const m = useMessages(chimmyTabMessages)
  const dialog = useRef<HTMLDialogElement>(null)
  return <>
    <button type="button" className="af-cm-image-open" aria-label={m.enlargeShotLabel} onClick={() => dialog.current?.showModal()}>
      <img src={src} alt={m.shotNamed(name)} /><span>{m.enlargeShot}</span>
    </button>
    <dialog className="af-cm-image-dialog" ref={dialog} aria-label={m.shotDialog}>
      <button type="button" onClick={() => dialog.current?.close()} autoFocus>{m.closeShot}</button>
      <img src={src} alt={m.shotFull(name)} />
    </dialog>
  </>
}

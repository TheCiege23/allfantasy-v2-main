'use client'
import { useRef } from 'react'
import { TriangleAlert } from 'lucide-react'
import { useMessages } from '@/components/i18n/useMessages'
import { chimmyTabMessages } from '@/lib/core-app/messages/chimmyTab'
import { PhotoMissing, usePhotoFailed } from './PhotoMissing'
/**
 * Said under your own question when Chimmy could not keep the picture you sent with it. The picture
 * stays in view until you leave the chat, so the words change once it is gone.
 */
export function ChimmyPictureNotSaved({ showing }: { showing: boolean }) {
  const m = useMessages(chimmyTabMessages)
  return (
    <p className="af-cm-photo-unsaved" role="note">
      <TriangleAlert size={15} aria-hidden />
      <span>{showing ? m.shotNotSaved : m.shotWasNotSaved}</span>
    </p>
  )
}
export function ChimmyScreenshot({ src, name }: { src: string; name?: string }) {
  const m = useMessages(chimmyTabMessages)
  const dialog = useRef<HTMLDialogElement>(null)
  const [failed, onError] = usePhotoFailed(src)
  // Words, and no "Enlarge": there is nothing to enlarge.
  if (failed) return <PhotoMissing />
  return <>
    <button type="button" className="af-cm-image-open" aria-label={m.enlargeShotLabel} onClick={() => dialog.current?.showModal()}>
      <img src={src} alt={m.shotNamed(name)} onError={onError} /><span>{m.enlargeShot}</span>
    </button>
    <dialog className="af-cm-image-dialog" ref={dialog} aria-label={m.shotDialog}>
      <button type="button" onClick={() => dialog.current?.close()} autoFocus>{m.closeShot}</button>
      <img src={src} alt={m.shotFull(name)} />
    </dialog>
  </>
}

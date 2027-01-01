'use client'

import { useState } from 'react'
import { useMessages } from '@/components/i18n/useMessages'
import { chatListMessages } from '@/lib/core-app/messages/chatList'

/**
 * Did this picture fail to load? Remembered per address, so a new `src` in the same place (Chimmy
 * swaps the picture you just attached for its saved copy) gets its own try.
 */
export function usePhotoFailed(src: string): [failed: boolean, onError: () => void] {
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  return [failedSrc === src, () => setFailedSrc(src)]
}

/** What stands in for a chat picture that will not open, instead of a broken-image mark. */
export function PhotoMissing({ className = 'af-cm-photo-missing' }: { className?: string }) {
  const m = useMessages(chatListMessages)
  return (
    <p className={className} role="note">
      {m.photoMissing}
    </p>
  )
}

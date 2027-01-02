'use client'

import { useEffect, useRef } from 'react'
import { PhotoMissing, usePhotoFailed } from '@/components/core-app/comms/PhotoMissing'

/**
 * One photo on an idea; it opens full size in a new tab. When it will not open, words take its place
 * and the link goes with it: the same address would only show an error.
 */
export function IdeaPhoto({ href, fileName }: { href: string; fileName: string }) {
  const [failed, onError] = usePhotoFailed(href)
  const img = useRef<HTMLImageElement>(null)
  // The page arrives already drawn, so a photo can fail before React is listening for it.
  useEffect(() => {
    if (img.current?.complete && img.current.naturalWidth === 0) onError()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per photo, not once per draw
  }, [href])
  if (failed) return <PhotoMissing className="ch-attach-missing" />
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="ch-attach-img" title={fileName}>
      {/* eslint-disable-next-line @next/next/no-img-element -- streamed from our own route, not optimisable */}
      <img ref={img} src={href} alt={fileName} loading="lazy" onError={onError} />
    </a>
  )
}

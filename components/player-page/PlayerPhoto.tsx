'use client'

import { useEffect, useRef, useState } from 'react'

/** His headshot, or nothing: a photo the provider no longer has must not leave a broken picture. */
export function PlayerPhoto({ src }: { src: string }) {
  const img = useRef<HTMLImageElement>(null)
  const [failed, setFailed] = useState(false)
  // It can fail before this code runs, and then no error event is left to hear.
  useEffect(() => {
    if (img.current?.complete && img.current.naturalWidth === 0) setFailed(true)
  }, [])
  if (failed) return null
  // His name is the heading below, so the photo adds nothing to read out.
  // eslint-disable-next-line @next/next/no-img-element -- a headshot from a provider's CDN, already small
  return <img ref={img} src={src} alt="" width={96} height={96} onError={() => setFailed(true)} />
}

'use client'

import { useState, useEffect, useRef } from 'react'
import { alternateTheSportsDbImageUrl } from '@/lib/player-assets/imageUrlHygiene'

export type LazyDraftImageProps = {
  src: string
  alt: string
  width: number
  height: number
  className?: string
  /** When true, use Intersection Observer to defer loading until near viewport */
  lazy?: boolean
  /** Root margin for IO (e.g. "100px" to load slightly before visible) */
  rootMargin?: string
  onError?: () => void
  /** Called once the image has loaded, for a parent that shows nothing until there is a picture. */
  onLoad?: () => void
  testId?: string
}

/**
 * Image that never shows a broken icon: lazy-loads when appropriate and calls onError so parent can show fallback.
 * Mobile and desktop friendly; preserves layout with width/height.
 */
export function LazyDraftImage({
  src,
  alt,
  width,
  height,
  className = '',
  lazy = true,
  rootMargin = '100px',
  onError,
  onLoad,
  testId,
}: LazyDraftImageProps) {
  const [inView, setInView] = useState(false)
  const [failure, setFailure] = useState<{ source: string; alternateFailed: boolean } | null>(null)
  const ref = useRef<HTMLSpanElement | null>(null)

  useEffect(() => {
    if (!lazy || typeof IntersectionObserver === 'undefined') {
      setInView(true)
      return
    }
    const el = ref.current
    if (!el) return

    const observer = new IntersectionObserver(
      // Every entry, not only the first. A browser hands over all the changes it has queued for a
      // target in one call: a list that mounts hidden and is then shown (the phone's Players sheet)
      // can deliver [hidden, visible] together on a busy device. Reading entry 0 alone saw
      // "hidden", and no later change ever came, so the image never loaded (measured: 100 team
      // logo boxes on a phone list, no image requested for any of them).
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setInView(true)
      },
      { rootMargin, threshold: 0.01 }
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [lazy, rootMargin])

  const alternate = alternateTheSportsDbImageUrl(src)
  const primaryFailed = failure?.source === src
  const activeSrc = primaryFailed && alternate ? alternate : src
  const exhausted = primaryFailed && (!alternate || failure?.alternateFailed)
  const shouldLoad = inView && src && !exhausted

  const handleError = () => {
    if (!primaryFailed && alternate) {
      setFailure({ source: src, alternateFailed: false })
      return
    }
    setFailure({ source: src, alternateFailed: true })
    onError?.()
  }

  return (
    <span
      ref={ref}
      className="inline-block flex-shrink-0"
      style={{ width, height }}
    >
      {!shouldLoad ? (
        <span
          className={`inline-block bg-white/10 ${className}`}
          style={{ width, height }}
          aria-hidden
        />
      ) : (
        <img
          key={activeSrc}
          src={activeSrc}
          alt={alt}
          width={width}
          height={height}
          data-testid={testId}
          className={`flex-shrink-0 ${className}`}
          loading="lazy"
          decoding="async"
          onError={handleError}
          onLoad={onLoad}
          // A cached picture can be complete before the load handler is attached.
          ref={(el) => {
            if (el?.complete && el.naturalWidth > 0) onLoad?.()
          }}
        />
      )}
    </span>
  )
}

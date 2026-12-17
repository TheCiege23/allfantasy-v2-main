'use client'

import Image from 'next/image'
import { useState } from 'react'
import './platform-mark.css'

const files = new Map([
  ['sleeper', 'sleeper.ico'],
  ['espn', 'espn.png'],
  ['yahoo', 'yahoo.jpg'],
  ['fantrax', 'fantrax.png'],
  ['mfl', 'mfl.png'],
  ['fleaflicker', 'fleaflicker.png'],
])

/** Decorative only. Keep provider names in the adjacent text, even if the asset fails. */
export function PlatformMark({ provider, className = 'af-provider-inline' }: {
  provider: string
  className?: string
}) {
  const [failed, setFailed] = useState<string>()
  const file = files.get(provider)
  return (
    <span className={`af-platform af-platform-mark ${className}`} data-platform={provider} aria-hidden>
      {file && failed !== file ? (
        <span className="af-provider-art">
          <Image unoptimized width={48} height={48} alt="" src={`/brand/import/${file}`}
            onError={() => setFailed(file)} />
        </span>
      ) : provider === 'fleaflicker' ? 'FL' : provider.charAt(0).toUpperCase()}
    </span>
  )
}

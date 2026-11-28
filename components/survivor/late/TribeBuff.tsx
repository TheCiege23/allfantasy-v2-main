'use client'

import { useMemo } from 'react'
import { buffSvg, buffUid, MERGE_BUFF_COLORS } from '@/lib/survivor/buffSvg'

interface TribeBuffProps {
  primary?: string | null
  secondary?: string | null
  /** Gold merge buff (buff-merge colours). */
  merge?: boolean
  className?: string
  style?: React.CSSProperties
  /** Decorative by default; pass a label when the buff carries meaning on its own. */
  label?: string
}

/**
 * Inline tribe buff rendered from the tribe's colours (lib/survivor/buffSvg). buffSvg accepts
 * only #rrggbb colours and an alphanumeric uid, so the markup is built from safe values only.
 */
export function TribeBuff({ primary, secondary, merge, className, style, label }: TribeBuffProps) {
  const svg = useMemo(() => {
    const p = merge ? MERGE_BUFF_COLORS.primary : primary ?? ''
    const s = merge ? MERGE_BUFF_COLORS.secondary : secondary ?? ''
    // Colour-derived, not useId(): the same on server and client, and shared only by identical buffs.
    return buffSvg(p, s, buffUid(p, s)).replace('width="260" height="200"', 'width="100%" height="100%"')
  }, [merge, primary, secondary])
  return (
    <span
      className={className}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      style={{ display: 'inline-block', lineHeight: 0, aspectRatio: '260 / 200', ...style }}
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  )
}

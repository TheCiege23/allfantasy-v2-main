'use client'

import { ConceptIntroVideoOverlay } from '@/components/league/ConceptIntroVideoOverlay'

type DraftIntroVideoOverlayProps = {
  open: boolean
  draftTypeLabel: string
  videoSrc: string
  posterSrc?: string | null
  onDismiss: () => void
}

/** The film that plays once when a manager first opens the draft room. */
export function DraftIntroVideoOverlay({
  open,
  draftTypeLabel,
  videoSrc,
  posterSrc = null,
  onDismiss,
}: DraftIntroVideoOverlayProps) {
  return (
    <ConceptIntroVideoOverlay
      open={open}
      conceptLabel={draftTypeLabel}
      heading={`Draft Room: ${draftTypeLabel}`}
      label={`${draftTypeLabel} draft intro video`}
      videoSrc={videoSrc}
      posterSrc={posterSrc}
      onDismiss={onDismiss}
      footnote="This intro plays once per draft."
      testId="draft-intro"
      layerClassName="z-[85]"
    />
  )
}

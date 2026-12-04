/**
 * Share a Guilly chop (owner's list, 2026-12-02): the Web Share API first, a copied link when the device cannot
 * share. The card IMAGE is fetched from the auth-gated card route (/api/share/rivalry-card?kind=chop) inside the
 * signed-in session and shared as a file, so the card URL never leaves the session; the link that rides along —
 * or is copied — is the league's own Chop page, which only members can open. Nothing here makes a private
 * league's chop readable to someone outside it.
 *
 *   1. the device can share files     → share the PNG (and the link as text)
 *   2. it can share, but not files    → share the link
 *   3. it cannot share at all         → copy the link
 *   4. no clipboard either            → download the PNG
 */
export type ChopShareResult = 'shared' | 'copied' | 'downloaded' | 'failed'

export async function shareChopCard(input: { imageUrl: string; filename: string; title: string; link: string }): Promise<ChopShareResult> {
  const nav = (typeof navigator !== 'undefined' ? navigator : {}) as Navigator & {
    canShare?: (data: { files?: File[] }) => boolean
    share?: (data: { files?: File[]; title?: string; text?: string; url?: string }) => Promise<void>
  }
  let blob: Blob | null = null
  try {
    const res = await fetch(input.imageUrl, { credentials: 'same-origin' })
    if (res.ok) blob = await res.blob()
  } catch {
    blob = null
  }
  const file = blob ? new File([blob], input.filename, { type: 'image/png' }) : null
  try {
    if (file && nav.share && nav.canShare?.({ files: [file] })) {
      await nav.share({ files: [file], title: input.title, text: `${input.title} ${input.link}` })
      return 'shared'
    }
    if (nav.share) {
      await nav.share({ title: input.title, url: input.link })
      return 'shared'
    }
  } catch (e) {
    // The person closed the share sheet: that is an answer, not a failure.
    if ((e as { name?: string })?.name === 'AbortError') return 'shared'
  }
  try {
    if (nav.clipboard?.writeText) {
      await nav.clipboard.writeText(input.link)
      return 'copied'
    }
  } catch {
    /* fall through to the download */
  }
  if (!blob) return 'failed'
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = input.filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(a.href)
  return 'downloaded'
}

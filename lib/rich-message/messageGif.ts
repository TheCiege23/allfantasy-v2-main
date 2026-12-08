import { gifProviderForUrl, isAllowedGifUrl } from './GIFIntegrationResolver'

export type RichMeta = Record<string, unknown> | null | undefined

type MessageGif = { previewUrl: string; url: string; title: string }
export type SafeGif = MessageGif & { provider: "klipy" | "giphy" | "tenor" }

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim().length > 0 ? v.trim() : null
}

/**
 * The raw GIF fields a message's metadata carries, from either key layout: a
 * nested `gif` object, or flat `gifUrl` / `previewUrl` keys. Both are written by
 * the same composer depending on path, so both are read here.
 *
 * ⚠ RAW. This will hand back any string at all. `readSafeGif` is the gate for
 * putting one in an <img>.
 */
export function readGif(meta: RichMeta): MessageGif | null {
  if (!meta) return null
  const nested = meta.gif
  if (nested && typeof nested === "object" && !Array.isArray(nested)) {
    const g = nested as Record<string, unknown>
    const preview = str(g.previewUrl)
    const url = str(g.url)
    if (preview || url) {
      return {
        previewUrl: preview ?? url ?? "",
        url: url ?? preview ?? "",
        title: str(g.title) ?? "GIF",
      }
    }
  }
  const preview = str(meta.previewUrl) ?? str(meta.gifUrl)
  const url = str(meta.gifUrl) ?? preview
  if (!preview && !url) return null
  return { previewUrl: preview ?? url ?? "", url: url ?? preview ?? "", title: str(meta.gifTitle) ?? "GIF" }
}

/**
 * The GIF a message should SHOW, from either wire shape — or null.
 *
 * ⚠ TWO SHAPES, ONE READER, AND THAT IS THE BUG THIS FIXES. The shared composer
 * (comms drawer, dashboard) puts the GIF in `metadata` with "🎬 GIF" as the body;
 * the full league panel and /messages send `messageType: "gif"` with the URL AS
 * the body. Each renderer read only its own shape, so a GIF sent from one surface
 * arrived in the other as the words "🎬 GIF", or as a bare link.
 *
 * ⚠ ONLY FROM A GIF SERVICE WE CAN NAME AND CREDIT: https, on Klipy / GIPHY /
 * Tenor's own hosts (`isAllowedGifUrl`). A GIF is the one media type anybody can
 * aim at an arbitrary URL just by pasting it, so an unknown host renders nothing.
 */
export function readSafeGif(meta: RichMeta, messageType?: string | null, body?: string | null): SafeGif | null {
  const candidates: MessageGif[] = []
  const fromMeta = readGif(meta)
  if (fromMeta) candidates.push(fromMeta)
  if (messageType === "gif" && typeof body === "string") {
    const url = body.trim()
    if (url) candidates.push({ previewUrl: url, url, title: "GIF" })
  }
  for (const g of candidates) {
    const url = isAllowedGifUrl(g.url) ? g.url : isAllowedGifUrl(g.previewUrl) ? g.previewUrl : null
    if (!url) continue
    const preview = isAllowedGifUrl(g.previewUrl) ? g.previewUrl : url
    const provider = gifProviderForUrl(preview) ?? gifProviderForUrl(url)
    if (!provider) continue
    return { previewUrl: preview, url, title: g.title, provider }
  }
  return null
}

"use client"

import React from "react"
import Image from "next/image"
import type { PlatformChatMessage } from "@/types/platform-shared"
import { getSafeMessageMediaUrl } from "./safeMedia"
import { readSafeGif, type SafeGif, type RichMeta } from "./messageGif"
import { PhotoMissing, usePhotoFailed } from "@/components/core-app/comms/PhotoMissing"

export { readGif, readSafeGif } from "./messageGif"
export type { SafeGif } from "./messageGif"

type RichMessageRendererProps = {
  message: PlatformChatMessage
  onImageClick?: (url: string) => void
  className?: string
  style?: React.CSSProperties
}

/** Each service's terms want its own name under its GIFs — never a blanket "GIPHY". */
export function gifCredit(provider: SafeGif["provider"]): string {
  return provider === "klipy" ? "via KLIPY" : provider === "giphy" ? "via GIPHY" : "via Tenor"
}

/** Image attachments the shared composer stores in `metadata.attachments`. */
function readImageAttachments(meta: RichMeta): string[] {
  if (!meta || !Array.isArray(meta.attachments)) return []
  const out: string[] = []
  for (const raw of meta.attachments as unknown[]) {
    if (!raw || typeof raw !== "object") continue
    const a = raw as Record<string, unknown>
    if (a.type !== "image") continue
    const url = getSafeMessageMediaUrl(typeof a.url === "string" ? a.url : "")
    if (url) out.push(url)
  }
  return out
}

/* The body a shared-composer sender writes when the real content is the GIF / media. */
const FALLBACK_LABELS = new Set(["🎬 GIF", "📎 Media"])

function GifFigure({ gif, onImageClick }: { gif: SafeGif; onImageClick?: (url: string) => void }) {
  return (
    <figure className="m-0">
      <Image
        src={gif.url}
        alt={gif.title || "GIF"}
        width={800}
        height={600}
        unoptimized
        className="max-w-full max-h-[280px] w-auto h-auto rounded-lg object-contain cursor-pointer"
        loading="lazy"
        onClick={() => onImageClick?.(gif.url)}
      />
      <figcaption className="mt-0.5 text-[11px] opacity-60">{gifCredit(gif.provider)}</figcaption>
    </figure>
  )
}

/** A photo in a message, or plain words when it will not open. */
function MessagePhoto({ url, alt, className, onImageClick }: { url: string; alt: string; className: string; onImageClick?: (url: string) => void }) {
  const [failed, onError] = usePhotoFailed(url)
  if (failed) return <PhotoMissing className="m-0 text-sm opacity-80" />
  return (
    <Image
      src={url}
      alt={alt}
      width={800}
      height={600}
      unoptimized
      className={className}
      loading="lazy"
      onClick={() => onImageClick?.(url)}
      onError={onError}
    />
  )
}

/**
 * Renders a single chat message with support for text, image, gif, and file.
 * Safe rendering: only allow https or relative URLs for media, and only named
 * GIF services for GIFs.
 */
export function RichMessageRenderer({ message, onImageClick, className, style }: RichMessageRendererProps) {
  const type = message.messageType || "text"
  const body = message.body || ""
  const meta = (message.metadata || {}) as Record<string, unknown>
  const alt = typeof meta.alt === "string" ? meta.alt : undefined
  const filename = typeof meta.filename === "string" ? meta.filename : "file"

  if (type === "media") {
    try {
      const payload = typeof body === "string" ? JSON.parse(body) : body
      const mediaUrl = typeof payload?.mediaUrl === "string" ? payload.mediaUrl : ""
      const url = getSafeMessageMediaUrl(mediaUrl)
      if (url) {
        return (
          <div className={className} style={style}>
            <MessagePhoto
              url={url}
              alt={typeof payload?.caption === "string" ? payload.caption : "Media"}
              className="max-w-full max-h-[280px] rounded-lg object-contain cursor-pointer"
              onImageClick={onImageClick}
            />
          </div>
        )
      }
    } catch {
      // fall through to text
    }
  }

  if (type === "gif") {
    const gif = readSafeGif(meta, type, body)
    if (!gif) {
      return (
        <div className={className} style={style}>
          <p className="text-sm opacity-80">GIF from a site we can&apos;t show</p>
        </div>
      )
    }
    return (
      <div className={className} style={style}>
        <GifFigure gif={gif} onImageClick={onImageClick} />
      </div>
    )
  }

  if (type === "image") {
    const url = getSafeMessageMediaUrl(body)
    if (!url) {
      return (
        <div className={className} style={style}>
          <p className="text-sm opacity-80">[Unsupported media]</p>
        </div>
      )
    }
    return (
      <div className={className} style={style}>
        <MessagePhoto
          url={url}
          alt={alt || "Image"}
          className="max-w-full max-h-[280px] rounded-lg object-contain cursor-pointer"
          onImageClick={onImageClick}
        />
      </div>
    )
  }

  if (type === "file") {
    const url = getSafeMessageMediaUrl(body)
    const displayName = filename || body.split("/").pop() || "Download"
    if (!url) {
      return (
        <div className={className} style={style}>
          <span className="text-sm opacity-80">📎 {displayName}</span>
        </div>
      )
    }
    return (
      <div className={className} style={style}>
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="text-sm underline break-all"
        >
          📎 {displayName}
        </a>
      </div>
    )
  }

  /*
   * A text row that carries its GIF or images in metadata — the shared composer's
   * shape. Render them, and drop the "🎬 GIF" / "📎 Media" label that stood in for
   * them; a caption the sender actually typed stays.
   */
  const metaGif = readSafeGif(meta, null, null)
  const images = readImageAttachments(meta)
  if (metaGif || images.length > 0) {
    const text = body.trim()
    const showText = text && !FALLBACK_LABELS.has(text)
    return (
      <div className={className} style={style}>
        {showText ? <p className="mt-0.5 whitespace-pre-wrap break-words">{body}</p> : null}
        {metaGif ? <GifFigure gif={metaGif} onImageClick={onImageClick} /> : null}
        {images.map((url) => (
          <MessagePhoto
            key={url}
            url={url}
            alt="Image"
            className="mt-1 max-w-full max-h-[280px] rounded-lg object-contain cursor-pointer"
            onImageClick={onImageClick}
          />
        ))}
      </div>
    )
  }

  return (
    <p className="mt-0.5 whitespace-pre-wrap break-words" style={style}>
      {body}
    </p>
  )
}

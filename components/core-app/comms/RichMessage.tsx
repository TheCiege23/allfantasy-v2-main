'use client'

/**
 * Rendering for the message types the composer can already SEND.
 *
 * ⚠ THE SENDING SIDE SHIPPED WITHOUT THIS. `ChatComposer` has produced GIFs,
 * images, voice/video and polls since it was written, and the one panel that
 * used it carried a `console.log` and the note "until UI renders all types".
 * So a GIF could be posted and then appeared as the literal text "🎬 GIF".
 * Sending a thing the reader cannot see is worse than not offering to send it.
 *
 * ⚠ EVERYTHING COMES OUT OF `metadata`, WHICH IS UNTRUSTED JSON. Every field is
 * checked before use and a malformed shape renders nothing rather than throwing
 * inside a message list — one bad row must not blank the whole conversation.
 */

import { readOutbreakReport } from '@/lib/zombie/outbreakReport'
import { ZombieOutbreakReportCard } from '@/components/zombie/ZombieOutbreakReportCard'
import { useState } from 'react'
import { useMessages } from '@/components/i18n/useMessages'
import { chatListMessages } from '@/lib/core-app/messages/chatList'
import { readViewerPoll } from '@/lib/chat-core/messagePolls'
import { gifCredit, readGif, readSafeGif } from '@/lib/rich-message/RichMessageRenderer'
import { getSafeMessageMediaUrl } from '@/lib/rich-message/safeMedia'
import { MessagePoll } from './MessagePoll'
import { TradeCardView } from './TradeCardView'
import { readTradeCardGrade, type TradeCardGrade } from '@/lib/league-chat/tradeCardGradeView'
import { readTradeOffer, readTradeOfferStatus } from '@/lib/chat-notifications/tradeOfferCard'
import { ImageViewer } from './ImageViewer'
import { PhotoMissing, usePhotoFailed } from './PhotoMissing'

/*
 * The GIF parse lives beside the /messages renderer, so both surfaces read BOTH
 * wire shapes through one function. Re-exported here for existing importers.
 */
export { readGif, readSafeGif }
export type { SafeGif } from '@/lib/rich-message/RichMessageRenderer'
import type { SafeGif } from '@/lib/rich-message/RichMessageRenderer'

export type RichMetadata = Record<string, unknown> | null | undefined

type Attachment = { type: string; url: string; mimeType?: string; duration?: number }
type Poll = { question: string; options: Array<{ id: string; text: string; votes: string[] }> }
type TradeAsset = { id: string; name: string | null; position?: string | null; team?: string | null }
type TradeCard = {
  manager: string
  gave: TradeAsset[]
  got: TradeAsset[]
  picksGave: number
  picksGot: number
  season: number | null
  week: number | null
  partner?: string | null
  extrasGave?: string[]
  extrasGot?: string[]
  valueGave?: number | null
  valueGot?: number | null
  valueBasis?: 'league' | 'market' | null
  grade?: TradeCardGrade | null
  note?: string | null
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v.trim().length > 0 ? v.trim() : null
}

export function readAttachments(meta: RichMetadata): Attachment[] {
  if (!meta || !Array.isArray(meta.attachments)) return []
  // A plain loop rather than map+filter: the source is `unknown[]`, so a type
  // predicate has nothing to narrow FROM and TypeScript rejects it.
  const out: Attachment[] = []
  for (const raw of meta.attachments as unknown[]) {
    if (!raw || typeof raw !== 'object') continue
    const a = raw as Record<string, unknown>
    const url = str(a.url)
    const type = str(a.type)
    if (!url || !type) continue
    out.push({ type, url, mimeType: str(a.mimeType) ?? undefined })
  }
  return out
}

export function readPoll(meta: RichMetadata): Poll | null {
  if (!meta || !meta.poll || typeof meta.poll !== 'object' || Array.isArray(meta.poll)) return null
  const p = meta.poll as Record<string, unknown>
  const question = str(p.question)
  if (!question || !Array.isArray(p.options)) return null
  const options: Poll['options'] = []
  ;(p.options as unknown[]).forEach((raw, i) => {
    if (!raw || typeof raw !== 'object') return
    const o = raw as Record<string, unknown>
    const text = str(o.text)
    if (!text) return
    options.push({
      id: str(o.id) ?? `opt-${i}`,
      text,
      votes: Array.isArray(o.votes)
        ? (o.votes as unknown[]).filter((v): v is string => typeof v === 'string')
        : [],
    })
  })
  if (options.length === 0) return null
  return { question, options }
}

/**
 * The rich half of a message. Returns null when there is nothing beyond text, so
 * an ordinary message renders exactly as it did before.
 */
function readTradeCard(meta: RichMetadata): TradeCard | null {
  if (!meta || typeof meta !== 'object') return null
  const raw = (meta as Record<string, unknown>).tradeCard
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const t = raw as Record<string, unknown>

  const side = (v: unknown): TradeAsset[] => {
    if (!Array.isArray(v)) return []
    const out: TradeAsset[] = []
    for (const entry of v) {
      if (!entry || typeof entry !== 'object') continue
      const e = entry as Record<string, unknown>
      const id = str(e.id)
      if (!id) continue
      out.push({
        id,
        name: str(e.name),
        position: str(e.position),
        team: str(e.team),
      })
    }
    return out
  }

  const manager = str(t.manager)
  if (!manager) return null

  const labels = (v: unknown): string[] =>
    Array.isArray(v) ? v.map((x) => str(x)).filter((x): x is string => x !== null).slice(0, 12) : []
  const value = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null)

  return {
    manager,
    gave: side(t.gave),
    got: side(t.got),
    picksGave: typeof t.picksGave === 'number' ? t.picksGave : 0,
    picksGot: typeof t.picksGot === 'number' ? t.picksGot : 0,
    season: typeof t.season === 'number' ? t.season : null,
    week: typeof t.week === 'number' ? t.week : null,
    /* Chimmy's trade cards (lib/league-chat/chimmyTradeMoment.ts) add these; older cards have none. */
    partner: str(t.partner),
    extrasGave: labels(t.extrasGave),
    extrasGot: labels(t.extrasGot),
    valueGave: value(t.valueGave),
    valueGot: value(t.valueGot),
    /* THE grade (2026-09-27). A card from before then has neither, and its numbers were market value. */
    valueBasis: t.valueBasis === 'league' ? 'league' : t.valueBasis === 'market' ? 'market' : null,
    grade: readTradeCardGrade(t.grade),
    note: str(t.note),
  }
}

/**
 * A GIF in a message.
 *
 * 🛑 IT USED TO BE ONE <img> WITH NO ANSWER TO A FAILED LOAD (2026-12-23, owner: "the GIFs aren't
 * showing"). A GIF service's full-size file can fail where its preview loads (a size the CDN has
 * dropped, a host a network blocks), and the message then drew a broken-image mark, or on iOS
 * nothing at all, above a "via GIPHY" line. It now tries the full file, then the preview, and if
 * neither loads says so in words instead of leaving a hole.
 *
 * `no-referrer`: the image is asked for without naming the league page it is shown on. The GIF
 * services serve their files to anyone; a request that names a page is one they may refuse.
 */
function GifFigure({ gif }: { gif: SafeGif }) {
  const words = useMessages(chatListMessages)
  const sources = gif.previewUrl && gif.previewUrl !== gif.url ? [gif.url, gif.previewUrl] : [gif.url]
  const [attempt, setAttempt] = useState(0)
  const [loaded, setLoaded] = useState(false)
  const src = sources[attempt]

  if (!src) {
    return (
      <p className="af-cm-gif-missing" role="note">
        {words.gifMissing}
      </p>
    )
  }
  return (
    <figure className="af-cm-gif" data-loaded={loaded || undefined}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={src}
        alt={gif.title}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onLoad={() => setLoaded(true)}
        onError={() => {
          setLoaded(false)
          setAttempt((n) => n + 1)
        }}
      />
      {/* Each GIF service's terms require visible attribution wherever its GIFs render. */}
      <figcaption>{gifCredit(gif.provider)}</figcaption>
    </figure>
  )
}

/**
 * A photo in a message: tap to see all of it, or plain words when it will not open.
 *
 * A button around the picture, not a bare <img>: tapping opens the whole frame. Sleeper's reviews
 * complain that enlarging a chat image crops a quarter of it — the viewer fits the full picture
 * instead. A photo that failed to load has nothing to enlarge, so it is not a button.
 */
function PhotoAttachment({ url, label, onOpen }: { url: string; label: string; onOpen: () => void }) {
  const [failed, onError] = usePhotoFailed(url)
  if (failed) return <PhotoMissing />
  return (
    <button type="button" className="af-cm-attach-btn" onClick={onOpen} aria-label={label}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="af-cm-attach" src={url} alt="" loading="lazy" onError={onError} />
    </button>
  )
}

export function RichMessage({
  metadata,
  viewerUserId,
  onVote,
  onClosePoll,
  messageType,
  body,
  dynasty = false,
}: {
  metadata: RichMetadata
  /*
   * Both optional. Without them the poll renders read-only, which is what a row that is still
   * sending needs. League chat, DMs and huddles all pass them (DMs and huddles since 2026-12-23,
   * when the vote route learned their `metadata.poll`).
   */
  viewerUserId?: string | null
  onVote?: (optionId: string) => void
  /** Only passed when the viewer wrote the poll or runs the league. */
  onClosePoll?: () => void
  /** With `body`, lets a type-`gif` row (URL as body) render as the GIF it is. */
  messageType?: string | null
  body?: string | null
  /** A dynasty league's chat: the completed trade card wears the dynasty look (TradeCardView). */
  dynasty?: boolean
}) {
  const words = useMessages(chatListMessages)
  const [viewing, setViewing] = useState<string | null>(null)
  const gif = readSafeGif(metadata, messageType, body)
  const attachments = readSafeAttachments(metadata)
  const poll = readPoll(metadata)
  const trade = readTradeCard(metadata)
  /*
   * A trade offer posted into the two managers' DM, or the line under it when it is answered. Neither
   * fits the completed-trade shape `readTradeCard` narrows to, so TradeCardView reads them from the raw
   * metadata — without this check the DM showed the offer as plain text and never drew the card.
   */
  const tradeOffer = metadata ? readTradeOffer(metadata) != null || readTradeOfferStatus(metadata) != null : false
  const viewerPoll = onVote ? readViewerPoll(metadata, viewerUserId ?? null) : null
  const outbreakReport = readOutbreakReport(metadata, messageType)
  if (outbreakReport) return <div className="af-cm-rich af-cm-outbreak-report"><ZombieOutbreakReportCard report={outbreakReport} /></div>
  if (!gif && attachments.length === 0 && !poll && !trade && !tradeOffer) return null

  return (
    <div className="af-cm-rich">
      {gif ? <GifFigure key={gif.url} gif={gif} /> : null}

      {attachments.map((a) => {
        if (a.type === 'image') {
          return <PhotoAttachment key={a.url} url={a.url} label={words.openImage} onOpen={() => setViewing(a.url)} />
        }
        if (a.type === 'video') {
          return <video key={a.url} className="af-cm-attach" src={a.url} controls preload="metadata" />
        }
        if (a.type === 'voice') {
          return <audio key={a.url} className="af-cm-audio" src={a.url} controls preload="metadata" />
        }
        return null
      })}

      {trade || tradeOffer ? <TradeCardView card={trade} metadata={metadata ?? null} viewerUserId={viewerUserId ?? null} dynasty={dynasty} /> : null}

      {viewerPoll && onVote ? (
        <MessagePoll poll={viewerPoll} onVote={onVote} onClose={onClosePoll} />
      ) : poll ? (
        <div className="af-cm-poll">
          <p className="af-cm-poll-q">{poll.question}</p>
          {poll.options.map((o) => (
            <div key={o.id} className="af-cm-poll-o">
              <span>{o.text}</span>
              {/*
                A count, not a bar. Read-only here because nothing on this surface
                can vote yet, and a bar drawn from one number with no denominator
                invents a proportion.
              */}
              <span className="af-cm-poll-n af-num">{o.votes.length}</span>
            </div>
          ))}
        </div>
      ) : null}

      {viewing ? <ImageViewer src={viewing} onClose={() => setViewing(null)} /> : null}
    </div>
  )
}

/**
 * Attachments whose URL is safe to put in a src: https or a same-origin path.
 * `readAttachments` is the raw parse; this is what actually renders.
 */
export function readSafeAttachments(meta: RichMetadata): Attachment[] {
  const out: Attachment[] = []
  for (const a of readAttachments(meta)) {
    const url = getSafeMessageMediaUrl(a.url)
    if (url) out.push({ ...a, url })
  }
  return out
}

/** Whether `RichMessage` will draw anything — the bubble uses it to drop "🎬 GIF"-style fallback labels. */
export function hasRichContent(metadata: RichMetadata, messageType?: string | null, body?: string | null): boolean {
  return Boolean(
    readOutbreakReport(metadata, messageType) ||
    readSafeGif(metadata, messageType, body) ||
      readSafeAttachments(metadata).length > 0 ||
      readPoll(metadata) ||
      readTradeCard(metadata),
  )
}

export default RichMessage

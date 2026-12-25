'use client'

import Link from 'next/link'
import { Sparkles } from 'lucide-react'
import { censorProfanity } from '@/lib/chat-core/censorProfanity'
import { unreadPlaceKey, unreadPreview, type UnreadPlace } from '@/lib/chat-core/unreadPlace'
import { coreUiCopy } from '@/lib/core-app/coreUiCopy'
import { avatarToneFor, initialsFor } from './chatLayout'
import { tabBadgeText } from './useCommsTabCounts'

/**
 * WHERE YOUR UNREAD MESSAGES ARE, the first thing under the drawer's tabs.
 *
 * Owner report 2026-12-24: the bubble said 2, the drawer opened on an empty DMs tab, and finding the
 * two meant opening tabs and then guessing which league. Each row names the place and shows its
 * newest message, and one tap opens that exact conversation.
 *
 * Drawn from what the drawer hands it and makes no request of its own. What is in the list, and when a
 * row leaves it, is decided in `useUnreadList`.
 */

/** Enough to answer "where?" without pushing the conversation off a phone. */
const FIRST_ROWS = 3

const KIND_LABEL: Record<UnreadPlace['kind'], string> = {
  league: 'League',
  dm: 'DM',
  group: 'Huddle',
  chimmy: 'Just you',
}

export function UnreadPlaces({
  places,
  compact,
  expanded,
  onExpand,
  onPick,
  language,
}: {
  places: UnreadPlace[]
  /** One row: the reader has opened something and the rest is a reminder, not the main thing. */
  compact: boolean
  expanded: boolean
  onExpand: (expanded: boolean) => void
  onPick: (place: UnreadPlace) => void
  language: string
}) {
  const t = (label: string) => coreUiCopy(label, language)
  if (places.length === 0) return null

  const first = compact ? 1 : FIRST_ROWS
  const shown = expanded ? places : places.slice(0, first)
  const more = places.length - first

  return (
    <section className="af-cm-unread" aria-label={t('Unread')} data-testid="comms-unread">
      <h3 className="af-cm-section-label">{t('Unread')}</h3>
      <ul className="af-cm-unread-list">
        {shown.map((place) => {
          const badge = place.mentions > 0 ? `@${tabBadgeText(place.mentions)}` : place.count > 1 ? tabBadgeText(place.count) : null
          const line = unreadPreview(place, language)
          const preview = line ? censorProfanity(line) : null
          const label = [
            `${place.name}, ${t(KIND_LABEL[place.kind])}`,
            `${place.count} ${t('unread')}`,
            place.mentions > 0 ? t('mentions you') : null,
            preview,
          ].filter(Boolean).join(', ')
          const body = (
            <>
              <span
                className="af-cm-unread-av"
                data-kind={place.kind}
                data-tone={place.kind === 'dm' || place.kind === 'group' ? avatarToneFor(place.name) : undefined}
                aria-hidden="true"
              >
                {place.kind === 'chimmy'
                  ? <Sparkles size={16} />
                  : <span className="af-cm-dmrow-initials">{initialsFor(place.name)}</span>}
              </span>
              <span className="af-cm-unread-main" aria-hidden="true">
                <span className="af-cm-unread-top">
                  <b>{place.name}</b>
                  <span>{t(KIND_LABEL[place.kind])}</span>
                </span>
                {preview ? <span className="af-cm-unread-preview">{preview}</span> : null}
              </span>
              {badge ? <b className="af-cm-tabcount" aria-hidden="true">{badge}</b> : null}
            </>
          )
          return (
            <li key={unreadPlaceKey(place)}>
              {place.href ? (
                <Link className="af-cm-unread-row" href={place.href} aria-label={label} onClick={() => onPick(place)}>
                  {body}
                </Link>
              ) : (
                <button type="button" className="af-cm-unread-row" aria-label={label} onClick={() => onPick(place)}>
                  {body}
                </button>
              )}
            </li>
          )
        })}
      </ul>
      {more > 0 ? (
        <button type="button" className="af-cm-unread-more" aria-expanded={expanded} onClick={() => onExpand(!expanded)}>
          {expanded ? t('Show fewer') : t('Show {n} more').replace('{n}', String(more))}
        </button>
      ) : null}
    </section>
  )
}

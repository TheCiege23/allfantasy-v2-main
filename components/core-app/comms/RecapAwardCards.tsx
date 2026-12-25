'use client'

import { useState } from 'react'
import { Check, ImageDown, RotateCcw } from 'lucide-react'
import { shareCardImage } from '@/components/decide/shareCard'
import { useMessages } from '@/components/i18n/useMessages'
import { recapCardMessages } from '@/lib/core-app/messages/chatActivity'
import { shareMomentMessages } from '@/lib/core-app/messages/shareMoment'
import { ordinal, type RecapAward } from '@/lib/league-chat/recapAwards'
import './recap-award-cards.css'

/**
 * The week's awards as cards under Chimmy's weekly recap (2026-12-13).
 *
 * The recap names its awards as lines of text; here each one is a card with the team and the number.
 * The whole card is the button: tapping it shares that award AS AN IMAGE into the league's group chat.
 * The cards are read from the recap's own text (lib/league-chat/recapAwards.ts), so they say exactly
 * what the recap says, and the bubble above leaves those lines out so each award is said once.
 *
 * The image is drawn by /api/share/rivalry-card `?kind=recap_award` from the same stored message, for
 * a signed-in member of the league. "Share with your league" (RecapShareButton) stays the one filled
 * action under the recap; a card is the quieter, per-award way to share.
 */
export function RecapAwardCards({
  leagueId,
  messageId,
  awards,
  week,
}: {
  leagueId: string
  messageId: string
  awards: RecapAward[]
  week: number | null
}) {
  const w = useMessages(recapCardMessages)
  if (awards.length === 0) return null
  return (
    <ul className="af-cm-recap-awards" aria-label={week ? w.weekAwards(week) : w.weeklyAwards}>
      {awards.map((a) => (
        <li key={a.kind}>
          <AwardCard
            award={a}
            url={`/api/share/rivalry-card?kind=recap_award&leagueId=${encodeURIComponent(leagueId)}&messageId=${encodeURIComponent(messageId)}&award=${a.kind}`}
            filename={`${a.kind}-week-${week ?? 'recap'}.png`}
            title={week ? w.titled(w[a.kind], week) : w[a.kind]}
          />
        </li>
      ))}
    </ul>
  )
}

function AwardCard({ award: a, url, filename, title }: { award: RecapAward; url: string; filename: string; title: string }) {
  const m = useMessages(shareMomentMessages)
  const w = useMessages(recapCardMessages)
  const [state, setState] = useState<'idle' | 'working' | 'shared' | 'downloaded' | 'failed'>('idle')
  // While a share is in flight or just finished, the card's top line says so; it is the award's name otherwise.
  const status = state === 'working' ? m.building : state === 'downloaded' ? m.saved : state === 'shared' ? m.shared : state === 'failed' ? m.retry : null
  // Said in full for a screen reader: the card's own lines are short for the eye ("168.1 pts", "won by 0.4").
  // A move award: "up 3 places" / "down 1 place", then where the team finished.
  const moved = a.unit === 'places' ? `${a.kind === 'slide' ? w.down : w.up} ${a.value} ${w.places(a.value)}` : null
  const finished = a.unit === 'places' && a.toRank ? w.toRank(a.toRank, ordinal(a.toRank)) : null
  const spoken = `${w[a.kind]}, ${a.name}, ${
    a.unit === 'pts'
      ? w.spokenPoints(a.value.toFixed(1))
      : a.unit === 'places'
        ? [moved, finished].filter(Boolean).join(' ')
        : `${w.wonBy} ${a.value.toFixed(1)}${a.opponent ? ` ${w.over(a.opponent)}` : ''}`
  }`
  const Icon = state === 'failed' ? RotateCcw : state === 'shared' || state === 'downloaded' ? Check : ImageDown
  return (
    <button
      type="button"
      className="af-cm-recap-award"
      data-award={a.kind}
      data-state={state}
      disabled={state === 'working'}
      aria-label={status ? `${status} ${spoken}` : `${m.shareCard}: ${spoken}`}
      onClick={(e) => {
        e.stopPropagation()
        setState('working')
        void shareCardImage(url, filename, title).then(setState)
      }}
    >
      <span className="af-cm-recap-award-text">
        <span className="af-cm-recap-award-label" aria-live="polite">
          {status ?? (
            <>
              <span aria-hidden="true">{a.emoji}</span> {w[a.kind]}
            </>
          )}
        </span>
        <span className="af-cm-recap-award-name">{a.name}</span>
        <span className="af-cm-recap-award-value">
          {a.unit === 'pts' ? (
            <>
              <b>{a.value.toFixed(1)}</b> {w.pts}
            </>
          ) : a.unit === 'places' ? (
            <>
              {a.kind === 'slide' ? w.down : w.up} <b>{a.value}</b> {w.places(a.value)}
            </>
          ) : (
            <>
              {w.wonBy} <b>{a.value.toFixed(1)}</b>
            </>
          )}
        </span>
        {a.opponent ? <span className="af-cm-recap-award-vs">{w.over(a.opponent)}</span> : null}
        {finished ? <span className="af-cm-recap-award-vs">{finished}</span> : null}
      </span>
      <span className="af-cm-recap-award-icon" aria-hidden="true">
        <Icon size={18} />
      </span>
    </button>
  )
}

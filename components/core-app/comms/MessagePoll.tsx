'use client'

import { getAppIntlLocale } from '@/lib/i18n/appLocale'
import { isPollClosed, pollShare, type ViewerPoll } from '@/lib/chat-core/messagePolls'
import { formatChatMessageTimestamp } from '@/lib/chat-core/chat-timestamps'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { chatPollMessages } from '@/lib/core-app/messages/chatPoll'
import { messagesFor } from '@/lib/i18n/messages'
import { predictionCopy } from '@/lib/league-chat/predictionCopy'

/**
 * A votable poll in league chat.
 *
 * ⚠ THE BAR IS A SHARE OF VOTES CAST, AND THERE IS NO BAR BEFORE ANY ARE. The
 * read-only version of this could only show a raw count, because it had no
 * denominator to draw a proportion against. Summing the options gives one — but
 * only once somebody has voted. Equal bars across an unvoted poll would render a
 * tie nobody cast.
 */
export function MessagePoll({
  poll,
  onVote,
  onClose,
  disabled,
}: {
  poll: ViewerPoll
  onVote: (optionId: string) => void
  /** Only passed when the viewer wrote the poll or runs the league. */
  onClose?: () => void
  disabled?: boolean
}) {
  const { language } = useOptionalLanguage()
  const t = (english: string) => predictionCopy(english, language)
  const words = messagesFor(chatPollMessages, language)
  const closed = isPollClosed(poll)
  const locked = closed || disabled
  /*
   * "Results after close": the server sent only the viewer's own vote, so there is no tally to
   * draw — counts and bars would be the viewer's single vote dressed up as a result.
   */
  const hidden = poll.resultsHidden
  const prediction = poll.prediction

  return (
    <div
      className="af-cm-poll"
      data-closed={closed}
      data-multi={poll.allowMultiple || undefined}
      data-voted={poll.options.some((o) => o.mine) || undefined}
      data-prediction={prediction ? 'true' : undefined}
    >
      {prediction ? <p className="af-cm-poll-kind">{t('Prediction · closes at kickoff')}</p> : null}
      <p className="af-cm-poll-q">{poll.question}</p>

      {poll.options.map((o) => {
        const share = pollShare(o, poll.totalVotes)
        // A time option (the draft scheduler) reads in the viewer's own clock, zone named.
        const label = o.startsAt ? localTimeLabel(o.startsAt) ?? o.text : o.text
        const won = Boolean(prediction?.resolved && prediction.winningOptionId === o.id)
        return (
          <button
            key={o.id}
            type="button"
            className="af-cm-poll-o af-cm-poll-btn"
            data-mine={o.mine}
            data-won={won || undefined}
            disabled={locked}
            onClick={() => onVote(o.id)}
            aria-pressed={o.mine}
            aria-label={
              hidden
                ? `${label}${o.mine ? words.yourVote : ''}`
                : `${label}, ${words.votes(o.count)}${o.mine ? words.yourVote : ''}${won ? words.correctPick : ''}`
            }
          >
            {!hidden && poll.totalVotes > 0 ? (
              <span className="af-cm-poll-bar" style={{ width: `${share}%` }} aria-hidden="true" />
            ) : null}
            {/* The mark that says "this is a choice": a ring, filled when it is yours (a square on a pick-many poll). */}
            <span className="af-cm-poll-mark" aria-hidden="true" />
            <span className="af-cm-poll-t">
              {won ? '✓ ' : ''}
              {label}
            </span>
            {hidden ? (
              o.mine ? <span className="af-cm-poll-n">✓</span> : null
            ) : (
              <span className="af-cm-poll-n af-num">
                {o.count}
                {/* The share, once anybody has voted: the number the bar behind the row is drawn from. */}
                {o.count > 0 ? <span className="af-cm-poll-pct"> · {share}%</span> : null}
              </span>
            )}
          </button>
        )
      })}

      <p className="af-cm-poll-tot">
        {hidden
          ? t('Results show when the poll closes')
          : poll.totalVotes === 0
            ? words.noVotes
            : words.votes(poll.totalVotes)}
        {prediction?.tie ? ` · ${t('Ended in a tie — no points')}` : null}
        {poll.allowMultiple ? words.pickMany : null}
        {/*
          Said BEFORE anyone votes, not after. "Your name will not be attached"
          changes whether somebody answers honestly, and learning it afterwards
          is no use to them.
        */}
        {poll.anonymous ? words.anonymous : null}
        {/*
          The deadline the composer has always collected and nothing ever showed.
          Said plainly either way: a poll that has quietly stopped accepting
          votes while still looking tappable is worse than one marked closed.
        */}
        {closed ? (
          <span className="af-cm-poll-closed">{words.closed}</span>
        ) : poll.closesAt ? (
          <span>{words.closes(formatChatMessageTimestamp(poll.closesAt))}</span>
        ) : null}
      </p>

      {onClose && !closed ? (
        <button type="button" className="af-cm-poll-close" disabled={disabled} onClick={onClose}>
          {words.close}
        </button>
      ) : null}
    </div>
  )
}

/** "Sat, Aug 29, 5:00 PM PDT" in the browser's own zone and the app's language; null when unreadable. */
function localTimeLabel(iso: string): string | null {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  return d.toLocaleString(getAppIntlLocale(), { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })
}

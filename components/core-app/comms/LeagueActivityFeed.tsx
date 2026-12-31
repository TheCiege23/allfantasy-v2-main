'use client'

import { FantasyCalcCredit } from '@/components/attribution/FantasyCalcCredit'
import { useCallback, useEffect, useState } from 'react'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import type { ActivityTradeGrade } from '@/lib/activity/types'
import { TRADE_LETTER_COLOR, tradeGradeLabel } from '@/lib/activity/tradeGradeLabel'
import { leagueActivityMessages } from '@/lib/core-app/messages/chatActivity'
import { messagesFor } from '@/lib/i18n/messages'

/**
 * What has happened across ALL of this user's leagues, each item naming the
 * league it came from.
 *
 * ⚠ IT READS THE EXISTING AGGREGATOR, AND DELIBERATELY DROPS THE leagueId.
 * `/api/shared/activity` already merges three independent sources and returns
 * `leagueId`, `leagueName` and a deep-link `href` per item — everything a
 * cross-league view needs. The one consumer before this
 * (`components/feed/LeagueFeed`) always passed a `leagueId`, so the endpoint's
 * cross-league mode existed and was never used.
 *
 * ⚠ THE LEAGUE NAME IS THE POINT, NOT DECORATION. "Somebody dropped a kicker"
 * is unreadable across 60 leagues. An item with no league attached says so
 * rather than silently looking like it belongs to whichever league you last
 * looked at.
 *
 * ⚠ 429 IS A REAL STATE, NOT AN ERROR. The endpoint declines to compute under
 * back-pressure and returns `status: "rate_limited"` with an empty list. That is
 * "not right now", not "nothing happened", and conflating the two would tell a
 * user their leagues had gone quiet when the server simply throttled.
 */

type ActivityItem = {
  id: string
  type: string
  userName: string
  description: string
  timestamp: string
  leagueId: string | null
  leagueName: string | null
  href?: string | null
  /** A trade's grade, from the aggregator (`lib/activity/tradeGrades.ts`). */
  tradeGrade?: ActivityTradeGrade | null
}

/** Each team's letter and when it was graded; a withheld grade's reason; or nothing. */
function TradeGrade({ grade }: { grade: ActivityTradeGrade | null | undefined }) {
  const { language } = useOptionalLanguage()
  const label = tradeGradeLabel(grade, language)
  if (!label) return null
  if (label.kind === 'withheld') return <span className="af-cm-act-grade">{label.line}</span>
  return (
    <span className="af-cm-act-grade" aria-label={messagesFor(leagueActivityMessages, language).gradeLabel}>
      {label.chips.map((c) => (
        <span key={c.name} className="af-cm-act-grade-chip">
          {c.name} <b style={{ color: TRADE_LETTER_COLOR[c.letter] }}>{c.letter}</b>
        </span>
      ))}
      <span>{label.basis}</span>
    </span>
  )
}

/** Enough to be useful in a drawer without becoming a page. */
const LIMIT = 25

const TYPES = ['trade', 'waiver', 'lineup', 'message', 'announcement', 'injury', 'standings'] as const

type Words = (typeof leagueActivityMessages)['en']

function typeLabel(type: string, m: Words): string {
  const known = TYPES.find((t) => t === type)
  return known ? m[known] : type
}

/**
 * The row's line. The server writes it in English; its own sentences (an injured player across your
 * rosters, a trade, a roster move) are said in the reader's language, and anybody's words are left alone.
 */
function describe(item: ActivityItem, m: Words): string {
  const injury = item.type === 'injury' ? /^(.+) → (.+) — on (\d+) of your rosters$/.exec(item.description) : null
  return injury ? m.injuryLine(injury[1]!, injury[2]!, Number(injury[3])) : m.line(item.type, item.description)
}

function whenLabel(iso: string, m: Words): string {
  const t = Date.parse(iso)
  if (!Number.isFinite(t)) return ''
  const mins = Math.round((Date.now() - t) / 60000)
  if (mins < 1) return m.justNow
  if (mins < 60) return m.minutes(mins)
  const hours = Math.round(mins / 60)
  if (hours < 24) return m.hours(hours)
  return m.days(Math.round(hours / 24))
}

function LeagueActivityFeed({ onOpenLeague }: { onOpenLeague?: (leagueId: string) => void }) {
  const { language } = useOptionalLanguage()
  const m = messagesFor(leagueActivityMessages, language)
  const [items, setItems] = useState<ActivityItem[] | null>(null)
  const [throttled, setThrottled] = useState(false)
  const [failed, setFailed] = useState(false)

  const load = useCallback(async () => {
    setFailed(false)
    try {
      // No leagueId: this is the cross-league view.
      const res = await fetch(`/api/shared/activity?limit=${LIMIT}`)
      const data = (await res.json().catch(() => ({}))) as {
        status?: string
        items?: ActivityItem[]
      }
      if (data.status === 'rate_limited') {
        setThrottled(true)
        setItems([])
        return
      }
      setThrottled(false)
      setItems(Array.isArray(data.items) ? data.items : [])
    } catch {
      setItems([])
      setFailed(true)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  if (items == null) {
    return <p className="af-cm-loading">{m.loading}</p>
  }

  if (throttled) {
    return (
      <div className="af-cm-empty">
        <p className="af-cm-empty-t">{m.throttledTitle}</p>
        <p className="af-cm-empty-b">{m.throttledBody}</p>
      </div>
    )
  }

  if (items.length === 0) {
    return (
      <div className="af-cm-empty">
        <p className="af-cm-empty-t">{m.emptyTitle}</p>
        <p className="af-cm-empty-b">{m.emptyBody}</p>
        {failed ? <p className="af-cm-error">{m.failed}</p> : null}
      </div>
    )
  }

  return (
    <div className="af-cm-activity">
      {items.map((item) => {
        const body = (
          <>
            <span className="af-cm-act-top">
              <span className="af-cm-act-type" data-type={item.type}>
                {typeLabel(item.type, m)}
              </span>
              {/*
                Named, or explicitly not. Never blank — a nameless row reads as
                belonging to whichever league the reader last had open.

                An injury row carries no league ON PURPOSE: rosterInjuryActivity emits one
                row per player across every roster you have him on ("— on 4 of your
                rosters"). "League not identified" read as a data bug on every such row
                (owner screenshot, 2026-11-01); "Your rosters" is what the row is about.
              */}
              <span className="af-cm-act-league">
                {item.leagueName ?? (item.type === 'injury' ? m.yourRosters : m.noLeague)}
              </span>
              <span className="af-cm-act-when">{whenLabel(item.timestamp, m)}</span>
            </span>
            <span className="af-cm-act-desc">{describe(item, m)}</span>
            {item.type === 'trade' ? <TradeGrade grade={item.tradeGrade} /> : null}
          </>
        )

        /*
         * The arrow only appears when there is somewhere to go. An href from the
         * aggregator wins, because it deep-links to the event itself; otherwise
         * the league is the closest honest destination.
         */
        if (item.href) {
          return (
            <a key={item.id} className="af-cm-act" href={item.href}>
              {body}
              <span className="af-cm-act-go" aria-hidden>
                ›
              </span>
              <span className="af-cm-sr">{m.open}</span>
            </a>
          )
        }
        if (item.leagueId) {
          const leagueId = item.leagueId
          return (
            <button
              key={item.id}
              type="button"
              className="af-cm-act"
              onClick={() => onOpenLeague?.(leagueId)}
            >
              {body}
              <span className="af-cm-act-go" aria-hidden>
                ›
              </span>
              <span className="af-cm-sr">{m.openLeague}</span>
            </button>
          )
        }
        return (
          <div key={item.id} className="af-cm-act" data-static="true">
            {body}
          </div>
        )
      })}
      {items.some((item) => tradeGradeLabel(item.tradeGrade, language)?.kind === 'graded') ? <FantasyCalcCredit style={{ padding: '0 12px 8px' }} /> : null}
    </div>
  )
}

export default LeagueActivityFeed

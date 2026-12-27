import { messagesFor, translateKnown } from '@/lib/i18n/messages'
import { powerPanelMessages } from './messages/powerPanel'

/**
 * The ranking engine's phrases in the reader's language (lib/core-app/messages/powerPanel.ts). Anything
 * the engine adds later and this file has not heard of is shown as the engine wrote it, never dropped.
 */
type Copy = typeof powerPanelMessages.en
type Text = { [K in keyof Copy]: Copy[K] extends string ? K : never }[keyof Copy]

const word = (key: string, language: string): string | null => {
  const m = messagesFor(powerPanelMessages, language)
  return key in powerPanelMessages.en ? (m[key as Text] as string) : null
}

/** "record_surge" → "Record Surge": how an id reads when nothing better is known. */
export function humanizeKey(value: string): string {
  return value.replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
}

/** A sentence shown exactly as written in `powerPanelMessages.en`, in the reader's language. */
export const powerText = (english: string, language: string) => translateKnown(powerPanelMessages, english, language)

export const driverName = (id: string, language: string) => word(`driver_${id}`, language) ?? humanizeKey(id)

export const changeName = (driver: { id: string; label: string }, language: string) => word(`change_${driver.id}`, language) ?? driver.label

const UNIT = {
  'game streak': 'unit_streak',
  ppg: 'unit_ppg',
  percentile: 'unit_percentile',
  'expected wins': 'unit_expectedWins',
  '% premium': 'unit_premium',
  'bench rank': 'unit_benchRank',
  'impact %': 'unit_impact',
} as const

/** "85 percentile", "bench rank 3": the figure with its unit. */
export function driverFigure(value: number, unit: string, language: string): string {
  const key = UNIT[unit as keyof typeof UNIT]
  return key ? messagesFor(powerPanelMessages, language)[key](value) : `${value} ${unit}`.trim()
}

/**
 * The figures behind a driver: "Wins: 5 · Losses: 1 · Streak: 3". Only fields with a name here are shown —
 * the engine also sends placeholders it never fills (`starterPPG: 0`) and nested tables.
 */
export function driverEvidence(evidence: unknown, language: string): string {
  const m = messagesFor(powerPanelMessages, language)
  const named =
    evidence && typeof evidence === 'object' && !Array.isArray(evidence)
      ? Object.entries(evidence).flatMap(([key, value]) => {
          const label = word(`evidence_${key}`, language)
          return label && typeof value === 'number' ? [`${label}: ${value}`] : []
        })
      : []
  return named.slice(0, 3).join(' · ') || m.signalNone
}

/** The engine's line about a team's luck: rebuilt around its figure, or looked up when it has none. */
export function luckLine(frame: { subtext?: string; trigger?: string } | null | undefined, language: string): string {
  const m = messagesFor(powerPanelMessages, language)
  if (!frame?.subtext) return m.frame_none
  const template = (m as Record<string, unknown>)[`frame_${frame.trigger}`]
  if (typeof template !== 'function') return powerText(frame.subtext, language)
  const figure = /\d+(?:\.\d+)?(?:-\d+)?/.exec(frame.subtext)?.[0]
  return figure ? (template as (n: string) => string)(figure) : frame.subtext
}

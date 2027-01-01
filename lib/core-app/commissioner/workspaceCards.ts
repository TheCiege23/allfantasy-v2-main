/**
 * The stored findings of the daily scan (`commissioner_workspace_tasks`), as cards for the ONE to-do list
 * (`./tasks.ts`). Two things the raw rows cannot do on their own:
 *
 *   1. ONE CARD PER PROBLEM. The scan stores one row per team, so a league with an empty lineup on every
 *      team put "Starting slots need review" on the list once per team. Measured on the live database on
 *      2026-12-31: 1,124 open rows across 166 leagues, up to 36 in one league. Rows of one kind are folded
 *      into a card that counts them and names the teams.
 *   2. THE READER'S LANGUAGE. The rows are written in English by a job with no reader. The kinds listed in
 *      `KINDS` are worded in `lib/core-app/messages/workspaceCards.ts`, with Spanish for most of the others; any
 *      row missing there keeps the words it was stored with.
 *
 * Pure, and client-safe: no Prisma.
 */

import { messagesFor } from '@/lib/i18n/messages'
import { coreLang } from '@/lib/core-app/messages/coreLocale'
import { storedFindingWords, workspaceCardMessages } from '@/lib/core-app/messages/workspaceCards'

export type WorkspaceRow = {
  id: string
  sourceKey: string
  title: string
  description: string
  priority: string
  dueAt: Date | null
  href: string | null
}

export type WorkspaceCard = {
  id: string
  kind: string
  title: string
  detail: string
  priority: string
  dueAt: Date | null
  href: string | null
  /** The one stored row behind the card, when a commissioner may settle it by hand. */
  settle: { id: string; as: 'done' | 'hide' } | null
}

type Words = typeof workspaceCardMessages.en

const names = (list: readonly string[], more: (n: number) => string): string => {
  const shown = list.slice(0, 4)
  const rest = list.length - shown.length
  return `${shown.join(', ')}${rest > 0 ? ` ${more(rest)}` : ''}`
}

/** One row per open fair play flag: `operational:integrity:<flag id>:v1` (lib/commissioner-workspace/inboxTasks.ts). */
export const WORKSPACE_FLAG_PREFIX = 'operational:integrity:'

/**
 * The kinds stored once per team, trade or flag. `who` reads the team a row is about out of the sentence its
 * own detector wrote ("Team: 7 of 9 required starting slots are filled."); null when a kind names nobody.
 */
const KINDS: Array<{
  prefix: string
  who: ((row: WorkspaceRow) => string | null) | null
  title: (m: Words, n: number) => string
  detail: (m: Words, n: number, who: string) => string
}> = [
  {
    prefix: 'operational:lineup:',
    who: (row) => /^(.+): \d+ of \d+ required/.exec(row.description)?.[1]?.trim() ?? null,
    title: (m, n) => m.lineupTitle(n),
    detail: (m, _n, who) => m.lineupDetail(who),
  },
  { prefix: 'operational:lineup-integrity:', who: null, title: (m, n) => m.noScoreTitle(n), detail: (m) => m.noScoreDetail },
  { prefix: WORKSPACE_FLAG_PREFIX, who: null, title: (m, n) => m.fairPlayTitle(n), detail: (m, n) => m.fairPlayDetail(n) },
  { prefix: 'operational:trade:', who: null, title: (m, n) => m.tradeTitle(n), detail: (m) => m.tradeDetail },
]

const PRIORITY = ['critical', 'elevated', 'standard', 'advisory']
const worst = (rows: readonly WorkspaceRow[]): string =>
  PRIORITY.find((p) => rows.some((r) => r.priority === p)) ?? rows[0]?.priority ?? 'standard'

/**
 * A row a commissioner wrote ("Your week", `weekly:`) is finished by saying so. Anything the scan measured clears
 * itself once it is dealt with, so the most a person can say about it is "I have seen this": Hide.
 */
function settleOf(row: WorkspaceRow): WorkspaceCard['settle'] {
  if (row.sourceKey.startsWith('weekly:')) return { id: row.id, as: 'done' }
  return row.sourceKey.startsWith('operational:') ? { id: row.id, as: 'hide' } : null
}

/** Every stored row as a card, in the order the rows arrived; rows of one kind share the first one's place. */
export function workspaceCards(rows: readonly WorkspaceRow[], language: string = 'en'): WorkspaceCard[] {
  const lang = coreLang(language)
  const m = messagesFor(workspaceCardMessages, lang)
  const out: WorkspaceCard[] = []
  const folded = new Set<string>()
  for (const row of rows) {
    const kind = KINDS.find((k) => row.sourceKey.startsWith(k.prefix))
    if (!kind) {
      const copy = storedFindingWords(row, lang)
      out.push({
        id: row.id,
        kind: row.sourceKey,
        title: copy.title,
        detail: copy.detail,
        priority: row.priority,
        dueAt: row.dueAt,
        href: row.href,
        settle: settleOf(row),
      })
      continue
    }
    if (folded.has(kind.prefix)) continue
    folded.add(kind.prefix)
    const group = rows.filter((r) => r.sourceKey.startsWith(kind.prefix))
    const who = kind.who ? [...new Set(group.map(kind.who).filter((n): n is string => Boolean(n)))] : []
    const due = group.map((r) => r.dueAt).filter((d): d is Date => d != null).sort((a, b) => a.getTime() - b.getTime())[0] ?? null
    out.push({
      // One row keeps its own id, so a card does not change identity when a second one joins and leaves.
      id: group.length === 1 ? row.id : `${kind.prefix}all`,
      kind: kind.prefix,
      title: kind.title(m, group.length),
      detail: kind.detail(m, group.length, names(who, m.andMore)),
      priority: worst(group),
      dueAt: due,
      href: row.href,
      settle: group.length === 1 ? settleOf(row) : null,
    })
  }
  return out
}

/** The kind the live lineup check answers, so a stored copy from an older scan can step aside. */
export const WORKSPACE_LINEUP_KIND = 'operational:lineup:'
/** One row per open Chimmy alert, which the alert count answers. */
export const WORKSPACE_ALERT_PREFIX = 'operational:alert:'
/** One row per league, answered by the dues flag and the weekly checklist. */
export const WORKSPACE_DUES_PREFIX = 'operational:dues:'

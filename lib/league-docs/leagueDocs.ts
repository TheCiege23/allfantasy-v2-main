/**
 * League docs and lore (2026-12-15): pages a commissioner writes for the league. Bylaws, payout
 * rules, how the draft order is set, the story of last year's punishment.
 *
 * Pure: the shapes, the limits and the input check. Storage is in `leagueDocsService.ts`.
 *
 * ⚠ PLAIN TEXT ONLY. A doc is stored and shown as the text that was typed: no HTML, no markdown.
 * It is rendered as a text node with line breaks kept, so nothing a commissioner pastes can run.
 */

/** A "doc" is how the league runs; "lore" is its history and traditions. */
export const LEAGUE_DOC_KINDS = ['doc', 'lore'] as const
export type LeagueDocKind = (typeof LEAGUE_DOC_KINDS)[number]

export const LEAGUE_DOC_TITLE_MAX = 120
export const LEAGUE_DOC_BODY_MAX = 8000
/** Per league. A handful of pages is a handbook; a hundred is a wiki nobody reads. */
export const LEAGUE_DOCS_MAX = 30
export const LEAGUE_DOC_EXCERPT_MAX = 180

export type LeagueDoc = {
  id: string
  kind: LeagueDocKind
  title: string
  body: string
  createdAt: string
  updatedAt: string
}

export type LeagueDocsView = {
  docs: LeagueDoc[]
  /** Whether this viewer may add, edit and delete. */
  canEdit: boolean
  /** How many more this league may add. */
  remaining: number
}

export type LeagueDocInput = { kind: LeagueDocKind; title: string; body: string }
export type LeagueDocInputError = 'title_required' | 'title_too_long' | 'body_required' | 'body_too_long' | 'invalid_kind'

export function isLeagueDocKind(v: unknown): v is LeagueDocKind {
  return typeof v === 'string' && (LEAGUE_DOC_KINDS as readonly string[]).includes(v)
}

/** Line endings made uniform and trailing spaces dropped; the words themselves are left alone. */
function tidy(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .trim()
}

/** Checks what a commissioner typed. Nothing is cut to fit: text over a limit is refused, so none is lost silently. */
export function parseLeagueDocInput(raw: unknown): { ok: true; value: LeagueDocInput } | { ok: false; error: LeagueDocInputError } {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const kind = o.kind === undefined ? 'doc' : o.kind
  if (!isLeagueDocKind(kind)) return { ok: false, error: 'invalid_kind' }
  const title = typeof o.title === 'string' ? o.title.replace(/\s+/g, ' ').trim() : ''
  if (!title) return { ok: false, error: 'title_required' }
  if (title.length > LEAGUE_DOC_TITLE_MAX) return { ok: false, error: 'title_too_long' }
  const body = typeof o.body === 'string' ? tidy(o.body) : ''
  if (!body) return { ok: false, error: 'body_required' }
  if (body.length > LEAGUE_DOC_BODY_MAX) return { ok: false, error: 'body_too_long' }
  return { ok: true, value: { kind, title, body } }
}

/** The first words of a doc, for the row that stores it (`LeagueStoryline.summary` is required). */
export function leagueDocExcerpt(body: string): string {
  const flat = body.replace(/\s+/g, ' ').trim()
  if (flat.length <= LEAGUE_DOC_EXCERPT_MAX) return flat
  const cut = flat.slice(0, LEAGUE_DOC_EXCERPT_MAX)
  const space = cut.lastIndexOf(' ')
  return `${(space > LEAGUE_DOC_EXCERPT_MAX * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`
}

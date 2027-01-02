import { createHash } from 'node:crypto'
import type { StoryHook } from './types'
import type { WeeklyHooks } from './hookEngine'
import { storylineWeekKey, type SettingsPatch, type StorylineSettings } from './storylineSettings'

export function digest(key: string) {
  return createHash('sha256').update(key).digest('hex').slice(0, 32)
}

export function applyEditorial(cur: StorylineSettings, patch: SettingsPatch) {
  const { pause, review, theme, offseasonAutoPost: _off, ...other } = patch
  const paused = new Set(cur.pausedWeeks)
  if (pause) pause.paused ? paused.add(pause.week) : paused.delete(pause.week)
  const decisions = { ...cur.decisions }
  for (const id of review?.ids ?? []) {
    if (!review || review.action === 'clear') delete decisions[id]
    else decisions[id] = review.action
  }
  const themes = { ...cur.themes }
  if (theme) {
    if (theme.name) themes[theme.week] = theme.name
    else delete themes[theme.week]
  }
  return { ...cur, ...other, pausedWeeks: [...paused].slice(-150),
    decisions: Object.fromEntries(Object.entries(decisions).slice(-1500)),
    themes: Object.fromEntries(Object.entries(themes).slice(-150)) }
}

export function identify(hooks: WeeklyHooks, s: StorylineSettings) {
  const theme = hooks.week == null ? '' : s.themes[storylineWeekKey(hooks.season, hooks.week)]
  for (const h of [...hooks.byMatchup.flatMap(m => m.hooks), ...hooks.league]) {
    if (theme && h.matchup) {
      h.text = theme + '\n' + h.text
      h.facts = [...h.facts, { key: 'theme', value: theme, source: 'commissioner' }]
    }
    // A changed score, opponent or theme requires another review.
    h.reviewId = digest(JSON.stringify([h.season, h.week, h.id, h.facts, h.text]))
  }
  return hooks
}

export function publicationKey(h: StoryHook) {
  return h.week == null && h.event ? 'offseason:' + createHash('sha256').update(h.event.key).digest('hex')
    : h.season + ':' + h.week + ':' + digest(h.id)
}

export function candidates(hooks: WeeklyHooks, s: StorylineSettings, offseason: boolean, now: Date) {
  const { season, week } = hooks
  if (s.seasonOnly != null && s.seasonOnly !== season) return []
  if (!offseason && (week == null || s.pausedWeeks.includes(storylineWeekKey(season, week)))) return []
  const allowed = (h: StoryHook) => {
    const action = s.decisions[h.reviewId!]
    return s.mode === 'review' ? action === 'approve' : action !== 'reject'
  }
  if (offseason) {
    if (!s.offseasonAutoPostAt) return []
    const since = Math.max(Date.parse(s.offseasonAutoPostAt), now.getTime() - 3 * 86400000)
    const seen = new Set<string>()
    return hooks.league.filter(h => {
      if (!allowed(h) || s.posted[publicationKey(h)]) return false
      if (!h.event) return s.mode === 'review'
      if (seen.has(h.event.key)) return false
      if (s.mode !== 'review' && (!h.event.significant || h.event.at < since)) return false
      seen.add(h.event.key)
      return true
    }).slice(0, s.allMoves || s.mode === 'review' ? undefined : 1)
  }
  const pairs = hooks.byMatchup.flatMap(m => m.hooks.filter(allowed).slice(0, s.mode === 'matchups' ? 1 : undefined))
  const rows = [...pairs, ...hooks.league.filter(allowed).slice(0, s.mode === 'matchups' ? 1 : undefined)]
    .sort((a,b) => b.score - a.score || a.id.localeCompare(b.id))
  return s.mode === 'top' ? rows.slice(0, 1) : rows
}

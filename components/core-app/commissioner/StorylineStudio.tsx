'use client'

import { getIntlLocale } from '@/lib/i18n/constants'
import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { coreLang } from '@/lib/core-app/messages/coreLocale'
import { postWithTokenConfirm } from '@/lib/tokens/clientTokenConfirm'
import { formatForPlatform, formatWeekForPlatform } from '@/lib/storyline-studio/copyFormat'
import { studioCopy, WEEKDAY_NAMES } from '@/lib/storyline-studio/studioCopy'
import { storylineWeekKey, type EditorialSettings, type SettingsPatch } from '@/lib/storyline-studio/storylineSettings'
import type { StoryHook } from '@/lib/storyline-studio/types'

/**
 * Storyline Studio card on the Commissioner Hub (AF Commissioner).
 *
 * Every hook arrives with its text already written from facts; the commissioner can edit it, ask for
 * an AI tone pass (billed separately, fact-guarded on the server), copy it, post it to the league chat
 * and add a native matchup prediction poll. Imported storylines can post to AllFantasy chat.
 */

type Tone = 'template' | 'announcer' | 'trash_talk' | 'neutral'

type Settings = EditorialSettings & {
  autoPost: boolean
  offseasonAutoPostAt: string | null
  includePoll: boolean
  weekday: number
  hour: number
  timeZone: string
  enabledByYou: boolean
  posted: Record<string, { at: string; messageId: string; hookId: string; auto: boolean }>
}

type View =
  | { entitled: false; native: boolean; platform: string; upgradePath: string | null }
  | {
      entitled: true
      native: boolean
      platform: string
      season: number
      week: number | null
      phase: 'weekly' | 'offseason'
      teams: Record<string, string>
      hooks: {
        byMatchup: Array<{ matchup: { a: string; b: string; matchupId?: string }; hooks: StoryHook[] }>
        league: StoryHook[]
      }
      settings: Settings
      preview?: StoryHook | null
      autoPostPaused?: boolean
    }

function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/New_York'
  } catch {
    return 'America/New_York'
  }
}

/**
 * `upsell`: what a league without AF Commissioner sees. 'button' (default) asks with "Get AF Commissioner".
 * 'note' says the same two lines with no button, for a page that already has its one upgrade ask (simplify
 * rule 9): the league page's Commissioner Hub, where the Automations lock is that ask.
 */
export function StorylineStudio({ leagueId, upsell = 'button' }: { leagueId: string; upsell?: 'button' | 'note' }) {
  const { language } = useOptionalLanguage()
  const lang = coreLang(language)
  const t = (english: string) => studioCopy(english, language)
  const endpoint = `/api/leagues/${encodeURIComponent(leagueId)}/storylines`

  const [view, setView] = useState<View | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [copiedWeek, setCopiedWeek] = useState(false)
  const [busy, setBusy] = useState(false)
  const [justPosted, setJustPosted] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    setError(null)
    setCopiedWeek(false)
    setJustPosted(null)
    fetch(`${endpoint}?lang=${lang}`, { credentials: 'same-origin', cache: 'no-store' })
      .then(async (res) => {
        const body = (await res.json().catch(() => null)) as View | { error?: string } | null
        if (!live) return
        if (res.ok && body && 'entitled' in body) setView(body)
        else setError(t('Could not load storylines.'))
      })
      .catch(() => live && setError(t('Could not load storylines.')))
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [endpoint, lang])

  const saveSettings = useCallback(
    async (patch: SettingsPatch) => {
      setBusy(true)
      setMessage(null)
      try {
        const res = await fetch(endpoint, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify(patch),
        })
        const body = (await res.json().catch(() => null)) as { settings?: Settings; error?: string } | null
        if (!res.ok || !body?.settings) {
          setMessage(body?.error === 'story_changed' ? t('Story changed. Refresh and review again.') : t('Could not save.'))
          return
        }
        setView((v) => (v && v.entitled ? { ...v, settings: body.settings! } : v))
        if (patch.theme || patch.review || patch.mode || patch.pause || patch.language) {
          const latest = await fetch(endpoint + '?lang=' + lang, { cache: 'no-store' })
          if (latest.ok) setView(await latest.json())
        }
        setMessage(t('Saved.'))
      } catch {
        setMessage(t('Could not save.'))
      } finally {
        setBusy(false)
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [endpoint, lang],
  )

  const offseason = view?.entitled && view.phase === 'offseason'
  const heading = offseason ? t('Offseason storylines') : view?.entitled && view.week != null
    ? `${t('Week')} ${view.week} · ${view.season}`
    : t('Weekly storylines')

  async function copyWeek() {
    if (!view || !view.entitled) return
    const text = formatWeekForPlatform(
      {
        heading,
        sections: [
          ...view.hooks.byMatchup.map(({ matchup, hooks }) => ({
            title: `${view.teams[matchup.a] ?? '—'} vs ${view.teams[matchup.b] ?? '—'}`,
            lines: hooks.map((hook) => hook.text),
          })),
          { title: t('League-wide'), lines: view.hooks.league.map((hook) => hook.text) },
        ],
      },
      view.native ? 'allfantasy' : view.platform,
    )
    try {
      await navigator.clipboard.writeText(text)
      setCopiedWeek(true)
    } catch {
      setMessage(text)
    }
  }

  if (error) return <p className="af-ch-muted">{error}</p>
  if (!view) return <p className="af-ch-muted">{t('Loading storylines…')}</p>

  if (!view.entitled) {
    return (
      <div className="af-ss" data-testid="storyline-studio-upsell" data-upsell={upsell}>
        <p className="af-ch-recipe-label">{t('Storyline Studio is part of AF Commissioner.')}</p>
        <p className="af-ch-recipe-desc">
          {t('Weekly rivalries and offseason moves, ready to share in your league chat.')}
        </p>
        {upsell === 'button' ? (
          <Link className="af-btn af-ss-upsell-btn" href={view.upgradePath || '/pricing'} data-testid="storyline-studio-upsell-cta">
            {t('Get AF Commissioner')}
          </Link>
        ) : null}
      </div>
    )
  }

  const s = view.settings
  const lastAuto = Object.values(s.posted)
    .filter((p) => p.auto)
    .sort((a, b) => b.at.localeCompare(a.at))[0]
  const matchupStories = view.hooks.byMatchup.filter(({ hooks }) => hooks.length > 0)
  const empty = matchupStories.length === 0 && view.hooks.league.length === 0
  const canPoll = view.hooks.byMatchup.some(({ matchup }) => Boolean(matchup.matchupId))
  const period = view.week == null ? null : storylineWeekKey(view.season, view.week)
  const paused = period && s.pausedWeeks?.includes(period)
  const es = lang === 'es'
  const say = (en: string, spanish: string) => es ? spanish : en
  const all = [...view.hooks.byMatchup.flatMap(m => m.hooks), ...view.hooks.league]
  const review = (stories: StoryHook[], action: 'approve'|'reject'|'clear') =>
    saveSettings({ language: lang, review: { ids: stories.flatMap(h => h.reviewId ? [h.reviewId] : []), action } })
  function controls(h: StoryHook) {
    if (!h.reviewId) return null
    const decision = s.decisions?.[h.reviewId]
    return <div className="af-ss-actions" aria-label={say('Review story','Revisar historia')}>
      <button type="button" className="af-btn af-btn--ghost" disabled={busy} aria-pressed={decision === 'approve'}
        onClick={() => void review([h], decision === 'approve' ? 'clear' : 'approve')}>
        {decision === 'approve' ? say('✓ Approved','✓ Aprobada') : say('Approve','Aprobar')}</button>
      <button type="button" className="af-btn af-btn--ghost" disabled={busy} aria-pressed={decision === 'reject'}
        onClick={() => void review([h], decision === 'reject' ? 'clear' : 'reject')}>
        {decision === 'reject' ? say('Excluded · Undo','Excluida · Deshacer') : say('Exclude','Excluir')}</button>
    </div>
  }
  const preview = view.preview
  const posted = preview && Object.entries(s.posted).filter(([k,row]) => row.hookId === preview.id && (offseason || k === period || k.startsWith(view.season + ':' + view.week + ':'))).map(([,row]) => row)
    .sort((a, b) => b.at.localeCompare(a.at))[0]
  const weekPosted = view.week != null && s.posted[storylineWeekKey(view.season, view.week)]
  const delivery = posted || (preview && justPosted === preview.id) ? 'Posted to league chat'
    : view.autoPostPaused ? 'Automatic posting paused'
      : offseason && s.offseasonAutoPostAt && preview?.event?.significant && preview.event.at >= Date.parse(s.offseasonAutoPostAt)
        && preview.event.at >= Date.now() - 3 * 86_400_000 ? 'Automatic posting enabled for this move'
        : !offseason && s.autoPost && !weekPosted ? 'Weekly auto-post scheduled' : 'Ready to review'

  return (
    <div className="af-ss" data-testid="storyline-studio">
      <p className="af-ch-recipe-desc">
        {t('Stories from your league’s results, roster moves, and player news.')}
      </p>

      <fieldset disabled={busy} className="af-ch-agenda">
        <legend className="af-ch-recipe-label">{say('Editorial desk','Mesa editorial')}</legend>
        <label>{say('Scheduled coverage','Cobertura programada')}{' '}
          <select value={s.mode ?? 'top'} onChange={e => void saveSettings({mode:e.target.value as Settings['mode'],language:lang})}>
            <option value="top">{say('Top story','Historia principal')}</option>
            <option value="matchups">{say('One per matchup + league lead','Una por duelo + titular')}</option>
            <option value="review">{say('Approved stories only','Solo aprobadas')}</option>
            <option value="all">{say('All except excluded','Todas salvo excluidas')}</option>
          </select>
        </label>
        <p>{say('Review approves the original text. Use Post for your edits. Turning on a schedule sends posts under the commissioner’s name.',
          'La aprobación usa el original. Publica las ediciones directamente. Los envíos programados llevan el nombre del comisionado.')}</p>
        <p role="status">{paused ? say('Paused this week','En pausa esta semana') :
          s.seasonOnly != null && s.seasonOnly !== view.season ? say('Season approval expired','Aprobación vencida') :
          (offseason ? s.offseasonAutoPostAt : s.autoPost) ? say('Schedule on','Envío activado') : say('Manual posting only','Solo publicación manual')}</p>
        {s.seasonOnly != null && <button type="button" className="af-btn af-btn--ghost" onClick={() => void saveSettings({seasonOnly:null,mode:'review'})}>
          {say('Remove season limit and require review','Quitar límite de temporada y revisar')}</button>}
        <div className="af-ss-actions">
          {period && <button type="button" className="af-btn af-btn--ghost" onClick={() => void saveSettings({pause:{week:period,paused:!paused}})}>
            {paused ? say('Resume this week','Reanudar esta semana') : say('Skip this week','Omitir esta semana')}</button>}
          <button type="button" className="af-btn af-btn--ghost" disabled={!all.length || all.length > 500}
            onClick={() => void review(all,'approve')}>{say('Approve this batch','Aprobar lote')} ({all.length})</button>
          <button type="button" className="af-btn af-btn--ghost" onClick={() => void saveSettings(s.seasonOnly === view.season && s.mode === 'all'
            ? {mode:'review',seasonOnly:null} : {mode:'all',seasonOnly:view.season,language:lang})}>
            {s.seasonOnly === view.season && s.mode === 'all' ? say('Return to review','Volver a revisión') : say('Approve all for ','Aprobar todo para ')+view.season}</button>
        </div>
        {period && <form key={period + s.themes?.[period]} onSubmit={e => {
          e.preventDefault()
          void saveSettings({theme:{week:period,name:String(new FormData(e.currentTarget).get('title') ?? '')}})
        }}>
          <label>{say('Week theme','Tema semanal')}{' '}<input name="title" maxLength={60} defaultValue={s.themes?.[period] ?? ''} placeholder={say('Rivalry Week','Semana de rivalidad')}/></label>
          <button className="af-btn af-btn--ghost" type="submit">{say('Save theme','Guardar tema')}</button>
        </form>}
      </fieldset>
      {preview && <article className="af-ch-agenda" aria-label="Storyline preview">
        <strong>{t(delivery)}</strong>
        <p>{preview.text}</p>
        {preview.event && <time dateTime={new Date(preview.event.at).toISOString()}>{new Date(preview.event.at).toLocaleDateString(getIntlLocale(lang))}</time>}
        {!offseason && delivery === 'Weekly auto-post scheduled' && <p>
          {WEEKDAY_NAMES[lang][s.weekday]} · {String(s.hour).padStart(2, '0')}:00 · {s.timeZone.replaceAll('_', ' ')}
        </p>}
        {posted && <time dateTime={posted.at}>{new Date(posted.at).toLocaleString(getIntlLocale(lang))}</time>}
        {delivery === 'Posted to league chat' && <Link href={'/league/' + encodeURIComponent(leagueId) + '?view=league_chat'}>{t('Open league chat')}</Link>}
      </article>}
      <p><Link href={'/league/' + encodeURIComponent(leagueId) + '?view=history'}>{t('View season recaps')}</Link></p>
      <details>
        <summary className="af-ch-recipe-label">{t('Posting settings')}</summary>
        <div className="af-ch-agenda">
          {(['mentionManagers','everyoneTrades','allMoves'] as const).map(key => <label key={key} style={{display:'block'}}>
            <input type="checkbox" checked={!!s[key]} disabled={busy} onChange={e=>void saveSettings({[key]:e.target.checked})}/>{' '}
            {key === 'mentionManagers' ? say('Tag participating managers','Mencionar participantes') :
              key === 'everyoneTrades' ? say('@everyone on offseason trades','@everyone en intercambios de pretemporada') :
                say('Every significant offseason move, including immediate native trades (otherwise one daily)','Cada movimiento importante (por defecto uno al día)')}
          </label>)}
          <label>{say('Scheduled Chimmy voice','Voz programada de Chimmy')}{' '}
            <select disabled={busy || s.mode === 'review'} value={s.tone ?? 'template'} onChange={e=>void saveSettings({tone:e.target.value as Settings['tone'],language:lang})}>
              <option value="template">{say('Original','Original')}</option>
              <option value="announcer">{say('Announcer','Narrador')}</option>
              <option value="trash_talk">{say('Trash talk','Pique')}</option>
              <option value="neutral">{say('Neutral','Neutral')}</option>
            </select>
          </label>
          <p>{say('Uses the league’s writing allowance, then falls back to the original.','Usa la cuota de la liga y luego el original.')}</p>
        </div>
        <ul className="af-ch-recipe-list">
          <li data-on={s.autoPost}>
            <div className="af-ch-recipe-body">
              <p className="af-ch-recipe-label">{t('Auto-post storylines')}</p>
              <p className="af-ch-recipe-desc">
                {say('Post the selected coverage to AllFantasy chat at the scheduled time.', 'Publicar la cobertura seleccionada en el chat de AllFantasy a la hora programada.')}
              </p>
              {lastAuto ? (
                <p className="af-ch-recipe-meta">
                  {t('Last auto-post:')} {new Date(lastAuto.at).toLocaleString(getIntlLocale(lang))}
                </p>
              ) : null}
            </div>
            <label className="af-ch-switch">
              <input
                type="checkbox"
                role="switch"
                checked={s.autoPost}
                disabled={busy}
                aria-label={t('Auto-post storylines')}
                data-testid="storyline-autopost-toggle"
                onChange={(e) =>
                  saveSettings(e.target.checked ? { autoPost: true, timeZone: s.enabledByYou ? s.timeZone : browserTimeZone() } : { autoPost: false })
                }
              />
              <span aria-hidden className="af-ch-switch-track">
                <span className="af-ch-switch-thumb" />
              </span>
            </label>
          </li>
          <li><label>
            <input type="checkbox" checked={Boolean(s.offseasonAutoPostAt)} disabled={busy}
              onChange={(event) => void saveSettings({ offseasonAutoPost: event.target.checked })} />{' '}
            {t('Post significant offseason moves automatically')}
          </label></li>
            <li>
              <div className="af-ss-schedule">
                {view.native && canPoll ? <label>
                  <input
                    type="checkbox"
                    checked={s.includePoll}
                    disabled={busy}
                    onChange={(e) => saveSettings({ includePoll: e.target.checked })}
                  />{' '}
                  {t('Include a prediction poll')}
                </label> : null}
                <label>
                  {t('Day')}{' '}
                  <select value={s.weekday} disabled={busy} onChange={(e) => saveSettings({ weekday: Number(e.target.value) })}>
                    {WEEKDAY_NAMES[lang].map((d, i) => (
                      <option key={d} value={i}>
                        {d}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {t('Time')}{' '}
                  <select value={s.hour} disabled={busy} onChange={(e) => saveSettings({ hour: Number(e.target.value) })}>
                    {Array.from({ length: 24 }, (_, h) => (
                      <option key={h} value={h}>
                        {new Date(2020, 0, 1, h).toLocaleTimeString(getIntlLocale(lang), { hour: 'numeric' })}
                      </option>
                    ))}
                  </select>
                </label>
                <span className="af-ch-recipe-meta">{s.timeZone}</span>
              </div>
            </li>
        </ul>
      </details>
      {message ? <p className="af-ch-muted" role="status">{message}</p> : null}

      {/* ── This week's hooks ─────────────────────────────────────── */}
      <h4 className="af-ch-recipe-label af-ss-week">{heading}</h4>
      {!empty ? (
        <div>
          <button type="button" className="af-btn af-btn--ghost" data-testid="storyline-copy-week" onClick={() => void copyWeek()}>
            {copiedWeek ? t('Copied') : t(offseason ? 'Copy offseason stories' : 'Copy the whole week')}
          </button>
          <p className="af-ch-recipe-desc">{t('Every storyline below as plain text, ready to paste into a league chat on any platform.')}</p>
        </div>
      ) : null}
      {empty ? <p className="af-ch-recipe-desc">{t('No recent stories from the league data yet.')}</p> : null}

      {matchupStories.map(({ matchup, hooks }) => (
        <section key={`${matchup.a}|${matchup.b}`} className="af-ss-matchup">
          <h5 className="af-ss-matchup-title">
            {view.teams[matchup.a] ?? '—'} <span className="af-ss-vs">vs</span> {view.teams[matchup.b] ?? '—'}
          </h5>
          {hooks.map((h) => (
            <div key={lang + ':' + (h.reviewId ?? h.id)}><HookCard hook={h} leagueId={leagueId} native={view.native} platform={view.platform} lang={lang} onPosted={setJustPosted} />{controls(h)}</div>
          ))}
        </section>
      ))}

      {view.hooks.league.length > 0 ? (
        <section className="af-ss-matchup">
          <h5 className="af-ss-matchup-title">{t('League-wide')}</h5>
          {view.hooks.league.map((h) => (
            <div key={lang + ':' + (h.reviewId ?? h.id)}><HookCard hook={h} leagueId={leagueId} native={view.native} platform={view.platform} lang={lang} onPosted={setJustPosted} />{controls(h)}</div>
          ))}
        </section>
      ) : null}
    </div>
  )
}

function HookCard({
  hook,
  leagueId,
  native,
  platform,
  lang,
  onPosted,
}: {
  hook: StoryHook
  leagueId: string
  native: boolean
  platform: string
  lang: 'en' | 'es'
  onPosted: (id: string) => void
}) {
  const t = (english: string) => studioCopy(english, lang)
  const [text, setText] = useState(hook.text)
  const [tone, setTone] = useState<Tone>('template')
  const [state, setState] = useState<'idle' | 'rewriting' | 'posting' | 'polling'>('idle')
  const [done, setDone] = useState<{ copied?: boolean; posted?: boolean; poll?: boolean }>({})
  const [note, setNote] = useState<string | null>(null)
  const sources = useMemo(() => [...new Set(hook.facts.map((f) => f.source).filter((s) => s !== 'template'))], [hook.facts])

  async function changeTone(next: Tone) {
    setTone(next)
    setNote(null)
    if (next === 'template') {
      setText(hook.text)
      return
    }
    setState('rewriting')
    try {
      const { response, declined } = await postWithTokenConfirm(
        `/api/leagues/${encodeURIComponent(leagueId)}/storylines/rewrite`,
        { hookId: hook.id, tone: next, lang },
      )
      if (declined) {
        setTone('template')
        return
      }
      const body = (await response.json().catch(() => ({}))) as { text?: string; source?: string; message?: string; error?: string }
      if (!response.ok) {
        setNote(body.message || body.error || t('Could not post.'))
        setTone('template')
        return
      }
      setText(body.text ?? hook.text)
      // A locked or capped league gets the template with the server's reason (already in the right language).
      if (body.source !== 'ai') setNote(body.message || t('Chimmy rewrite did not hold to the facts, so the template is shown instead.'))
    } finally {
      setState('idle')
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(formatForPlatform(text, native ? 'allfantasy' : platform))
      setDone((d) => ({ ...d, copied: true }))
    } catch {
      setNote(formatForPlatform(text, platform))
    }
  }

  async function post() {
    setState('posting')
    setNote(null)
    try {
      const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/storylines`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ action: 'post', hookId: hook.id, text, lang }),
      })
      if (res.ok) {
        setDone((d) => ({ ...d, posted: true }))
        onPosted(hook.id)
      }
      else setNote(t('Could not post.'))
    } finally {
      setState('idle')
    }
  }

  async function addPoll() {
    if (!hook.matchup?.matchupId) return
    setState('polling')
    setNote(null)
    try {
      const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/predictions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ matchupId: hook.matchup.matchupId }),
      })
      const body = (await res.json().catch(() => ({}))) as { error?: string }
      if (res.ok) setDone((d) => ({ ...d, poll: true }))
      else setNote(body.error || t('Could not post.'))
    } finally {
      setState('idle')
    }
  }

  return (
    <article className="af-ss-hook" data-kind={hook.kind} data-testid="storyline-hook">
      <textarea
        className="af-ss-text"
        value={text}
        maxLength={1000}
        rows={3}
        aria-label={t('Edit before posting')}
        onChange={(e) => setText(e.target.value)}
      />
      <div className="af-ss-actions">
        <label className="af-ss-tone">
          {t('Tone')}{' '}
          <select value={tone} disabled={state !== 'idle'} onChange={(e) => void changeTone(e.target.value as Tone)}>
            <option value="template">{t('Template')}</option>
            <option value="announcer">{t('Announcer')}</option>
            <option value="trash_talk">{t('Trash talk')}</option>
            <option value="neutral">{t('Neutral')}</option>
          </select>
        </label>
        <button type="button" className="af-btn af-btn--ghost" onClick={() => void copy()}>
          {done.copied ? t('Copied') : t('Copy')}
        </button>
        <button type="button" className="af-btn" disabled={state !== 'idle' || done.posted} onClick={() => void post()}>
          {done.posted ? t('Posted') : t(native ? 'Post to league chat' : 'Post to AllFantasy chat')}
        </button>
        {native && hook.matchup?.matchupId ? (
          <button type="button" className="af-btn af-btn--ghost" disabled={state !== 'idle' || done.poll} onClick={() => void addPoll()}>
            {done.poll ? t('Poll added') : t('Add poll')}
          </button>
        ) : null}
      </div>
      {state === 'rewriting' ? <p className="af-ch-muted">{t('Rewriting…')}</p> : null}
      {note ? <p className="af-ch-muted" role="status">{note}</p> : null}
      {hook.event?.sourceUrl && <a href={hook.event.sourceUrl} target="_blank" rel="noreferrer noopener">{t('Read publisher source')}</a>}
      {sources.length > 0 ? (
        <p className="af-ss-sources">
          {t('Sources:')} {sources.join(' · ')}
        </p>
      ) : null}
    </article>
  )
}


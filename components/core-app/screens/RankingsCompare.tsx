import { LeagueResultText } from '@/components/core-app/LeagueProgress'
import { COMPARE_PLATFORMS, parseComparePlatform } from '@/lib/core-app/rankings'
import { platformLabel } from '@/lib/core-app/rankingsEngine'
import { TopicTip } from '@/components/core-app/TopicTip'
import Link from 'next/link'
import { getLevelIcon } from '@/lib/rank/levels'
import {
  GRADE_SCALE,
  PLAYER_POSITIONS,
  type CompareData,
  type CompareKind,
  type CompareManager,
  type CompareResult,
  type LeagueCompareData,
  type LeagueCompareSide,
  type PlayerPickData,
  type TeamCompareData,
  type TeamCompareSide,
} from '@/lib/core-app/rankings'
import { PageHeader } from '@/components/core-app/primitives/PageHeader'
import '@/components/core-app/af-rankings-screen.css'
import { messagesFor } from '@/lib/i18n/messages'
import { rankingsCompareMessages } from '@/lib/core-app/messages/rankingsCompare'
import { rankShareCardMessages } from '@/lib/core-app/messages/rankShareCard'
import { scoreParts } from '@/lib/core-app/rankingsScoreText'
import { coreUiCopy } from '@/lib/core-app/coreUiCopy'

/**
 * Compare — handoff 14c, widened from managers to four kinds.
 *
 *   managers  your career against another ranked manager's, normalised
 *   leagues   two of your own league-seasons — the setting and your result
 *   teams     two teams in one league, from that league's standings
 *   players   hands two players to the Player Finder's own side-by-side
 *
 * ⚠ EVERY PICKER IS A PLAIN GET FORM, so a comparison is a URL and the back
 * button behaves. Nothing is compared from numbers the browser sent: the server
 * re-reads both sides from the database on every request.
 *
 * ⚠ HEAD-TO-HEAD RENDERS AS UNANSWERED, NOT AS ZERO. Imported history stores
 * each manager's own season, not who played whom each week.
 */

const KINDS: CompareKind[] = ['managers', 'leagues', 'teams', 'players']

type Copy = typeof rankingsCompareMessages.en

function qs(pairs: Array<[string, string | null | undefined]>): string {
  const p = new URLSearchParams()
  for (const [k, v] of pairs) if (v != null && v !== '') p.set(k, v)
  const s = p.toString()
  return s ? `?${s}` : ''
}

export function RankingsCompare({
  kind,
  result,
  query,
  leagues,
  teams,
  players,
  filterPairs = [],
  lookupPlatform = 'allfantasy',
  compareScope,
  language = 'en',
}: {
  kind: CompareKind
  result: CompareResult | null
  query: string
  leagues: LeagueCompareData | null
  teams: TeamCompareData | null
  players: PlayerPickData | null
  filterPairs?: Array<[string, string]>
  lookupPlatform?: string
  compareScope?: string
  language?: string
}) {
  const m = messagesFor(rankingsCompareMessages, language)
  return (
    <div className="af-rk">
      <PageHeader
        className="af-rk-head"
        titleClassName="af-rk-title"
        subClassName="af-rk-sub"
        actionsClassName="af-rk-headact"
        title={m.title}
        sub={m.sub}
        actions={
          <Link className="af-rk-btn" href={`/core/rankings${qs(filterPairs)}`}>
            {m.back}
          </Link>
        }
      />

      <nav className="af-rk-tabs" aria-label={m.kindsAria}>
        {KINDS.map((k) => (
          <Link
            key={k}
            href={`/core/rankings${qs([['view', 'compare'], ['kind', k === 'managers' ? null : k], ...(k === 'managers' ? filterPairs : [])])}`}
            className="af-rk-tab"
            aria-current={k === kind ? 'page' : undefined}
          >
            {m[`kind_${k}`]}
          </Link>
        ))}
      </nav>

      {kind === 'managers' ? (
        <ManagersCompare
          result={result}
          query={query}
          filterPairs={filterPairs}
          lookupPlatform={lookupPlatform}
          compareScope={compareScope}
          m={m}
          language={language}
        />
      ) : kind === 'leagues' && leagues ? (
        <LeaguesCompare data={leagues} m={m} language={language} />
      ) : kind === 'teams' && teams ? (
        <TeamsCompare data={teams} m={m} language={language} />
      ) : kind === 'players' && players ? (
        <PlayersCompare data={players} m={m} />
      ) : (
        <section className="af-rk-card">
          <p className="af-rk-a">{m.unread}</p>
        </section>
      )}
    </div>
  )
}

/* ─────────────────────────────── managers ───────────────────────────────── */

function ManagersCompare({
  result,
  query,
  filterPairs,
  lookupPlatform,
  compareScope,
  m,
  language,
}: {
  result: CompareResult | null
  query: string
  filterPairs: Array<[string, string]>
  lookupPlatform: string
  compareScope?: string
  m: Copy
  language: string
}) {
  return (
    <>
      <form className="af-rk-search" action="/core/rankings" method="get" aria-label={m.managerFormAria}>
        <input type="hidden" name="view" value="compare" />
        {filterPairs.filter(([key]) => key !== 'careerLeague').map(([k, v]) => (
          <input key={k} type="hidden" name={k} value={v} />
        ))}
        <label className="af-rk-field">
          <span>{m.lookup}</span>
          <select name="lookup" defaultValue={parseComparePlatform(lookupPlatform)}>
            {COMPARE_PLATFORMS.map((platform) => <option key={platform} value={platform}>{platformLabel(platform)}</option>)}
          </select>
        </label>
        <label className="af-rk-field">
          <span>{m.scope}</span>
          <select name="compareScope" defaultValue={compareScope ?? (filterPairs.some(([key]) => key === 'platform') ? 'current' : 'all')}>
            <option value="all">{m.scopeAll}</option>
            <option value="platform">{m.scopePlatform}</option>
            {filterPairs.some(([key]) => key === 'platform') ? <option value="current">{m.scopeCurrent}</option> : null}
          </select>
        </label>
        <label className="af-rk-input">
          <span aria-hidden="true">@</span>
          <input type="text" name="user" defaultValue={query} placeholder={m.usernameHint} aria-label={m.usernameAria} autoComplete="off" />
        </label>
        <button type="submit" className="af-rk-btn af-rk-btn--primary">
          {m.compare}
        </button>
      </form>

      {result == null ? (
        <section className="af-rk-card">
          <p className="af-rk-a">
            {m.managerPrompt}
          </p>
        </section>
      ) : !result.ok ? (
        <section className="af-rk-card">
          <h2 className="af-rk-q">{m.none}</h2>
          <p className="af-rk-a">{result.message}</p>
          {result.reason === 'not-found' ? (
            <p className="af-rk-note">
              {m.noneNote}
            </p>
          ) : null}
        </section>
      ) : (
        <ManagersBody data={result.data} m={m} language={language} />
      )}
    </>
  )
}

function ManagerCard({ manager, side, m }: { manager: CompareManager; side: 'you' | 'them'; m: Copy }) {
  return (
    <section className={`af-rk-card${side === 'you' ? ' af-rk-card--you' : ''}`}>
      <div className="af-rk-vsman">
        {manager.avatarUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img className="af-rk-crest" src={manager.avatarUrl} alt="" width={54} height={54} />
        ) : (
          <span className="af-rk-crest" aria-hidden="true">
            {getLevelIcon(manager.tierGroup)}
          </span>
        )}
        <div style={{ minWidth: 0 }}>
          <p className="af-rk-vsname">
            @{manager.handle}
            {side === 'you' ? <span className="af-rk-sr">{m.you}</span> : null}
          </p>
          <p className="af-rk-vsmeta">
            {m.managerMeta(manager.level, manager.levelName, manager.leagueSeasons, manager.confidence)}
          </p>
        </div>
        <div className="af-rk-vsgrade">
          <b aria-label={m.gradeAria(manager.grade)}>{manager.grade}</b>
          <span>{manager.gradeScore == null ? '—' : manager.gradeScore.toFixed(1)}</span>
        </div>
      </div>
    </section>
  )
}

function ManagersBody({ data, m, language }: { data: CompareData; m: Copy; language: string }) {
  const narrowed = data.filtersLabel !== messagesFor(rankShareCardMessages, language).allLeagues
  const pct = (v: number | null) => (v == null ? 0 : Math.max(0, Math.min(100, Math.round(v * 100))))
  return (
    <>
      <div className="af-rk-vs">
        <ManagerCard manager={data.you} side="you" m={m} />
        <div className="af-rk-vsmid" aria-hidden="true">
          <b>VS</b>
          <span className="af-rk-cellsub">{data.filtersLabel}</span>
        </div>
        <ManagerCard manager={data.them} side="them" m={m} />
      </div>

      <p className="af-rk-note af-rk-mono">
        {m.gradeScale(GRADE_SCALE.map((g) => `${g.grade} ${g.min === 0 ? m.below : g.min}`).join(' · '))}
        <TopicTip topic="letterGrade" />
      </p>

      <section className="af-rk-card" style={{ padding: 0 }}>
        <div className="af-rk-tablewrap" role="region" aria-label={m.careerAria} tabIndex={0}>
          <table className="af-rk-table">
            <caption className="af-rk-sr">
              {m.against(`@${data.you.handle}`, `@${data.them.handle}`)}, {data.filtersLabel}
            </caption>
            <thead>
              <tr>
                <th scope="col" style={{ textAlign: 'right' }}>
                  @{data.you.handle}
                </th>
                <th scope="col" style={{ textAlign: 'center' }}>
                  {m.measure}
                </th>
                <th scope="col">@{data.them.handle}</th>
              </tr>
            </thead>
            <tbody>
              {data.metrics.map((row) => (
                <tr key={row.label} className={row.signature ? 'sig' : undefined}>
                  <td className={`n${row.leader === 'you' ? ' lead' : ''}`}>
                    {row.you}
                    {row.leader === 'you' ? <span className="af-rk-sr">{m.leads}</span> : null}
                  </td>
                  <th scope="row" style={{ textAlign: 'center', color: 'var(--muted)', fontWeight: 600 }}>
                    {row.label}
                    {row.note || row.unavailable ? <span className="af-rk-cellsub">{row.unavailable ?? row.note}</span> : null}
                  </th>
                  <td className={`n${row.leader === 'them' ? ' lead' : ''}`} style={{ textAlign: 'left' }}>
                    {row.them}
                    {row.leader === 'them' ? <span className="af-rk-sr">{m.leads}</span> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <div className="af-rk-cmpfoot">
        <div className="af-rk-col">
          <section className="af-rk-card">
            <p className="af-rk-eyebrow">
              {m.seasons}
              <span className="af-rk-spacer" />
              <span>{m.seasonsNote}</span>
            </p>
            {data.sharedSeasons.length === 0 ? (
              <p className="af-rk-empty">{m.seasonsNone(narrowed ? data.filtersLabel : null)}</p>
            ) : (
              <div className="af-rk-tablewrap" role="region" aria-label={m.seasons} tabIndex={0}>
                <table className="af-rk-table">
                  <thead>
                    <tr>
                      <th scope="col">{m.season}</th>
                      <th scope="col">@{data.you.handle}</th>
                      <th scope="col">@{data.them.handle}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.sharedSeasons.map((s) => (
                      <tr key={s.season}>
                        <th scope="row" className="af-rk-mono">
                          {s.season}
                        </th>
                        <td className={s.youScore != null && s.themScore != null && s.youScore > s.themScore ? 'af-rk-tone-good' : undefined}>
                          {s.you} · {s.youScore == null ? '—' : s.youScore.toFixed(1)}
                        </td>
                        <td className={s.youScore != null && s.themScore != null && s.themScore > s.youScore ? 'af-rk-tone-good' : undefined}>
                          {s.them} · {s.themScore == null ? '—' : s.themScore.toFixed(1)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="af-rk-note">{m.seasonsFoot}</p>
          </section>

          <section className="af-rk-card">
            <p className="af-rk-eyebrow">
              {m.shared}
              <span className="af-rk-spacer" />
              <span>{data.sharedLeagues.length}</span>
            </p>
            {data.sharedLeagues.length === 0 ? (
              <p className="af-rk-empty">{m.sharedNone}</p>
            ) : (
              <div className="af-rk-tablewrap" role="region" aria-label={m.sharedAria} tabIndex={0}>
                <table className="af-rk-table">
                  <thead>
                    <tr>
                      <th scope="col">{m.league}</th>
                      <th scope="col">@{data.you.handle}</th>
                      <th scope="col">@{data.them.handle}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.sharedLeagues.map((l, i) => (
                      <tr key={`${l.season}-${l.league}-${i}`}>
                        <th scope="row">
                          {l.league}
                          <span className="af-rk-cellsub">{l.season}</span>
                        </th>
                        <td>{l.you}</td>
                        <td>{l.them}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>

        <div className="af-rk-col">
          {data.verdict ? (
            <section className="af-rk-card">
              <p className="af-rk-eyebrow">{m.verdict}</p>
              <p className="af-rk-verdict-h">{data.verdict.headline}</p>
              <p className="af-rk-a">{data.verdict.body}</p>
            </section>
          ) : null}
          <section className="af-rk-card">
            <p className="af-rk-eyebrow">{m.headToHead}</p>
            <p className="af-rk-empty">{data.headToHeadNote}</p>
          </section>
          <section className="af-rk-card">
            <p className="af-rk-eyebrow">{m.conversion}</p>
            {(['you', 'them'] as const).map((side) => (
              <div className="af-rk-ratebar" key={side}>
                <div className="af-rk-ratebar-l">
                  <span>@{data[side].handle}</span>
                  <b>{data.titleRate[side] == null ? '—' : `${pct(data.titleRate[side])}%`}</b>
                </div>
                <div className="af-rk-split" aria-hidden="true">
                  <i className={side} style={{ width: `${pct(data.titleRate[side])}%` }} />
                </div>
              </div>
            ))}
            <p className="af-rk-note">{m.conversionNote}</p>
          </section>
        </div>
      </div>
    </>
  )
}

/* ──────────────────────────────── leagues ───────────────────────────────── */

function LeagueSelect({
  name,
  label,
  value,
  options,
  prompt,
}: {
  name: string
  label: string
  value: string | null
  options: LeagueCompareData['options']
  prompt: string
}) {
  const seasons = [...new Set(options.map((o) => o.season))]
  return (
    <label className="af-rk-field af-rk-field--wide">
      <span>{label}</span>
      <select name={name} defaultValue={value ?? ''}>
        <option value="">{prompt}</option>
        {seasons.map((season) => (
          <optgroup key={season} label={String(season)}>
            {options
              .filter((o) => o.season === season)
              .map((o) => (
                <option key={o.key} value={o.key}>
                  {o.label}
                </option>
              ))}
          </optgroup>
        ))}
      </select>
    </label>
  )
}

function LeaguesCompare({ data, m, language }: { data: LeagueCompareData; m: Copy; language: string }) {
  if (!data.signedIn) {
    return (
      <section className="af-rk-card">
        <p className="af-rk-a">{m.leaguesOut}</p>
      </section>
    )
  }
  const sides = [data.a, data.b].filter((s): s is LeagueCompareSide => s != null)
  const parts = sides.map((s) => scoreParts(s.score, language))
  return (
    <>
      <form className="af-rk-filters" action="/core/rankings" method="get" aria-label={m.leaguesFormAria}>
        <input type="hidden" name="view" value="compare" />
        <input type="hidden" name="kind" value="leagues" />
        <LeagueSelect name="a" label={m.firstSeason} value={data.a?.key ?? null} options={data.options} prompt={m.pickSeason} />
        <LeagueSelect name="b" label={m.secondSeason} value={data.b?.key ?? null} options={data.options} prompt={m.pickSeason} />
        <div className="af-rk-filter-actions">
          <button type="submit" className="af-rk-btn af-rk-btn--primary">
            {m.compare}
          </button>
        </div>
      </form>
      {data.options.length === 0 ? (
        <p className="af-rk-empty">{m.leaguesEmpty}</p>
      ) : sides.length < 2 ? (
        <p className="af-rk-empty">{m.leaguesPrompt}</p>
      ) : (
        <section className="af-rk-card" style={{ padding: 0 }}>
          <div className="af-rk-tablewrap" role="region" aria-label={m.leaguesAria} tabIndex={0}>
            <table className="af-rk-table">
              <caption className="af-rk-sr">
                {m.against(sides[0].title, sides[1].title)}
              </caption>
              <thead>
                <tr>
                  <th scope="col">{m.measure}</th>
                  <th scope="col">{sides[0].title}</th>
                  <th scope="col">{sides[1].title}</th>
                </tr>
              </thead>
              <tbody>
                {sides[0].facts.map((f, i) => (
                  <tr key={f.label}>
                    <th scope="row">{f.label}</th>
                    <td>{f.value}</td>
                    <td>{sides[1].facts[i]?.value ?? '—'}</td>
                  </tr>
                ))}
                {parts[0].map((c, i) => {
                  const other = parts[1][i]
                  const lead =
                    c.credit != null && other?.credit != null && c.credit !== other.credit ? (c.credit > other.credit ? 0 : 1) : null
                  return (
                    <tr key={c.key} className={c.key === 'titles' ? 'sig' : undefined}>
                      <th scope="row">
                        {c.label}
                        <span className="af-rk-cellsub">{m.yourResult}</span>
                      </th>
                      <td className={lead === 0 ? 'af-rk-tone-good' : undefined}>{c.value}</td>
                      <td className={lead === 1 ? 'af-rk-tone-good' : undefined}>{other?.value ?? '—'}</td>
                    </tr>
                  )
                })}
                <tr className="sig">
                  <th scope="row">{m.seasonScore}</th>
                  <td className="af-rk-mono">{sides[0].score.score == null ? '—' : sides[0].score.score.toFixed(1)}</td>
                  <td className="af-rk-mono">{sides[1].score.score == null ? '—' : sides[1].score.score.toFixed(1)}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p className="af-rk-note" style={{ padding: '0 16px 16px' }}>
            {m.leaguesFoot}
          </p>
        </section>
      )}
    </>
  )
}

/* ───────────────────────────────── teams ────────────────────────────────── */

function TeamsCompare({ data, m, language }: { data: TeamCompareData; m: Copy; language: string }) {
  const sides = [data.a, data.b].filter((s): s is TeamCompareSide => s != null)
  return (
    <>
      <form className="af-rk-filters" action="/core/rankings" method="get" aria-label={m.teamsFormAria}>
        <input type="hidden" name="view" value="compare" />
        <input type="hidden" name="kind" value="teams" />
        <label className="af-rk-field af-rk-field--wide">
          <span>{m.league}</span>
          <select name="league" defaultValue={data.leagueId ?? ''}>
            <option value="">{m.pickLeague}</option>
            {data.leagues.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name} · {l.season}<LeagueResultText id={l.id} />
              </option>
            ))}
          </select>
        </label>
        {data.teams.length > 0 ? (
          <>
            {(['a', 'b'] as const).map((k, i) => (
              <label key={k} className="af-rk-field">
                <span>{i === 0 ? m.firstTeam : m.secondTeam}</span>
                <select name={k} defaultValue={data[k]?.rosterId ?? ''}>
                  <option value="">{m.pickTeam}</option>
                  {data.teams.map((t) => (
                    <option key={t.rosterId} value={t.rosterId}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </>
        ) : null}
        <div className="af-rk-filter-actions">
          <button type="submit" className="af-rk-btn af-rk-btn--primary">
            {data.teams.length > 0 ? m.compare : m.loadTeams}
          </button>
        </div>
      </form>

      {data.reason ? (
        <p className="af-rk-empty">{coreUiCopy(data.reason, language)}</p>
      ) : !data.leagueId ? (
        <p className="af-rk-empty">
          {data.leagues.length === 0 ? m.noLeagues : m.teamsPrompt}
        </p>
      ) : sides.length < 2 ? (
        <p className="af-rk-empty">{m.teamsPick(data.leagueName)}</p>
      ) : (
        <section className="af-rk-card" style={{ padding: 0 }}>
          <div className="af-rk-tablewrap" role="region" aria-label={m.teamsAria} tabIndex={0}>
            <table className="af-rk-table">
              <caption className="af-rk-sr">
                {m.teamsCaption(sides[0].name, sides[1].name, data.leagueName)}
              </caption>
              <thead>
                <tr>
                  <th scope="col">{data.leagueName}</th>
                  <th scope="col">
                    {sides[0].name}
                    {sides[0].isYou ? m.you : ''}
                  </th>
                  <th scope="col">
                    {sides[1].name}
                    {sides[1].isYou ? m.you : ''}
                  </th>
                </tr>
              </thead>
              <tbody>
                {sides[0].facts.map((f, i) => {
                  const g = sides[1].facts[i]
                  const lead = f.raw != null && g?.raw != null && f.raw !== g.raw ? ((f.raw > g.raw) === f.higherIsBetter ? 0 : 1) : null
                  return (
                    <tr key={f.label}>
                      <th scope="row">{f.label}</th>
                      <td className={lead === 0 ? 'af-rk-tone-good' : undefined}>{f.value}</td>
                      <td className={lead === 1 ? 'af-rk-tone-good' : undefined}>{g?.value ?? '—'}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <p className="af-rk-note" style={{ padding: '0 16px 16px' }}>
            {m.teamsFoot}
          </p>
        </section>
      )}
    </>
  )
}

/* ──────────────────────────────── players ───────────────────────────────── */

function PlayersCompare({ data, m }: { data: PlayerPickData; m: Copy }) {
  const pick = (side: 'a' | 'b', ref: string) =>
    `/core/rankings${qs([
      ['view', 'compare'],
      ['kind', 'players'],
      ['pos', data.position],
      ['qa', data.qa],
      ['qb', data.qb],
      ['a', side === 'a' ? ref : data.a],
      ['b', side === 'b' ? ref : data.b],
    ])}`
  const list = (side: 'a' | 'b') => {
    const matches = side === 'a' ? data.matchesA : data.matchesB
    const q = side === 'a' ? data.qa : data.qb
    const chosen = side === 'a' ? data.a : data.b
    if (q.length < 2) return <p className="af-rk-note">{m.twoLetters}</p>
    if (matches.length === 0) {
      return <p className="af-rk-empty">{m.noPlayer(data.position, q)}</p>
    }
    return (
      <ul className="af-rk-leaguepick" aria-label={side === 'a' ? m.firstResults : m.secondResults}>
        {matches.map((player) => (
          <li key={player.ref}>
            <Link href={pick(side, player.ref)} aria-current={chosen === player.ref ? 'true' : undefined} scroll={false}>
              <b>{player.name}</b>
              <small>
                {[player.position, player.team, player.sport].filter(Boolean).join(' · ')}
                {player.rosteredIn != null ? m.rostered(player.rosteredIn) : ''}
              </small>
            </Link>
          </li>
        ))}
      </ul>
    )
  }
  return (
    <>
      <form className="af-rk-filters" action="/core/rankings" method="get" aria-label={m.playersFormAria}>
        <input type="hidden" name="view" value="compare" />
        <input type="hidden" name="kind" value="players" />
        <label className="af-rk-field">
          <span>{m.position}</span>
          <select name="pos" defaultValue={data.position ?? ''}>
            <option value="">{m.any}</option>
            {PLAYER_POSITIONS.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </label>
        <label className="af-rk-field af-rk-field--wide">
          <span>{m.firstPlayer}</span>
          <input type="search" name="qa" defaultValue={data.qa} placeholder={m.nameHint} autoComplete="off" />
        </label>
        <label className="af-rk-field af-rk-field--wide">
          <span>{m.secondPlayer}</span>
          <input type="search" name="qb" defaultValue={data.qb} placeholder={m.nameHint} autoComplete="off" />
        </label>
        <div className="af-rk-filter-actions">
          <button type="submit" className="af-rk-btn af-rk-btn--primary">
            {m.search}
          </button>
        </div>
      </form>
      <div className="af-rk-cmpfoot af-rk-cmpfoot--even">
        <section className="af-rk-card">
          <p className="af-rk-eyebrow">{m.firstPlayer}</p>
          {list('a')}
        </section>
        <section className="af-rk-card">
          <p className="af-rk-eyebrow">{m.secondPlayer}</p>
          {list('b')}
        </section>
      </div>
      <section className="af-rk-card">
        {data.compareHref ? (
          <Link className="af-rk-btn af-rk-btn--primary" href={data.compareHref}>
            {m.openFinder}
          </Link>
        ) : (
          <p className="af-rk-a">{m.playersPrompt}</p>
        )}
      </section>
    </>
  )
}

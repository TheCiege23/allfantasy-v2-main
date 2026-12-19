import { TRADE_CONFIDENCE_MIN_SAMPLE } from '@/lib/decision-os/trade/letterCalibration'
import { keeperCoverage, nextEligible, outcomeCounts } from './forecastVerification'
import type { ForecastAccuracyRecord } from './forecastAccuracy'

const escapeText = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const count = (n: number) => n.toLocaleString('en-US')
type Group = ForecastAccuracyRecord['cohorts'][number]
const metric = { matchup: 'Matchup wins', playoff: 'Playoffs', title: 'Championships' }

function details(c: Group, i: number) {
  const stats = [
    [c.metric === 'matchup' ? 'Matchups' : 'Team forecasts', count(c.n)],
    ['Brier score', c.brier.toFixed(4)], ['Baseline', c.baseline.toFixed(4)],
    ...(c.mae == null ? [] : [['Mean error', c.mae.toFixed(2) + ' pts']]),
  ]
  return `<section id="group-${i}" ${i ? 'hidden' : ''}>
    <div class="stats">${stats.map(([k,v]) => `<div><small>${k}</small><b>${v}</b></div>`).join('')}</div>
    <p>Lower Brier scores are better. The baseline gives ${c.metric === 'matchup'
      ? 'each team a 50% chance. Mean error is the average absolute miss per team in fantasy points.'
      : 'each team the same chance based on the number of available spots.'}</p>
    ${c.sport !== 'NFL' ? '<p>Fantrax head-to-head points only. Each forecast precedes the league’s period start. Both teams have scores updated after the close. Treat small samples as exploratory.</p>' : ''}
    <h2>Forecast vs. result</h2>
    ${c.metric === 'matchup' && c.expectedPct != null && c.observedPct != null ?
      `<p>Favorites were projected to win <strong>${c.expectedPct.toFixed(1)}%</strong> of games. They won <strong>${c.observedPct.toFixed(1)}%</strong>.</p>` : ''}
    <p>${c.metric === 'matchup' ? 'Each matchup counts once, from the favorite’s side. A 50–50 game uses a fixed team order.' :
      'Each row groups similar forecast probabilities. A team can appear in more than one week.'}</p>
    <div class="legend"><span>Predicted</span><span>Actual</span></div>
    ${c.byChance.map(r => `<div class="row">
      <div><b>${r.from}–${r.from+10}%</b><small>n = ${count(r.teams)}</small></div>
      <div class="bars"><i style="width:${r.stated}%"></i><i style="width:${r.happened}%"></i></div>
      <div class="numbers"><span>${r.stated.toFixed(1)}%</span><span>${r.happened.toFixed(1)}%</span></div>
    </div>`).join('')}
    <details><summary>Scores by period</summary>
    <table><thead><tr><th>${c.sport === 'NFL' ? 'Week' : 'Period'}</th><th>Sample</th><th>Brier</th><th>Baseline</th></tr></thead>
    <tbody>${c.byWeek.map(w => `<tr><td>${w.week}</td><td>${count(w.teams)}</td><td>${w.brier.toFixed(4)}</td><td>${w.guessBrier.toFixed(4)}</td></tr>`).join('')}</tbody></table></details>
  </section>`
}

type Replay = { baseline?: ForecastAccuracyRecord }
const utc = (value: string) => escapeText(value.slice(0,16).replace('T',' ')) + ' UTC'

function changes(data: ForecastAccuracyRecord, replay?: Replay) {
  const saved = replay ? replay.baseline : data
  const last = saved?.scheduledChecks?.at(-1)
  const comparison = replay?.baseline ? {
    before: outcomeCounts(replay.baseline), after: outcomeCounts(data),
    addedWeeks: data.finished.filter(w => !replay.baseline!.finished.includes(w)),
  } : replay ? undefined : last
  const rows = [
    ['nfl','NFL matchups'], ['other','Other matchups'], ['trades','Graded deals'], ['titleForecasts','Title forecasts'],
  ] as const
  return `<article><h2>${replay ? 'Replay vs. saved' : 'Scheduled grading'}</h2>
    ${saved ? `<p>Saved ${utc(saved.gradedAt)}. Eligible again from ${utc(nextEligible(saved.gradedAt))}.</p>` : '<p>No matching stored report.</p>'}
    ${last ? `<p>Verified scheduled refresh on ${utc(last.gradedAt)} following ${utc(last.previous)}.</p>` :
        '<p>No verified scheduled refresh recorded yet.</p>'}
    ${comparison ? `<table><thead><tr><th>Outcomes</th><th>${replay ? 'Saved' : 'Before'}</th><th>${replay ? 'Replay' : 'After'}</th></tr></thead><tbody>
      ${rows.map(([key,label]) => `<tr><td>${label}</td><td>${count(comparison.before[key])}</td><td>${count(comparison.after[key])}</td></tr>`).join('')}
      </tbody></table><p>${comparison.addedWeeks.length ? 'Additional finished NFL weeks include ' + comparison.addedWeeks.join(', ') + '.' : 'No additional NFL weeks have finished.'} Counts can change as earlier scores or eligibility rules change.</p>` : ''}
    </article>`
}

type KeeperStudy = NonNullable<ForecastAccuracyRecord['keeperReview']>
function keeperTable(review: KeeperStudy) {
  const rows = [review.historical, review.reserved]
  if (!rows.some(Boolean)) return ''
  return `<h3>Same games, two forecasts</h3>
    <p>The halfway test cuts the distance to 50% in half. An 80% favorite becomes a 65% favorite. Lower Brier scores are better. A coin flip scores 0.2500.</p>
    <table><thead><tr><th>Weeks</th><th>Games</th><th>v2</th><th>Halfway</th></tr></thead>
    <tbody>${rows.map((s,i) => `<tr><td>${i ? '16–18' : '1–14'}</td>${s ?
      `<td>${count(s.n)}</td><td>${s.brier.toFixed(4)}</td><td>${s.halfway?.toFixed(4) ?? '—'}</td>` :
      '<td colspan="3">No scores yet</td>'}</tr>`).join('')}</tbody></table>
    ${rows.map((s,i) => s ? `<p><strong>${i ? 'Reserved games' : 'Historical games'}</strong> · Favorites won ${s.actual.toFixed(2)}% against a v2 forecast of ${s.expected.toFixed(2)}%.</p>` : '').join('')}
    <details><summary>Weekly comparison</summary>
    <table><thead><tr><th>Week</th><th>Games</th><th>v2</th><th>Halfway</th></tr></thead>
    <tbody>${review.weekly.map(({week,score}) => `<tr><td>${week}</td><td>${count(score.n)}</td><td>${score.brier.toFixed(4)}</td><td>${score.halfway?.toFixed(4) ?? '—'}</td></tr>`).join('')}</tbody></table>
    <p>Week 15 had started before this test was planned. It stays out of both groups. The historical comparison is exploratory.</p></details>`
}

function tradeBreakdown(trades: ForecastAccuracyRecord['trades']) {
  const coverage = trades.coverage
  if (!coverage) return ''
  const real = trades.byLetter.filter(t => t.completed)
  const neutral = real.reduce((n,t) => n+t.neutral,0)
  const missing = real.reduce((n,t) => n+t.missing,0)
  const rows = [
    ['Unlinked scenarios',coverage.scenarios], ['Awaiting processing',coverage.pending],
    ['No verified transfer',coverage.excluded], ['No next period',coverage.noPeriod],
    ['Period in progress or upcoming',coverage.waiting], ['Unsupported bundles',coverage.unsupported],
    ['Missing player scores',missing], ['Neutral results',neutral],
    ['Directional results',coverage.eligible-neutral-missing],
  ] as const
  return `<details><summary>Account for every evaluation</summary>
    <table><thead><tr><th>Status</th><th>Count</th></tr></thead><tbody>
      ${rows.map(([label,n]) => `<tr><td>${label}</td><td>${count(n)}</td></tr>`).join('')}
    </tbody></table></details>`
}

function followUp(data: ForecastAccuracyRecord) {
  const review = data.keeperReview
  const result = review?.result
  if (!review) return ''
  const { periods, complete } = keeperCoverage(review)
  return `<article id="keeper"><h2>NFL keeper check</h2>
    <p>Weeks 16–18 · Only v2 forecasts saved from December 19, 2026 UTC until kickoff qualify for the reserved comparison.</p>
    <div class="stats">${periods.map(p => `<div><small>Week ${p.week}</small><b>${p.status === 'Graded' ? count(p.n) + ' games' : p.status}</b></div>`).join('')}</div>
    ${result ? `<p>${count(result.n)} matchups · Brier ${result.brier.toFixed(4)} · Baseline ${result.baseline.toFixed(4)} · ${result.mae?.toFixed(2)} pts mean absolute error.</p>` : ''}
    ${keeperTable(review)}
    <p>${complete ? 'All three weeks have scores. Compare the result with the baseline and validate any adjustment on separate games.' :
      'Keep the model unchanged until all three weeks have qualifying games.'}</p>
    </article>`
}

/** Offline owner review. Only aggregate counts and rates reach the page. */
export function accuracyReport(data: ForecastAccuracyRecord, theme: string, publicationPreview = false, replay?: Replay): string {
  // Draft for owner review only. Include established NFL matchup samples and no internal operational data.
  const cohorts = data.cohorts.filter(c => !publicationPreview ||
    (c.sport === 'NFL' && c.metric === 'matchup' && c.n >= 100 && c.model === 'history_normal_v2' &&
      ['redraft','dynasty','keeper','specialty'].includes(c.format))).sort((a,b) => b.n-a.n)
  if (!cohorts.length) throw new Error('No eligible cohorts for this report')
  const trades = data.trades
  const groups = cohorts.map((c,i) => `<option value="${i}">${escapeText([c.sport, c.metric === 'matchup' ? 'Wins' : metric[c.metric], c.format, c.model.replace(/^history_normal_/, '')].join(' · '))}</option>`)
  const decided = trades.byLetter.filter(r => r.completed).reduce((n,r) => n + r.decided,0)
  return `<!doctype html><html lang="en" data-mode="dark"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>AllFantasy · Forecast accuracy</title>
<style>
${theme}
*{box-sizing:border-box}
body{margin:0;background:var(--af-field-art) center top/1100px auto no-repeat,var(--bg);color:var(--text);font:500 16px/1.5 var(--af-body-face)}
main{max-width:900px;margin:auto;padding:24px clamp(12px,4vw,32px) 64px}
header,.legend,.row,.stats{display:flex;align-items:center;justify-content:space-between;gap:12px}
header{line-height:1.6;font-weight:900;letter-spacing:-.02em;font-size:20px}
.brand{display:flex;align-items:center;gap:9px}.brand:before{content:'';display:block;background:var(--brand-shield) center/contain no-repeat;width:44px;height:48px}
.brand small{font:700 12px/1.4 var(--af-body-face);color:var(--muted);letter-spacing:.018em}
html[data-mode=dark]{--text:#f4f9fc;--muted:#adc2d8;--accent:#64e6ff;--bg:#06111e;--surface:#0b2034;--line:#28445c;--line2:#35546c}
html[data-mode=dark] body{background:var(--af-field-art) right top/1100px auto no-repeat,radial-gradient(ellipse 64% 670px at 79% 340px,#0c3953,transparent 70%),var(--bg)}
h1,h2{font:400 clamp(32px,7vw,62px)/1.12 var(--af-display-face);text-transform:uppercase;margin:6px 0 12px}
h2{font-size:clamp(22px,4vw,30px);margin-top:22px}
h1{font-size:clamp(48px,6.2vw,86px);margin:24px 0 32px;line-height:1.14}
@media(max-width:760px){h1{font-size:clamp(36px,11vw,68px)}header{font-size:18px}}
h1+p{font-size:clamp(17px,1.45vw,22px);line-height:1.55;font-weight:400;max-width:43ch;margin:0 0 28px}
html[data-mode=dark] h1+p{color:#bdd0df}
h1 em{display:block;width:fit-content;color:var(--accent);font:400 1.43em/1.13 var(--af-script-face);text-transform:none;transform:rotate(-4deg) skewX(-3deg);margin-top:.09em}
html[data-mode=dark] h1 em{text-shadow:0 4px #0b4263}
p,small{color:var(--muted);font-size:14px}p{max-width:73ch}
small,b,.numbers span{display:block}
button,select{font:700 15px var(--af-body-face);background:var(--surface);color:var(--text);border:1px solid var(--line2);border-radius:12px;min-height:44px;padding:9px 12px;cursor:pointer}
select{display:block;width:100%;margin:6px 0 14px;color:var(--accent)}
:focus-visible{outline:3px solid var(--accent);outline-offset:3px}
label,summary{font-size:14px;font-weight:700}
section,article{padding:clamp(12px,3vw,24px);border:1px solid var(--line);border-radius:18px;background:var(--surface);margin-bottom:16px}
article h2{margin-top:0}
${publicationPreview ? '' : `h3{font:800 19px/1.25 var(--af-body-face);margin:24px 0 0}
nav{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 22px}
nav a{display:inline-flex;align-items:center;padding:8px 12px;min-height:44px;border-radius:12px;border:1px solid var(--line2);background:var(--surface);font:700 14px var(--af-body-face);color:var(--accent);text-decoration:none}
nav a:hover{text-decoration:underline}article,h2{scroll-margin-top:18px}
#keeper{background:radial-gradient(ellipse at top right,color-mix(in srgb,var(--accent) 10%,transparent),transparent 55%),var(--surface)}
#keeper .stats,#titles .stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));align-items:end;gap:6px}
#keeper .stats b,#keeper .stats div:first-child b{font:700 clamp(12px,3vw,17px)/1.6 'JetBrains Mono',monospace;color:var(--accent)}
#trades{margin-top:26px;padding-top:20px;border-top:1px solid var(--line)}
`}
article p{overflow-wrap:anywhere}
@media(max-width:420px){select{font-size:13px;padding-inline:6px}header{gap:6px}.brand{gap:5px}.brand:before{width:34px}button{padding:8px}}
.stats{flex-wrap:wrap;justify-content:flex-start}
.stats div{flex:1 1 110px}
.stats b,.numbers,td{font:700 14px/1.5 'JetBrains Mono',monospace}
.stats b{font-size:clamp(17px,3vw,22px)}
.stats div:first-child b{font:400 24px/1.3 var(--af-marker-face);color:var(--accent)}
.legend{justify-content:flex-end;font-weight:700;font-size:13px;padding:6px 0}
.legend span:first-child,.numbers span:first-child,summary{color:var(--accent)}
.legend span+span,.numbers span+span{color:var(--good)}
.row{border-top:1px solid var(--line);padding:10px 0}
.row>div:first-child{width:84px;font-size:14px}
.row small{font-size:12px}
.bars{flex:1;min-width:0;display:grid;gap:8px}
i{display:block;border-radius:0 8px 8px 0;height:10px;background:var(--accent)}
i+i{background:var(--good)}
.numbers{text-align:right}
summary{cursor:pointer;line-height:24px;padding-block:10px}
table{width:100%;border-collapse:collapse;text-align:right;font-size:13px}
td,th{padding:7px 2px;border-top:1px solid var(--line);font-size:13px}
td:first-child,th:first-child{text-align:left}
@media(max-width:520px){.stats div{flex-basis:42%}.row{gap:6px}td,th{font-size:12px}}
</style>
<body><main>
<header><div class="brand"><div>AllFantasy<small>${publicationPreview ? 'Draft preview' : 'Private review'}</small></div></div><button type="button" id="theme">Light mode</button></header>
<h1>Forecast <em>Accuracy</em></h1>
<p>${data.season} ${publicationPreview ? 'NFL' : 'season'} · ${replay && !publicationPreview ? 'Read-only replay' : 'Saved'} from ${escapeText(data.gradedAt.slice(0,10))} UTC. ${publicationPreview ? 'NFL v2 forecasts saved before kickoff. Only groups with at least 100 verified matchups are shown. Results describe past performance.' : 'Compare each score with its own baseline. Games and periods differ by sport and model.'}</p>
${publicationPreview ? '' : `<nav aria-label="Outcome checks">${data.keeperReview ? '<a href="#keeper">Keeper odds</a>' : ''}<a href="#titles">Championships</a><a href="#trades">Trades</a></nav>`}
<label for="pick">Forecast, league format and model</label>
<select id="pick">${groups.join('')}</select>
<div aria-live="polite">${cohorts.map(details).join('')}</div>
${publicationPreview ? `<article><h2>How we count</h2><p>We check both teams’ forecasts against matching final scores in finished weeks. We exclude ties and weeks with multiple games per team. The same team may appear in multiple weeks.</p></article>` : `${changes(data,replay)}${followUp(data)}
<article id="titles"><h2>NFL championship odds</h2>
${data.titles ? `<div class="stats"><div><small>Complete fields</small><b>${count(data.titles.fields)}</b></div>
<div><small>Awaiting winner</small><b>${count(data.titles.awaitingChampion)}</b></div>
<div><small>Graded leagues</small><b>${count(data.titles.graded)}</b></div></div>
<p>Each league contributes its last complete forecast before the playoffs.${data.titles.unmatchedChampion ? ' Unmatched winners · ' + count(data.titles.unmatchedChampion) : ''}${data.titles.awaitingPeriod ? ' Awaiting a finished opening week · ' + count(data.titles.awaitingPeriod) : ''}</p>` : ''}
<p>${cohorts.some(c=>c.metric==='title') ? 'Select Championships above to review the last full forecast before the playoffs.' :
'No title accuracy estimate yet. A confirmed winner must match a team in the forecast.'}</p>
<h2 id="trades">Trade grades</h2>
<p>${trades.receipts > 0 && trades.coverage?.scenarios === trades.receipts
  ? `All ${count(trades.receipts)} NFL redraft evaluations were unlinked scenarios. None count toward a completed trade rate.`
  : `${count(trades.receipts)} distinct NFL redraft evaluations. ${trades.completed} completed deals qualified for scoring. ${decided} had a directional result.`}</p>
${!trades.awaitingProcessing && !trades.awaitingPeriod ? '' : `<p>${trades.awaitingProcessing} awaiting processing · ${trades.awaitingPeriod} awaiting a finished period.</p>`}
${tradeBreakdown(trades)}
<p>Only completed trades with at least ${TRADE_CONFIDENCE_MIN_SAMPLE} decisions per letter and policy qualify for a rate. The test compares the two player bundles in the first full week after processing using PPR points. Missing scores are excluded.</p>
${trades.byLetter.filter(t=>t.completed).map(t=>`<p>${escapeText(t.policy)} · ${escapeText(t.letter)} · ${t.decided} decided · ${t.letter === 'C' ? 'Neutral grade' : t.heldPct==null?`${Math.max(0,TRADE_CONFIDENCE_MIN_SAMPLE-t.decided)} more decisions needed`:t.heldPct+'% held'}</p>`).join('')}
</article>
<article><h2>Data coverage</h2>
<p>Rows before eligibility checks. Matchups have two sides. Fantrax points leagues use their own scoring periods. Missing dates, multi-game weeks and category leagues are excluded. Unresolved league identities stay out.</p>
<details><summary>View all sources</summary>
<table><thead><tr><th>Sport</th><th>Source</th><th>Rows</th></tr></thead><tbody>
${data.coverage.map(r=>`<tr><td>${escapeText(r.sport)}</td><td>${escapeText(r.source)}</td><td>${count(r.rows)}</td></tr>`).join('')}
</tbody></table></details>
<p>Older playoff forecasts have no recorded model version. Their stored timestamps can predate a later recalculation. Treat these results as provisional.</p></article>`}
</main><script>
const select=document.querySelector('select'),button=document.querySelector('button')
select.onchange=()=>document.querySelectorAll('section').forEach((s,i)=>s.hidden=i!==select.selectedIndex)
button.onclick=()=>{const root=document.documentElement,light=root.dataset.mode==='dark'
root.dataset.mode=light?'light':'dark';button.textContent=light?'Dark mode':'Light mode'}
</script></body></html>`
}

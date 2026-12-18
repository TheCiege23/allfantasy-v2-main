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

function followUp(data: ForecastAccuracyRecord) {
  const review = data.keeperReview
  const result = review?.result
  const refresh = data.refresh
  return `<article><h2>Follow-up</h2>
    ${refresh ? `<p>${refresh.source === 'scheduled' ? 'Scheduled' : 'Manual'} run${refresh.previous ? ' after ' + escapeText(refresh.previous.slice(0,10)) : ''}. Next eligible refresh from ${escapeText(refresh.eligibleAfter.slice(0,16).replace('T',' '))} UTC.</p>`
      : '<p>Refresh history is available after the next scheduled grading run.</p>'}
    ${review ? `<h2>NFL keeper check</h2>
      <p>Weeks 16–18 · Model v2 · ${review.settled.length} of 3 weeks finished. Only forecasts saved from December 19, 2026 UTC until kickoff qualify.</p>
      ${result ? `<p>${count(result.n)} matchups · Brier ${result.brier.toFixed(4)} · Baseline ${result.baseline.toFixed(4)} · ${result.mae?.toFixed(2)} pts mean absolute error. ${review.settled.length < 3 ? 'The comparison is still open.' : 'Check coverage before drawing conclusions.'}</p>`
        : '<p>No qualifying final scores yet. Keep the model unchanged until the comparison is complete.</p>'}` : ''}
    </article>`
}

/** Offline owner review. Only aggregate counts and rates reach the page. */
export function accuracyReport(data: ForecastAccuracyRecord, theme: string, publicationPreview = false): string {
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
header{font-weight:800;letter-spacing:.06em;text-transform:uppercase;font-size:13px}
h1,h2{font:400 clamp(32px,7vw,62px)/1.12 var(--af-display-face);text-transform:uppercase;margin:6px 0 12px}
h2{font-size:clamp(22px,4vw,30px);margin-top:22px}
em{display:block;color:var(--accent);font:400 28px/1.2 var(--af-script-face);margin-top:18px}
p,small{color:var(--muted);font-size:14px}p{max-width:73ch}
small,b,.numbers span{display:block}
button,select{font:700 15px var(--af-body-face);background:var(--surface);color:var(--text);border:1px solid var(--line2);border-radius:12px;min-height:44px;padding:9px 12px;cursor:pointer}
select{display:block;width:100%;margin:6px 0 14px;color:var(--accent)}
:focus-visible{outline:3px solid var(--accent);outline-offset:3px}
label,summary{font-size:14px;font-weight:700}
section,article{padding:clamp(12px,3vw,24px);border:1px solid var(--line);border-radius:18px;background:var(--surface);margin-bottom:16px}
article h2{margin-top:0}article p{overflow-wrap:anywhere}
@media(max-width:420px){select{font-size:13px;padding-inline:6px}header{font-size:12px}}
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
<header>AllFantasy · ${publicationPreview ? 'Draft preview' : 'Private review'}<button type="button" id="theme">Light mode</button></header>
<em>${data.season} ${publicationPreview ? 'NFL' : 'Season'}</em><h1>Forecast accuracy</h1>
<p>Reviewed ${escapeText(data.gradedAt.slice(0,10))} UTC. ${publicationPreview ? 'NFL v2 forecasts saved before kickoff. Only groups with at least 100 verified matchups are shown. Results describe past performance.' : 'Compare each score with its own baseline. Games and periods differ by sport and model.'}</p>
<label for="pick">Forecast, league format and model</label>
<select id="pick">${groups.join('')}</select>
<div aria-live="polite">${cohorts.map(details).join('')}</div>
${publicationPreview ? `<article><h2>How we count</h2><p>We check both teams’ forecasts against matching final scores in finished weeks. We exclude ties and weeks with multiple games per team. The same team may appear in multiple weeks.</p></article>` : `${followUp(data)}
<article><h2>NFL championship odds</h2>
<p>${cohorts.some(c=>c.metric==='title') ? 'Select Championships above to review the last full forecast before the playoffs.' :
'Awaiting a confirmed champion and a complete pre-playoff field. No title accuracy estimate yet.'}</p>
<h2>Trade grades</h2>
<p>${count(trades.receipts)} distinct NFL redraft evaluations. ${trades.eligible} had measurable player bundles and a finished follow-up week. ${trades.completed} were completed deals. ${decided} had a directional result.</p>
${trades.awaitingProcessing == null ? '' : `<p>${trades.awaitingProcessing} awaiting processing · ${trades.awaitingPeriod} awaiting a finished period.</p>`}
<p>Only completed trades with at least 20 decisions per letter and policy qualify for a rate. The test compares the two player bundles in the first full week after processing using PPR points. Missing scores are excluded.</p>
${trades.byLetter.filter(t=>t.completed).map(t=>`<p>${escapeText(t.policy)} · ${escapeText(t.letter)} · ${t.decided} decided · ${t.heldPct==null?'Provisional':t.heldPct+'% held'}</p>`).join('')}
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

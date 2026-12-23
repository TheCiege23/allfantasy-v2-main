// The status pill in every row that shows it, measured in a real browser with the real stylesheets. No server and
// no account. It lives outside e2e/mobile on purpose: league-progress-layout.spec.ts there is part of the check
// every production release must pass (scripts/league-release.cjs), and this one lays out 1,190 pills per width.
// Run it by hand after changing the pill or a row that holds it:
//   node node_modules/@playwright/test/cli.js test -c playwright.league-progress-everywhere.config.ts
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { test, expect } from '@playwright/test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ProgressPill } from '../../components/core-app/LeagueProgress'
import type { Progress } from '../../lib/core-app/leagueProgress'

const root = resolve(__dirname, '../..')
// The real stylesheets, base sheet before its -redesign/-guide overrides (the order the screens import them).
// Preflight is what `@tailwind base` in app/globals.css puts under every page: border-box, zeroed list and
// heading margins, unstyled buttons. Its theme() declarations are invalid here and the browser drops them.
const sheets = [
  'node_modules/tailwindcss/lib/css/preflight.css',
  'components/core-app/af-core.css',
  'components/core-app/af-core-shell.css',
  'components/core-app/af-league-tabs.css',
  'components/core-app/af-connected-navigation.css',
  'components/core-app/af-scope-switcher.css',
  'components/core-app/af-pick-league.css',
  'components/core-app/more-detail.css',
  'components/core-app/af-core-boards.css',
  'components/core-app/af-draft-hq-redesign.css',
  'components/core-app/af-draft-hq-guide.css',
  'components/core-app/af-trade-team-grades.css',
  'components/core-app/af-career-live.css',
  'components/core-app/af-career-devices.css',
  'components/core-app/af-career-record.css',
  'components/core-app/af-dash-v2.css',
  'components/core-app/home/af-core-overview.css',
  'components/core-app/home/af-home-glance.css',
  'components/core-app/home/home-coverage.css',
  'components/core-app/home/af-home-guide.css',
  'components/core-app/af-my-leagues.css',
  'components/core-app/af-my-leagues-redesign.css',
  'components/core-app/af-my-leagues-guide.css',
  'components/core-app/af-league-directory.css',
  'components/core-app/af-my-leagues-rows.css',
  'components/core-app/af-player-finder.css',
  'components/core-app/af-player-finder-redesign.css',
  'components/core-app/player-finder/af-finder-guide.css',
  'components/core-app/player-finder/af-player-workspace.css',
  'components/core-app/af-portfolio.css',
  'components/core-app/af-portfolio-redesign.css',
  'components/core-app/af-commissioner-focus.css',
  'components/core-app/af-format-hubs.css',
  'components/core-app/hubs/af-commissioner-guide.css',
  'components/core-app/af-dash-triage.css',
  'components/core-app/af-dash-3a.css',
  'components/core-app/af-game-plan.css',
  'components/core-app/af-live.css',
  'components/core-app/af-rankings-screen.css',
  'components/core-app/af-season-outlook.css',
  'components/core-app/af-outlook.css',
  'components/core-app/trades/af-trades-guide.css',
  'components/core-app/trades/af-trades-league-guide.css',
  'components/core-app/af-trade-center.css',
  'components/core-app/af-wr-week.css',
  'components/core-app/af-week.css',
  'components/core-app/af-week-redesign.css',
  'components/core-app/week/af-week-guide.css',
  'app/core/connect-leagues/connect-leagues.css',
]
const css = sheets.map(file => '<style>' + readFileSync(resolve(root, file), 'utf8') + '</style>').join('\n')
const results: Progress[] = [
  { format: 'redraft', state: 'playing', label: 'Bowl 1st Round' },
  { format: 'survivor', state: 'out', label: 'Voted Out', detail: 'Week 12' },
  { format: 'big_brother', state: 'out', label: 'Evicted', detail: 'Week 9' },
  { format: 'guillotine', state: 'out', label: 'Chopped', detail: 'Week 2' },
  { format: 'tournament', state: 'out', label: 'Eliminated' },
  { format: 'dynasty', state: 'bye', label: 'Bye Week' },
  { format: 'keeper', state: 'active', label: 'Team Unlinked' },
  // The widest result each font can show, measured in Chromium: the longest outcome with a two-digit week, or
  // the trophy before "Championship". One per face in LeagueProgress.tsx, plus Impact's two letter spacings.
  { format: 'redraft', state: 'playing', label: 'Championship' },
  { format: 'best_ball', state: 'out', label: 'Knocked Out', detail: 'Week 18' },
  { format: 'idp', state: 'playing', label: 'Championship' },
  { format: 'guillotine', state: 'out', label: 'Chopped', detail: 'Week 18' },
  { format: 'guillotine', state: 'active', label: 'Team Unlinked' },
  { format: 'zombie', state: 'playing', label: 'Championship' },
  { format: 'survivor', state: 'won', label: 'Sole Survivor' },
  { format: 'dynasty', state: 'playing', label: 'Championship' },
  { format: 'big_brother', state: 'out', label: 'Evicted', detail: 'Week 18' },
  { format: 'salary_cap', state: 'out', label: 'Eliminated', detail: 'Week 18' },
]
const widths = [280, 320, 344, 360, 390, 430, 768, 1440]
const name = 'An unusually long winter fantasy championship league name'
const render = (value: Progress) => renderToStaticMarkup(createElement(ProgressPill, { value }))
// Where a panel's markup was copied from. Every failure message starts with it.
const at = (place: string) => `data-place="components/core-app/${place}"`
const crest = '<span class="af-bd-crest af-bd-crest--sm af-bd-crest--none" data-platform="sleeper" aria-hidden="true">AU</span>'
const plat = '<span class="af-bd-plat" data-platform="sleeper">SLEEPER</span>'
const mark = '<span class="af-tc-mark af-platform" data-platform="sleeper">S</span>'
const wrap = 'style="white-space:normal;overflow-wrap:anywhere"'

// The five panels this spec started with, kept as they were: constrained columns that previously lost results.
function legacy(pill: string) {
  return `
    <section class="af-bd"><div class="af-bd-rows af-bd-rows--compact">
      <a class="af-bd-row" ${at('boards/WeekBoard.tsx:145 (first panel)')}><span style="flex:none;width:24px"></span>
        <span class="af-bd-league"><strong class="af-bd-name" data-league-name>${name}</strong>${pill}</span>
        <span style="flex:none;width:130px">112.5 vs 110.4</span>
      </a>
    </div></section>
    <div class="af-triage-fix" style="width:calc(100% - 100px)" ${at('screens/Dash3ATriageView.tsx:367 (first panel)')}>
      <a class="af-triage-fix-league"><span class="af-triage-league-platform">NFL</span>
        <span class="af-triage-fix-name" data-league-name>${name}</span>${pill}<span class="af-triage-slot">WR</span>
      </a>
    </div>
    <section class="af-pfb"><div class="af-pfb-action" ${at('portfolio/PortfolioBoard.tsx:596 (first panel)')}><span>Review</span>
      <span class="af-pfb-action-main">
        <a class="af-pfb-action-name"><span class="af-pfb-league-name" data-league-name>${name}</span>${pill}</a>
      </span><span>Open</span></div>
    <a class="af-pfb-league-chip" ${at('portfolio/PortfolioBoard.tsx:251 (first panel)')}><span class="af-pfb-plat">Sleeper</span>
      <span class="af-pfb-league-name" data-league-name>${name}</span>${pill}</a>
    <button class="af-pfb-change" ${at('portfolio/PortfolioBoard.tsx:1133 (first panel)')}><span class="af-pfb-result">
      <span class="af-pfb-change-name" data-league-name>${name}</span>${pill}</span>
      <span class="af-pfc-spark"></span><span>123</span><span>+5%</span>
    </button></section>`
}

function boards(pill: string) {
  const league = `<span class="af-bd-name" data-league-name>${name}</span>${pill}`
  return `
    <div class="af-bd">
      <div class="af-bd-split"><section class="af-bd-sec"><ul class="af-bd-rows af-bd-rows--compact">
        <li><a class="af-bd-row" ${at('boards/WeekBoard.tsx:145')}>${crest}
          <span class="af-bd-league">${league}<span class="af-bd-sub">2026 · Week 14</span>
            <span class="af-bd-sub">vs Team Four · 112.5–110.4</span></span>
          <span class="af-bd-val" data-sev="good"><span aria-hidden="true">+2.1</span>
            <span class="af-bd-val-sub" aria-hidden="true">ahead</span></span>
        </a></li>
      </ul></section></div>
      <section class="af-bd-sec"><ul class="af-bd-rows af-bd-rows--compact">
        <li><a class="af-bd-row" ${at('boards/WeekBoard.tsx:421')}>${crest}
          <span class="af-bd-league">${league}<span class="af-bd-sub">2026 · Week 14</span>
            <span class="af-bd-sub">vs Team Four</span></span>
          <span class="af-bd-val af-bd-val--form" data-tone="up"><span class="af-num">+12.4</span>
            <span class="af-bd-val-sub">so far · 3w</span></span>
        </a></li>
        <li><a class="af-bd-row" ${at('boards/WeekBoard.tsx:523')}>${crest}
          <span class="af-bd-league">${league}<span class="af-bd-sub">2026 · Week 14</span>
            <span class="af-bd-sub">6 teams left · lowest score goes</span></span>
          <span class="af-bd-val af-bd-val--form" data-tone="up"><span class="af-num">+41.2</span>
            <span class="af-bd-val-sub">clear</span></span>
        </a></li>
      </ul></section>
      <section class="af-bd-sec"><h2 class="af-label">Format weeks</h2><ul class="af-bd-rows">
        <li><a class="af-bd-row" ${at('FormatWeekCards.tsx:11')}>
          <span class="af-bd-league"><strong data-league-name>${name}</strong>${pill}
            <span class="af-bd-sub">Guillotine · Week 14</span><span class="af-bd-sub">Lowest score is chopped</span></span>
        </a></li>
      </ul></section>
    </div>
    <div class="af-bd af-bd--drafts"><section class="af-bd-sec">
      <ul class="af-bd-cards af-bd-cards--rich"><li>
        <article class="af-bd-card" data-live="true" data-sev="good" ${at('boards/DraftHqBoard.tsx:271')}>
          <header class="af-bd-card-head">${crest}
            <span class="af-bd-league">${league}<span class="af-bd-sub">${plat} · Snake · 12 teams</span></span>
            <span class="af-bd-tag" data-sev="good">ON THE CLOCK</span><a class="af-bd-btn">Enter draft →</a>
          </header>
          <div class="af-bd-kvrow"></div><p class="af-bd-reason">Pick 4 of round 2 is yours.</p>
        </article>
      </li></ul>
      <ul class="af-dh-rows"><li class="af-dh-row" data-phase="upcoming" ${at('boards/DraftHqBoard.tsx:318')}>${crest}
        <span class="af-dh-row-main">${league}<span class="af-bd-sub">${plat} · Snake · 12 teams</span>
          <span class="af-dh-row-date" data-dated="true">Sat, Aug 29 · 7:00 PM</span></span>
        <span class="af-bd-tag" data-sev="warn">IN 3 DAYS</span><a class="af-bd-btn af-dh-row-btn">Open →</a>
      </li></ul>
    </section></div>
    <div class="af-bd"><section class="af-bd-sec"><ul class="af-bd-cards af-bd-cards--rich">
      <li><article class="af-bd-card" data-sev="warn" ${at('boards/TradesBoard.tsx:259')}>
        <header class="af-bd-card-head">${crest}
          <span class="af-bd-league">${league}<span class="af-bd-sub">${plat} · 2 trades on file</span></span>
          <span class="af-bd-tag" data-sev="good">NEW TRADE</span><span class="af-bd-tag" data-sev="warn">3W LEFT</span>
          <a class="af-bd-btn">Open trades →</a>
        </header>
        <p class="af-bd-reason">The deadline is three weeks out.</p><div class="af-bd-card-foot af-tg-foot"></div>
      </article></li>
      <li><article class="af-bd-card" data-sev="bad" ${at('boards/TradesBoard.tsx:425')}>
        <header class="af-bd-card-head">${crest}
          <span class="af-bd-league">${league}<span class="af-bd-sub">Proposed to you · expires in 2 days</span></span>
          <span class="af-bd-tag" data-sev="bad">EXPIRES SOON</span><a class="af-bd-btn">Review it →</a>
        </header>
      </article></li>
    </ul></section></div>
    <section class="af-crw"><div class="af-crw-block"><p class="af-crw-label">This season</p>
      <table class="af-crw-board"><thead><tr><th>League</th><th>Record</th><th>Rank</th><th>Read</th></tr></thead>
        <tbody><tr ${at('career/CareerWire.tsx:153')}>
          <td><a class="af-crw-link" data-league-name>${name}</a>${pill}<span class="af-crl-plat">Sleeper</span></td>
          <td class="af-num">8-5</td><td class="af-num">3/12</td><td><span class="af-crw-dot"></span>In the hunt</td>
        </tr></tbody>
      </table>
    </div></section>`
}

function home(pill: string) {
  return `
    <section class="af-hgl"><div class="af-hgl-block"><ul class="af-hgl-list"><li>
      <a class="af-hgl-row" data-tone="bad" data-league-id="l1" ${at('home/HomeGlance.tsx:434')}>
        <span class="af-hgl-mark">A</span>
        <span class="af-hgl-body"><b><span class="af-hgl-name" data-league-name>${name}</span>${pill}<span class="af-commish-c"></span></b>
          <em>NFL · Dynasty · Sleeper</em>
          <span class="af-hgl-reasons"><span class="af-hgl-reason" data-tone="bad">2 starters are out</span></span></span>
        <span class="af-hgl-score" data-winning="true"><strong>112.5</strong><small>110.4</small></span>
      </a>
    </li></ul></div></section>
    <div class="af-core af-ml af-directory"><div class="af-directory-focus">
      <section class="af-hgl-block af-mlr-tier" data-tier="playing">
        <div class="af-hgl-block-head af-mlr-tier-head"><h2>Playing now <span class="af-num">2</span></h2></div>
        <ul class="af-hgl-list af-mlr-list">
          <li><a class="af-hgl-row af-mlr" data-league-id="l1" data-dot="bad" ${at('screens/MyLeaguesRow.tsx:97')}>
            <span class="af-mlr-crest"><span class="af-hgl-mark">A</span><span class="af-mlr-dot" data-dot="bad"></span></span>
            <span class="af-hgl-body">
              <b><span class="af-hgl-name af-ml-card-name" title="${name}" data-league-name>${name}</span>${pill}<span class="af-commish-c"></span></b>
              <em><span class="af-ml-sport">NFL</span> · <span>Sleeper</span> · <span>Dynasty</span></em>
              <span class="af-hgl-reasons"><span class="af-hgl-reason af-ml-reason" data-tone="bad">2 starters are out</span></span>
              <small class="af-mlr-note af-ml-note">vs Team Four · Sunday</small></span>
            <span class="af-hgl-score" data-winning="true"><strong>112.5</strong><small>110.4</small></span>
          </a>
          <nav class="af-league-actions"><a data-priority>Check team</a><a>Players</a><a data-manage>Manage</a></nav></li>
          <li><a class="af-hgl-row af-mlr" data-league-id="l2" data-dot="ok">
            <span class="af-mlr-crest"><span class="af-hgl-mark">P</span><span class="af-mlr-dot" data-dot="ok"></span></span>
            <span class="af-hgl-body"><b><span class="af-hgl-name af-ml-card-name">Peach Bowl</span></b>
              <em><span class="af-ml-sport">NFL</span> · <span>2 leagues</span></em></span>
            <span class="af-hgl-arrow" aria-hidden="true">›</span>
          </a>
          <div class="af-ml-hub-members af-mlr-hub">
            <a ${at('screens/MyLeaguesRow.tsx:182')}><span data-league-name>${name}</span>${pill}<small>Sleeper ↗</small></a>
          </div></li>
        </ul>
      </section>
    </div></div>
    <div class="af-core af3a-shell"><div class="af3a-main">
      <div class="af3a-home-leagues"><section class="af3a-card af3a-leagues-card">
        <header class="af3a-cardhead"><span class="af3a-label">Your leagues</span><span class="af3a-note af3a-push">12</span></header>
        <div class="af3a-leagues"><a class="af3a-league" data-platform="sleeper" ${at('screens/Dashboard3A.tsx:1246')}>
          <span class="af3a-tile af3a-p-sleeper">A</span>
          <span class="af3a-league-body"><b>${name}${pill}<span class="af-commish-c"></span></b>
            <em><span class="af3a-standing" data-tone="good">3rd</span>NFL · Dynasty</em>
            <span class="af3a-league-score"><strong>112.5</strong><span>–</span><strong>110.4</strong><small>vs Team Four</small></span></span>
          <span class="af3a-league-arrow">›</span>
        </a></div>
      </section></div>
      <div class="af3a-body"><div class="af3a-col-main">
        <section class="af3a-sec"><header class="af3a-sechead"><h2>This week</h2><span class="af3a-note">3 matchups</span></header>
          <div class="af3a-grid2"><article class="af3a-match" ${at('screens/Dashboard3A.tsx:871')}>
            <span class="af3a-tile af3a-p-sleeper"></span>
            <div class="af3a-match-body"><h4 data-league-name>${name}</h4>${pill}<p>vs Team Four · <b class="af3a-win">62% to win</b></p></div>
            <div class="af3a-match-score"><b class="af3a-mono af3a-good">112.5</b><span class="af3a-mono">110.4</span></div>
          </article></div>
        </section>
      </div><div class="af3a-col-side"></div></div>
    </div></div>
    <section class="af-core af-triage"><div class="af-triage-head"></div><ul class="af-triage-list">
      <li class="af-triage-row" data-tone="bad"><span class="af-triage-avatar af-triage-avatar--initials">JJ</span>
        <div class="af-triage-main">
          <div class="af-triage-line1"><a class="af-triage-name">Justin Jefferson</a><span class="af-triage-meta">WR · MIN</span>
            <span class="af-triage-status" data-tone="bad">OUT</span></div>
          <div class="af-triage-line2"><span class="af-triage-exposure">Starting in 3 leagues</span>
            <span class="af-triage-value af-num">84</span><span class="af-triage-ago">2h ago</span>
            <span class="af-triage-kickoff">Sun 1:00 PM</span></div>
          <p class="af-triage-note">Hamstring. Ruled out on Friday.</p>
          <ul class="af-triage-fixes">
            <li class="af-triage-fix" ${at('screens/Dash3ATriageView.tsx:367')}>
              <a class="af-triage-fix-league"><span class="af-triage-league-platform" data-platform="sleeper">SLEEPER</span>
                <span class="af-triage-fix-name" data-league-name>${name}</span>${pill}<span class="af-triage-slot" data-slot="starter">WR</span></a>
              <span class="af-triage-fix-advice"><span class="af-triage-bench">Start Jordan Addison</span></span>
              <span class="af-triage-fix-actions"><a class="af-triage-cta af-triage-cta--fix">Fix lineup<span class="af-sr-only"> in ${name}</span></a></span>
            </li>
            <li class="af-triage-fix" ${at('screens/Dash3ATriageView.tsx:412')}>
              <span class="af-triage-fix-league"><span class="af-triage-fix-name" data-league-name>${name}</span>${pill}<span class="af-triage-slot" data-slot="starter">WR</span></span>
              <span class="af-triage-fix-advice"></span><span class="af-triage-fix-actions"></span>
            </li>
          </ul>
          <div class="af-triage-leagues" data-open="true"><span class="af-triage-also">Also in</span>
            <a class="af-triage-league" data-slot="bench" ${at('screens/Dash3ATriageView.tsx:560')}>
              <span class="af-triage-league-platform" data-platform="sleeper">SLEEPER</span>${name}${pill}<span class="af-triage-slot" data-slot="bench" data-handled="false">BN</span></a>
            <span class="af-triage-league af-triage-league--more">+2 more</span></div>
          <div class="af-triage-actions"></div>
        </div>
      </li>
    </ul></section>
    <div class="af-core af-d2 af-d2-shell">
      <div class="af-d2-panel-slot" data-open="true"><aside class="af-d2-panel"><div class="af-d2-groups">
        <section class="af-d2-group"><div class="af-d2-group-label af-num">NEEDS YOU · 1</div><ul class="af-d2-list">
          <li><a class="af-d2-row" ${at('dash-v2/LeaguePanel.tsx:262')}><span class="af-d2-tile" data-platform="sleeper">A</span>
            <span class="af-d2-row-text"><span class="af-d2-row-name" data-league-name>${name}</span>${pill}
              <span class="af-d2-row-meta af-num"><span class="af-d2-row-sport">NFL</span> · 12-team · Dynasty</span>
              <span class="af-d2-row-state af-num af-d2-row-state--urgent"><span class="af-d2-dot"></span>Lineup has an injured starter</span></span>
          </a></li>
        </ul></section>
      </div></aside></div>
      <div class="af-d2-main">
        <div class="af-d2-card"><ul class="af-d2-week">
          <li class="af-d2-week-row" ${at('dash-v2/YourWeek.tsx:51')}><span class="af-d2-week-mark af-num">W</span>
            <span class="af-d2-week-name" data-league-name>${name}</span>${pill}
            <span class="af-d2-week-score af-num">112.50 — 110.40</span><span class="af-d2-week-margin af-num is-win">+2.10</span></li>
        </ul></div>
        <div class="af-d2-rail"><article class="af-d2-draft af-d2-draft--live" ${at('dash-v2/DraftHqAll.tsx:70')}>
          <div class="af-d2-draft-top"><span class="af-d2-draft-state af-num">LIVE</span><span class="af-d2-draft-slot af-num">Pick 1.04</span></div>
          <div class="af-d2-draft-id"><span class="af-d2-draft-tile">A</span><h3 class="af-d2-draft-name" data-league-name>${name}</h3>${pill}</div>
          <p class="af-d2-draft-meta af-num">Snake · 12 teams</p><p class="af-d2-draft-detail">You are on the clock.</p>
          <a class="af-d2-draft-cta">Enter draft</a>
        </article></div>
      </div>
    </div>`
}

function finder(pill: string) {
  return `
    <div class="af-pf-picker" data-open="true"><button class="af-pf-picker-btn" type="button">All leagues</button>
      <div class="af-pf-picker-panel"><div class="af-pf-picker-tools"></div><ul class="af-pf-picker-list">
        <li><label class="af-pf-picker-row" ${at('player-finder/LeaguePicker.tsx:109')}><input type="checkbox" checked>
          <span class="af-pf-picker-name" data-league-name>${name}</span>${pill}<span class="af-pf-picker-where">Sleeper · 2026</span></label></li>
      </ul></div>
    </div>
    <ul class="af-pf-triage-list"><li class="af-pf-triage-row" data-tone="bad">
      <a class="af-pf-triage-link"><span style="flex:none;width:40px;height:40px"></span>
        <span class="af-pf-triage-text"><span class="af-pf-triage-name">Justin Jefferson<span class="af-chip af-num af-pf-ready af-pf-triage-status" data-tone="bad">OUT</span></span>
          <span class="af-pf-triage-meta">WR · MIN · starting in 3 leagues</span></span>
        <span class="af-pf-triage-lock">Sun 1:00 PM</span></a>
      <ul class="af-pf-triage-leagues">
        <li class="af-pf-triage-lg" data-link="none" ${at('player-finder/TriageLineupLinks.tsx:102')}>
          <span class="af-pf-triage-lg-name" data-league-name>${name}</span>${pill}<span class="af-pf-triage-lg-where">WR2</span></li>
        <li class="af-pf-triage-lg" data-opened="false" ${at('player-finder/TriageLineupLinks.tsx:124')}><a class="af-pf-triage-lg-btn">
          <span class="af-pf-triage-lg-check"></span><span class="af-pf-triage-lg-name" data-league-name>${name}</span>${pill}
          <span class="af-pf-triage-lg-where">WR2 · Fix lineup ↗</span></a></li>
      </ul>
    </li></ul>
    <section class="af-card af-pf-ws"><h3 class="af-label">Who starts him</h3><ul class="af-pf-ws-list">
      <li class="af-pf-ws-row" ${at('player-finder/WhoStartsHim.tsx:51')}>
        <div class="af-pf-ws-head"><span class="af-pf-ws-league" data-league-name>${name}</span>${pill}<span class="af-pf-ws-count">2 options</span></div>
        <ol class="af-pf-ws-teams"><li><span class="af-pf-ws-team">Team Four</span><span class="af-pf-ws-why">thin at WR</span></li></ol>
        <a class="af-pf-ws-go">Open trade →</a>
      </li>
    </ul></section>
    <div class="af-gp"><ul class="af-gp-list"><li>
      <article class="af-gp-row" data-tone="bad" data-locked="false" ${at('screens/GamePlan.tsx:142')}>
        <span class="af-gp-face af-gp-face--none">JJ</span>
        <span class="af-gp-who"><a class="af-gp-name">Justin Jefferson</a><span class="af-gp-meta">WR · MIN</span></span>
        <span class="af-gp-state"><span class="af-gp-chip" data-tone="bad">OUT</span></span>
        <span class="af-gp-when"><span class="af-gp-lock af-num" data-state="open">Sun 1:00 PM</span></span>
        <span class="af-gp-leagues"><a class="af-gp-league"><span class="af-gp-league-name" data-league-name>${name}</span>${pill}
          <span class="af-gp-plat" data-platform="sleeper">SLEEPER ↗</span></a></span>
      </article>
    </li></ul></div>`
}

function portfolio(pill: string) {
  const league = `<span class="af-pfb-league-name" data-league-name>${name}</span>${pill}`
  const cell = '<td><button class="af-pfc-cell" data-level="2" type="button">2</button></td>'
  return `
    <div class="af-pfb">
      <section class="af-pfb-card">
        <div class="af-pfb-drill"><ul class="af-pfb-drill-list"><li>
          <a class="af-pfb-league-chip" ${at('portfolio/PortfolioBoard.tsx:251')}><span class="af-pfb-plat" data-platform="sleeper">Sleeper</span>${league}</a>
          <span class="af-pfb-muted">starter</span>
        </li></ul></div>
        <div class="af-pfb-impact"><p class="af-pfb-note">If he sits</p><ul>
          <li data-big="true" ${at('portfolio/PortfolioBoard.tsx:288')}><span class="af-pfb-result">${league}</span>
            <span class="af-pfb-muted">WR2</span><span class="af-num">−8.4</span></li>
        </ul></div>
      </section>
      <section class="af-pfb-card"><ol class="af-pfb-actions">
        <li class="af-pfb-action" ${at('portfolio/PortfolioBoard.tsx:596')}><span class="af-pfb-action-kind" data-kind="lineup">Lineup</span>
          <span class="af-pfb-action-main"><a class="af-pfb-action-name">${league}</a>
            <span class="af-pfb-action-why">2 starters are out</span></span>
          <a class="af-pf-btn af-pfb-action-cta">Fix lineup</a></li>
      </ol></section>
      <section class="af-pfb-card">
        <div class="af-pfc-scroll"><div class="af-pfc-scroll-inner" style="min-width:490px"><table class="af-pfc-heat">
          <caption class="af-sr-only">Risk by league</caption>
          <thead><tr><th class="af-pfc-heat-corner"></th><th>QB</th><th>RB</th><th>WR</th><th>TE</th><th>Inj</th></tr></thead>
          <tbody><tr ${at('portfolio/PortfolioBoard.tsx:973')}>
            <th scope="row"><a class="af-pfb-heat-league">${league}</a></th>${cell.repeat(5)}
          </tr></tbody>
        </table></div></div>
        <div class="af-pfb-drill"><div class="af-pfb-drill-head" ${at('portfolio/PortfolioBoard.tsx:985')}>
          <strong>${name}${pill} · Injuries</strong><a class="af-pfb-clear">Open league</a>
          <button class="af-pfb-clear" type="button">Clear</button></div></div>
      </section>
      <section class="af-pfb-card"><ul class="af-pfb-changes"><li>
        <button class="af-pfb-change" type="button" ${at('portfolio/PortfolioBoard.tsx:1133')}>
          <span class="af-pfb-result"><span class="af-pfb-change-name" data-league-name>${name}</span>${pill}</span>
          <svg class="af-pfc-spark" width="72" height="20"></svg><span class="af-num">123</span><span class="af-num" data-dir="up">+5%</span>
        </button>
      </li></ul></section>
    </div>
    <div class="af-pf"><section class="af-pf-group">
      <header class="af-pf-group-head"><span class="af-pf-group-name" data-platform="sleeper">Sleeper</span>
        <span class="af-pf-group-count">3</span><span class="af-pf-group-rule"></span></header>
      <ul class="af-pf-list"><li class="af-pf-item"><a class="af-pf-row" ${at('screens/Portfolio.tsx:291')}>
        <span class="af-pf-row-art" data-platform="sleeper"><span class="af-pf-art-mark">A</span></span>
        <span class="af-pf-row-main"><span class="af-pf-row-name" data-league-name><span class="af-pf-commish">★</span>${name}</span>${pill}
          <span class="af-pf-row-meta"><span class="af-pf-platform" data-platform="sleeper">Sleeper</span><span>Dynasty</span><span>12 teams</span></span></span>
        <span class="af-pf-row-team"><span class="af-pf-team-name">Team Four</span><span class="af-pf-team-meta af-num">8-5 · 3rd</span></span>
        <span class="af-pf-row-roster"><span class="af-num">24</span></span>
      </a></li></ul>
    </section></div>`
}

function hubs(pill: string) {
  const head = `<div class="afh-card-head"><span class="afh-pmark" data-p="sleeper">S</span>
    <div class="afh-row-main"><span class="afh-card-name" data-league-name>${name}</span>${pill}<span class="afh-card-sub">12 teams · Week 14</span></div></div>
    <div class="afh-meter"><div class="afh-meter-top"><span class="afh-label">League health</span><span class="afh-meter-val" data-tone="warn">72</span></div>
      <div class="afh-bar"><i style="width:72%"></i></div></div>`
  return `
    <div class="afh afh--guide" data-format="all"><div class="afh-grid">
      <article class="afh-card" data-tone="warn" ${at('screens/CommissionerOverview.tsx:61')}>${head}</article>
    </div></div>
    <div class="afh" data-format="guillotine"><div class="afh-rule"><h2 class="afh-label">Your leagues</h2></div><div class="afh-grid">
      <article class="afh-card" data-tone="good" ${at('screens/FormatHub.tsx:346')}>${head}
        <span class="afh-row-detail">Lowest score is chopped on Tuesday</span><span class="afh-chip" data-tone="good">Safe</span>
        <nav class="afh-card-actions"><a>Open</a></nav></article>
    </div></div>`
}

function week(pill: string) {
  const lean = `<span class="af-wk-lean-league" ${wrap} data-platform="sleeper">${name}${pill} · 2026 · Week 14</span>`
  const card = (title: string, rows: string) => `<section class="af3a-card af-hg-card">
    <header class="af-hg-cardhead"><h2>${title}</h2><span>1</span></header><ul class="af-wg-rows">${rows}</ul></section>`
  return `
    <section class="af-wrw"><header class="af-wrw-head">
      <div style="display:flex;align-items:baseline;gap:6px"><h2 class="af-label">This week</h2></div>
      <span class="af-wrw-note af-num">3 leagues</span></header>
      <ul class="af-wrw-list"><li><a class="af-wrw-row" ${at('screens/WarRoomWeek.tsx:179')}>
        <span class="af-wrw-league">${name}${pill}<span class="af-wrw-weektag af-num">W14</span></span>
        <span class="af-wrw-vs">vs Team Four</span>
        <span class="af-wrw-status af-num" data-tone="good"><span class="af-wrw-score">112.5–110.4</span> ahead by 2.1</span>
      </a></li></ul><a class="af-wrw-board">Open the board →</a>
    </section>
    <div class="af-wk"><section class="af-wk-section">
      <div class="af-wk-sectionhead"><h2 class="af-wk-sectiontitle">Could go either way</h2><p class="af-wk-sectionnote">1 matchup</p></div>
      <div class="af-wk-flips"><a class="af-wk-flip" ${at('screens/YourWeek.tsx:84')}>
        <div class="af-wk-flip-head"><span class="af-wk-league" ${wrap} data-platform="sleeper">${name}${pill} · 2026 · Week 14</span>
          <span class="af-wk-gap af-num">2.1</span></div>
        <div class="af-wk-flip-prob"><span class="af-wk-prob af-num" data-favoured="true">54%</span><span class="af-wk-prob-label">to win</span></div>
        <div class="af-wk-flip-line"><span class="af-wk-vs">vs</span><span class="af-wk-opp">Team Four</span></div>
        <div class="af-wk-flip-score af-num"><b>112.5</b><i>–</i><b>110.4</b><span class="af-wk-projtag">proj</span></div>
      </a></div>
      <div class="af-wk-leans">
        <a class="af-wk-lean" ${at('screens/YourWeek.tsx:135')}>${lean}
          <span class="af-wk-lean-prob af-num" data-favoured="true">71%</span><span class="af-wk-lean-score af-num">118.2–104.9</span></a>
        <a class="af-wk-lean" data-unprojected="true" ${at('screens/YourWeek.tsx:268')}>${lean}
          <span class="af-wk-lean-prob af-wk-lean-prob--form" data-tone="up">+12.4<span class="af-wk-lean-prob-sub">so far</span></span>
          <span class="af-wk-lean-score">vs Team Four · 118.2 to 104.9 per week</span></a>
        <a class="af-wk-lean" data-elimination="true" ${at('screens/YourWeek.tsx:342')}>${lean}
          <span class="af-wk-lean-prob af-wk-lean-prob--form" data-tone="up">+41.2<span class="af-wk-lean-prob-sub">clear</span></span>
          <span class="af-wk-lean-score">4th of 9 · cut line 98.4</span></a>
      </div>
    </section></div>
    <div class="af-wg">
      ${card('Close games', `<li ${at('week/WeekGuide.tsx:239')}>
        <div class="af-wg-row-main"><p class="af-wg-row-title"><a class="af-wg-row-name">${name}${pill}</a><span> · vs Team Four</span></p>
          <p class="af-wg-row-sub">112.5–110.4 · 54% to win</p></div><a class="af3a-btn af3a-btn-accent">Set lineup</a></li>`)}
      <div class="af-wg-pair">
        ${card('Survival', `<li ${at('week/WeekGuide.tsx:282')}><a class="af-wg-row-link">
          <span class="af-wg-row-title">${name}${pill}</span><span class="af-wg-status" data-tone="good">+41.2 clear</span></a></li>`)}
        ${card('Kickoffs', `<li ${at('week/WeekGuide.tsx:324')}><div class="af-wg-row-main">
            <p class="af-wg-row-title"><time>Sun 1:00 PM</time><span> · 2 leagues</span></p>
            <p class="af-wg-row-sub"><span>${name}${pill}</span><span>, ${name}${pill}</span> +2</p></div></li>
          <li ${at('week/WeekGuide.tsx:342')}><a class="af-wg-row-link">
            <span class="af-wg-row-title">Trade deadline · ${name}${pill}</span><span class="af-wg-status" data-tone="plain">Tue</span></a></li>`)}
      </div>
      ${card('Needs you', `<li ${at('week/WeekGuide.tsx:379')}>
        <div class="af-wg-row-main"><p class="af-wg-row-title"><a class="af-wg-row-name">${name}${pill}</a><span> · Waiver claims run tonight</span></p>
          <p class="af-wg-row-sub">2 claims pending</p></div><a class="af3a-btn">Open</a></li>`)}
    </div>`
}

function screens(pill: string) {
  const detail = (cls: string, label: string, body: string) => `<details class="af-more-detail ${cls}" data-more-detail open>
    <summary class="af-md-summary"><span class="af-md-label">${label}</span><span class="af-md-note">3 leagues</span>
      <span class="af-md-chevron"></span></summary><div class="af-md-body">${body}</div></details>`
  const odds = '<td class="af-so-num" data-label="Playoffs"><span class="af-so-pct" data-band="high">71%</span><span class="af-so-range af-num">64–78</span></td>'
  const tile = (place: string, extra: string, tail: string) => `<a class="af-tc-tile" ${at(place)}>
    <span class="af-tc-tile-head">${mark}<span class="af-tc-tile-body"><span class="af-tc-tile-name" data-league-name>${name}</span>${pill}
      <span class="af-tc-tile-meta">Sleeper · Dynasty</span>${extra}</span></span>
    <span class="af-tc-tile-status af-num" data-tone="warn">1 offer waiting</span><span class="af-tc-tile-deadline">Deadline in 3 weeks</span>
    ${tail}<span class="af-tc-tile-action">Review →</span></a>`
  return `
    <div class="af-live">
      ${detail('af-live-card af-live-contributions', 'League by league', `<p>How each league is doing.</p>
        <div class="af-live-league-contribution" ${at('screens/LiveScores.tsx:1113')}><a data-league-name>${name}</a>${pill}
          <dl><div><dt>You</dt><dd>112.5</dd></div><div><dt>Them</dt><dd>110.4</dd></div><div><dt>Left</dt><dd>3</dd></div></dl></div>`)}
      <div class="af-live-tieins" data-open="true"><button class="af-live-tieins-toggle" type="button">Your players</button>
        <ul class="af-live-mine"><li class="af-live-mine-row" data-open="true" data-selected="false">
          <div class="af-live-mine-head"><span style="flex:none;width:30px;height:30px"></span>
            <span class="af-live-mine-name">Justin Jefferson<span class="af-live-mine-pos">WR</span></span>
            <button class="af-live-mine-toggle" type="button"><span class="af-live-mine-count">3 leagues</span>
              <span class="af-live-mine-pts af-num">12.4</span><span class="af-live-mine-chev"></span></button></div>
          <ul class="af-live-mine-leagues"><li data-selected="false" ${at('screens/LiveScores.tsx:2252')}>
            <span class="af-live-mine-league" data-league-name>${name}</span>${pill}<span class="af-live-mine-league-pts af-num">12.4 pts</span></li></ul>
        </li></ul>
      </div>
    </div>
    <div class="af-rk"><section class="af-rk-card"><p class="af-rk-eyebrow">Pick a league</p><ul class="af-rk-leaguepick">
      <li><a ${at('screens/Rankings.tsx:912')}><b data-league-name>${name}</b>${pill}<small>sleeper · 2026</small></a></li>
    </ul></section></div>
    <div class="af-so af-olk">
      <section class="af-olk-hero-grid af-so-lead">
        <div class="af-olk-next"><h2 class="af-label">Next move</h2><p class="af-olk-next-t">Win this week</p>
          <p class="af-olk-next-d">A win moves you to 71%.</p><a class="af-btn af-olk-next-cta">Open matchup</a></div>
        <div class="af-olk-drivebox"><h2 class="af-label">What decides it</h2><ol class="af-olk-drivers">
          <li class="af-olk-driver" data-dir="both" ${at('screens/SeasonOutlook.tsx:154')}>
            <div class="af-olk-driver-top"><a class="af-olk-driver-l" data-league-name>${name} · week 14</a>${pill}
              <span class="af-olk-driver-v af-num">±12%</span></div>
            <span class="af-olk-diverge"><span class="af-olk-diverge-mid"></span>
              <span class="af-olk-diverge-bar" data-side="down" style="width:30%"></span>
              <span class="af-olk-diverge-bar" data-side="up" style="width:42%"></span></span>
            <p class="af-olk-driver-d">Win and you are in.</p>
          </li>
        </ol></div>
      </section>
      <section class="af-so-tablewrap"><table class="af-so-table">
        <thead><tr><th>League</th><th class="af-so-num">Playoffs</th><th class="af-so-num">Bye</th><th class="af-so-num">Title</th>
          <th class="af-so-num">Wins</th><th>What decides it</th></tr></thead>
        <tbody>
          <tr ${at('screens/SeasonOutlook.tsx:212')}><th scope="row"><a class="af-so-league" data-platform="sleeper">${name}${pill}</a>
            <span class="af-so-leaguemeta af-num">8-5 · 3rd of 12</span></th>${odds.repeat(4)}<td class="af-so-decides">Win this week</td></tr>
          <tr class="af-so-statusrow" data-kind="won" ${at('screens/SeasonOutlook.tsx:272')}><th scope="row"><a class="af-so-league">${name}${pill}</a>
            <span class="af-so-leaguemeta af-num">Final</span><span class="af-olk-pill" data-status="clinched">Clinched</span></th>
            <td class="af-so-decides af-so-statusline" colspan="5">Season complete.</td></tr>
        </tbody>
      </table></section>
    </div>
    <div class="af-tc"><details class="af-tc-switcher" open><summary>Switch league</summary>
      <div class="af-tlg-switch"><ul class="af-tlg-switch-list"><li>
        <a class="af-tlg-switch-row" ${at('screens/TradeCenter.tsx:534')}>${mark}<span class="af-tlg-switch-name" data-league-name>${name}</span>${pill}
          <span class="af-tlg-switch-meta">2 trades</span><span class="af-tlg-switch-here">Here</span></a>
      </li></ul></div>
    </details></div>
    <div class="af-tc af-tc--hub af-tg">
      <section class="af-tc-strip af-tg-offers"><div class="af-tg-sec-head"><h2>Waiting on you</h2><p role="status">1 offer</p></div>
        <div class="af-tc-tiles">${tile('screens/TradeLeagueStrip.tsx:310', '', '')}</div></section>
      <section class="af-tc-strip"><div class="af-tc-strip-head"><span class="af-label">Your leagues</span><span class="af-tc-rule"></span>
        <span class="af-tc-strip-note">12</span></div>
        <div class="af-tc-tiles">${tile('screens/TradeLeagueStrip.tsx:361', '<span class="af-tc-tile-sync">Synced 2h ago</span>',
          '<span class="af-tc-tile-last">Last trade 2w ago</span>')}</div></section>
      ${detail('af-tc-hub-leagues af-tg-all', 'All leagues', `<div class="af-tc-hub-league-grid">
        <a class="af-tc-hub-league" ${at('screens/TradeCenter.tsx:684')}>${mark}
          <span><strong data-league-name>${name}</strong>${pill}<small>sleeper · 2 trades</small></span><b>→</b></a></div>`)}
    </div>
    <div class="af-pl"><section class="af-pl-panel">
      <header class="af-pl-panel-head"><h2 class="af-label">Your leagues</h2><span class="af-pl-panel-note">12</span></header>
      <div class="af-pl-grid"><a class="af-pl-league" ${at('PickALeague.tsx:234')}>
        <span class="af-pl-league-crest af-pl-league-crest--none" data-platform="sleeper">A</span>
        <span class="af-pl-league-name" data-league-name>${name}</span>${pill}
        <span class="af-platform af-platform-chip af-pl-league-plat" data-platform="sleeper">Sleeper</span></a></div>
    </section></div>`
}

// One league's worth of every screen row, in the shell's content area. The rail and section nav are empty but
// present: on a tablet and a desktop they are columns that narrow the content, and on a phone the shell clips
// anything wider than the screen.
function content(pill: string) {
  return `<div class="af-core af-shell"><nav class="af-rail"></nav><aside class="af-nav"></aside>
  <div class="af-main"><main class="af-content" ${at('AfCoreShell.tsx:3306')}>${pill}
    <section class="af-connected-context"><div class="af-connected-identity">
      <span class="af-connected-mark"><span>↔</span><small>2</small></span>
      <div><span class="af-connected-eyebrow">ONE FRANCHISE</span><h2>Peach Bowl</h2><p>${name} + Cream Bowl</p></div></div>
      <nav><a aria-current="true" ${at('ConnectedLeagueNavigation.tsx:42')}><span data-league-name>${name}</span>${pill}<small>Sleeper</small></a>
        <a><span>Cream Bowl</span><small>Fantrax</small></a></nav>
      <p class="af-connected-scope">Viewing ${name} · scoring and actions use this league’s rules.</p>
    </section>
    <section class="af-lctx" ${at('CoreLeagueContextBar.tsx:331')}><div class="af-lctx-identity">
      <span class="af-lctx-crest">A</span><strong class="af-lctx-name" title="${name}" data-league-name>${name}</strong>${pill}
      <span class="af-lctx-typechip" data-confirmed="true"><span class="af-lctx-typechip-k">Type</span>
        <span class="af-lctx-typechip-v">Dynasty</span><span class="af-lctx-typechip-ok">✓</span></span>
      <small class="af-lctx-typestatus">Confirmed</small></div>
      <details class="af-lctx-details"><summary>League status</summary><div class="af-lctx-statuses"></div></details>
    </section>
    ${boards(pill)}${home(pill)}${finder(pill)}${portfolio(pill)}${hubs(pill)}${week(pill)}${screens(pill)}${legacy(pill)}
  </main></div></div>
  <main class="af-core af-cl">
    <section class="af-card af-cl-side"><h2 class="af-label">Pro league</h2>
      <label class="af-cl-option af-cl-option--on" data-place="app/core/connect-leagues/ConnectLeaguesClient.tsx:94">
        <input class="af-cl-radio" type="radio" checked><span class="af-cl-box"><svg class="af-cl-check"></svg></span>
        <span class="af-cl-option-body"><span class="af-cl-option-name">${name}${pill}<span class="af-cl-from">Sleeper</span></span>
          <span class="af-cl-option-meta">Dynasty · 12 teams</span></span></label></section>
    <section class="af-card af-cl-side"><h2 class="af-label">Your hub</h2>
      <p class="af-cl-option-meta" data-place="app/core/connect-leagues/ConnectLeaguesClient.tsx:435">${name}${pill} — part of Peach Bowl</p></section>
  </main>`
}

// The app shell with its league rail open, once per league: a rail row, a hub link, a switcher row and a search
// hit. One league to a shell, because a rail long enough to scroll squashes the hub group and hides its link.
function shell(pill: string) {
  return `<div class="af-core af-shell" data-rail-open="true">
    <nav class="af-rail" id="af-rail"><div class="af-rail-scroll" id="af-rail-scroll">
      <a class="af-rail-tile af-platform" data-core-nav data-platform="sleeper" data-active="false" ${at('RailRowBody.tsx:396')}>
        <span class="af-rail-tile-art">A</span>
        <span class="af-rail-row"><span class="af-rail-row-headline" style="flex-wrap:wrap">
            <span class="af-rail-row-name" style="flex-basis:75px" data-league-name>${name}</span><span class="af-commish-c"></span>${pill}</span>
          <span class="af-rail-row-meta"><span class="af-platform af-platform-chip af-rail-row-plat" data-platform="sleeper">Sleeper</span>
            <span class="af-rail-row-record af-num">8-5</span><span class="af-rail-row-flag" data-tone="bad">Lineup</span></span></span>
      </a>
      <details class="af-connected-rail-group" open data-active="true">
        <summary><span class="af-connected-mark"><span>↔</span><small>2</small></span>
          <span><strong>Peach Bowl</strong><small>2 connected leagues</small></span></summary>
        <nav><a class="af-connected-overview">Open franchise →</a>
          <a aria-current="true" ${at('ConnectedLeagueNavigation.tsx:31')}><span data-league-name>${name}</span>${pill}<small>Sleeper</small></a></nav>
      </details>
    </div></nav>
    <aside class="af-nav" id="af-nav"></aside>
    <div class="af-main"><header class="af-topbar" data-lf-search-open="true">
      <div class="af-scope"><button class="af-scope-btn" type="button">All leagues</button>
        <button class="af-scope-scrim" type="button"></button>
        <div class="af-scope-panel" role="dialog"><div class="af-scope-head"></div><ul class="af-scope-list" data-rail-list="">
          <li class="af-scope-section">Leagues</li>
          <li class="af-scope-row" data-current="false" data-platform="sleeper" ${at('ScopeSwitcher.tsx:495')}>
            <button class="af-scope-star" type="button">☆</button>
            <a class="af-scope-league"><span class="af-scope-league-art">A</span>
              <span class="af-scope-league-name" style="display:flex;align-items:center">
                <span style="min-width:0;overflow:hidden;text-overflow:ellipsis" data-league-name>${name}</span>${pill}<span class="af-commish-c"></span></span>
              <span class="af-scope-league-meta"><span class="af-scope-league-sport"><span class="af-scope-league-ball"></span>NFL</span>
                <span class="af-platform af-platform-chip af-scope-league-plat" data-platform="sleeper">Sleeper</span>
                <span class="af-scope-league-record af-num">8-5 · 3rd</span></span></a>
          </li>
        </ul></div>
      </div>
      <div class="af-search-wrap"><form class="af-search"><span class="af-search-icon"></span>
        <input class="af-search-input" type="search"><span class="af-search-kbd af-num">/</span></form>
        <ul class="af-search-ac"><li><button class="af-search-ac-row" type="button" ${at('AfCoreShell.tsx:1394')}>A
          <span class="af-search-ac-text"><span class="af-search-ac-name" data-league-name>${name}</span>${pill}
            <span class="af-search-ac-meta">League · sleeper</span></span></button></li></ul>
      </div>
      <div class="af-topbar-right"></div>
    </header><main class="af-content"></main></div>
  </div>`
}

// body: the two values app/globals.css gives it that rows can inherit. That file needs Tailwind to load.
const html = `<meta name="viewport" content="width=device-width, initial-scale=1">
  ${css}<style>body{margin:0;font-size:18px;line-height:1.6}</style>
  ${results.map(render).map(pill => content(pill) + shell(pill)).join('')}`
// 69 places for each league, and the kickoff row in WeekGuide names two leagues.
const perLeague = 70

// Runs in the page. One line per failing pill: its place, its title and [format], then everything wrong with it.
function inspect() {
  const lines: string[] = []
  const placeOf = (el: Element) => el.closest('[data-place]')
  const label = (el: Element) => el.tagName.toLowerCase() + (el.classList.length ? '.' + Array.from(el.classList).join('.') : '')
  // The ancestor that cuts a box off. A box that scrolls does not cut, and nothing outside a fixed box can.
  const cutBy = (el: Element, rect: DOMRect) => {
    let x = true
    let y = true
    for (let up = el.parentElement; up && (x || y); up = up.parentElement) {
      const style = getComputedStyle(up)
      const box = up.getBoundingClientRect()
      const cuts = (flow: string) => flow === 'hidden' || flow === 'clip'
      if (x && cuts(style.overflowX) && (rect.right > box.right + 1 || rect.left < box.left - 1)) return up
      if (y && cuts(style.overflowY) && (rect.bottom > box.bottom + 1 || rect.top < box.top - 1)) return up
      if (!cuts(style.overflowX) && style.overflowX !== 'visible') x = false
      if (!cuts(style.overflowY) && style.overflowY !== 'visible') y = false
      if (style.position === 'fixed') break
    }
    return null
  }
  // Whether a box can make the page itself scroll sideways.
  const widensPage = (el: Element, rect: DOMRect) => {
    for (let up: Element | null = el; up; up = up.parentElement) {
      const style = getComputedStyle(up)
      if (style.position === 'fixed') return false
      if (up !== el && style.overflowX !== 'visible' && rect.right > up.getBoundingClientRect().right) return false
    }
    return true
  }
  const scrolls = document.documentElement.scrollWidth > innerWidth
  const widest = new Map<Element, string>()
  if (scrolls) for (const el of Array.from(document.querySelectorAll('[data-place], [data-place] *'))) {
    const rect = el.getBoundingClientRect()
    const place = placeOf(el)
    // The content area holds every row; only its own pill counts against it.
    if (place?.matches('.af-content') && !el.matches('[data-league-progress]')) continue
    if (!place || widest.has(place) || !rect.width || rect.right <= innerWidth + 1 || !widensPage(el, rect)) continue
    widest.set(place, 'makes the page scroll sideways (' + label(el) + ' ends ' + Math.round(rect.right - innerWidth) + 'px past the screen)')
  }
  // How many lines an element's text is set on. Boxes on one line start within a few pixels of each other.
  const lineCount = (el: Element) => {
    const text = document.createRange()
    text.selectNodeContents(el)
    const tops = Array.from(text.getClientRects()).filter(r => r.width > 0 && r.height > 0).map(r => r.top).sort((a, b) => a - b)
    return tops.filter((top, i) => i === 0 || top - tops[i - 1] > 6).length
  }
  // A carousel that scrolls sideways keeps cards off screen on purpose.
  const carousel = (el: Element) => {
    for (let up = el.parentElement; up; up = up.parentElement) {
      const flow = getComputedStyle(up).overflowX
      if ((flow === 'auto' || flow === 'scroll') && up.scrollWidth > up.clientWidth + 1) return true
    }
    return false
  }
  for (const pill of Array.from(document.querySelectorAll<HTMLElement>('[data-league-progress]'))) {
    const place = placeOf(pill)
    const rect = pill.getBoundingClientRect()
    // The pill's parent, or for a parent that is only a run of text, the box that run sits in.
    let parent = pill.parentElement as HTMLElement
    while (parent.parentElement && getComputedStyle(parent).display === 'inline') parent = parent.parentElement
    const box = parent.getBoundingClientRect()
    const why: string[] = []
    if (!(rect.width > 0 && rect.height > 0)) why.push('pill has no size')
    else {
      if (rect.left < box.left - 1) why.push('pill starts ' + Math.round(box.left - rect.left) + 'px left of ' + label(parent))
      if (rect.right > box.right + 1) why.push('pill ends ' + Math.round(rect.right - box.right) + 'px right of ' + label(parent))
      if (rect.right > innerWidth + 1 && !carousel(pill)) why.push('pill ends ' + Math.round(rect.right - innerWidth) + 'px past the screen')
      if (rect.top < box.top - 1 || rect.bottom > box.bottom + 1) why.push('pill is taller than ' + label(parent))
      if (pill.scrollWidth > pill.clientWidth + 1) why.push('pill text is clipped')
      // Some rows let a squeezed pill wrap its own text instead of spilling out. It still no longer fits on its line.
      const wraps = lineCount(pill)
      if (wraps > 1) why.push('pill wraps onto ' + wraps + ' lines')
      const cut = cutBy(pill, rect)
      if (cut) why.push('pill is cut off by ' + label(cut))
      // A league name squeezed to almost nothing beside the pill. A name that wraps onto more lines is not squeezed.
      const names = place ? Array.from(place.querySelectorAll('[data-league-name]')).filter(el => placeOf(el) === place) : []
      for (const el of names) {
        const room = el.getBoundingClientRect()
        const beside = rect.top < room.bottom && rect.bottom > room.top
        if (lineCount(el) === 1 && beside && room.height > 0 && room.width < 24) why.push('league name is left ' + Math.round(room.width) + 'px wide')
      }
    }
    if (place && widest.has(place)) why.push(widest.get(place) as string)
    const who = (place?.getAttribute('data-place') ?? 'no place') + ' / ' + pill.title + ' [' + pill.dataset.format + ']'
    if (why.length) lines.push(who + ' / ' + why.join('; '))
  }
  return lines
}

// Rows that already failed when this check was written (2026-12-23), by browser, place and width: how many
// results fail there. The check fails when a row gets worse or a new one appears. After fixing a row, lower its
// number: AF_PILL_FIT_UPDATE=1 rewrites the file from what the run measures.
const knownFile = resolve(__dirname, 'league-progress-everywhere.known.json')
const update = process.env.AF_PILL_FIT_UPDATE === '1'
const readKnown = (): Record<string, number> => existsSync(knownFile) ? JSON.parse(readFileSync(knownFile, 'utf8')) : {}
const placeOfLine = (line: string) => line.split(' / ')[0]

// Each test lays out about 1,200 pills. A busy machine needs longer than the default 30 seconds.
test.describe.configure({ timeout: 120_000 })

for (const width of widths) {
  test('league progress stays inside every row at ' + width, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 })
    await page.setContent(html)
    await expect(page.locator('[data-league-progress]')).toHaveCount(results.length * perLeague)
    const failures = await page.evaluate(inspect)
    expect.soft(await page.evaluate(() => document.documentElement.scrollWidth), 'the page scrolls sideways').toBeLessThanOrEqual(width)
    const counts = new Map<string, number>()
    for (const line of failures) counts.set(placeOfLine(line), (counts.get(placeOfLine(line)) ?? 0) + 1)
    const before = info.project.name + ' | '
    const after = ' @ ' + width
    const known = readKnown()
    const mine = Object.keys(known).filter(key => key.startsWith(before) && key.endsWith(after))
    if (update) {
      for (const key of mine) delete known[key]
      for (const [place, count] of counts) known[before + place + after] = count
      const sorted = Object.fromEntries(Object.entries(known).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      writeFileSync(knownFile, JSON.stringify(sorted, null, 2) + '\n')
      return
    }
    const worse = failures.filter(line => (counts.get(placeOfLine(line)) ?? 0) > (known[before + placeOfLine(line) + after] ?? 0))
    const better = mine.filter(key => (counts.get(key.slice(before.length, key.length - after.length)) ?? 0) < known[key])
    if (better.length) console.log('Fewer results fail than recorded. Lower them with AF_PILL_FIT_UPDATE=1:\n' + better.join('\n'))
    expect(worse.join('\n'), 'rows worse than league-progress-everywhere.known.json records').toBe('')
  })
}

// A row on the known list may hold the old 11px (the last rule in components/core-app/af-core.css) until it is
// given room. Every other row is 12px, and so is a row from the moment it leaves that list.
test('league progress text is at least 12px, outside the rows still too narrow for it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 })
  await page.setContent(html)
  const tight = new Set(Object.keys(readKnown()).map(key => key.slice(key.indexOf(' | ') + 3, key.lastIndexOf(' @ '))))
  const under = await page.locator('[data-league-progress]').evaluateAll(nodes => {
    const rows = new Map<string, string>()
    for (const node of nodes as HTMLElement[]) {
      const size = parseFloat(getComputedStyle(node).fontSize)
      const place = node.closest('[data-place]')?.getAttribute('data-place') ?? 'no place'
      if (size < 12 && !rows.has(place)) rows.set(place, place + ' / ' + node.title + ' [' + node.dataset.format + '] / font-size is ' + size + 'px')
    }
    return Array.from(rows.values())
  })
  const small = under.filter(line => !tight.has(placeOfLine(line).replace(' (first panel)', '')))
  expect(small.join('\n')).toBe('')
  // The hold must still be doing something: a list with nothing under 12px left on it means the rule can go.
  if (tight.size) expect(under.length, 'rows held at 11px').toBeGreaterThan(0)
})

'use client'

import { newIdpLeagueSlots } from '@/lib/idp/idpLineup'
import { useMemo, useState, type ReactNode } from 'react'
import type { SubPanelContext } from '@/app/league/[leagueId]/components/LeagueSettingsSubPanels'
import { InlineSettingsEditor, inlineSubPageFor } from '@/components/league-settings/hub/InlineSettingsEditor'
import { hubTabForSubPage } from '@/components/league-settings/hub/hubEditorRouting'
import { MyDraftMusicPanel, MyLineupHelpPanel } from '@/components/league-settings/hub/MyLeaguePreferences'
import type { HubInlineEditor } from '@/components/league-settings/hub/LeagueSettingsHubView'
import { buildAfOptions,
  buildAllTimeStandings,
  buildDraftGroups,
  buildGeneralGroups,
  buildNotificationGroups,
  buildRosterItems,
  buildTypeRuleGroups,
  buildWaiverGroups,
  groupScoringRules,
  HUB_KIND_META,
  type HubKind,
  type HubSettingsPayload,
} from '@/lib/league-settings-hub/hubModel'
import { LeagueSettingsHubView, type HubTabId, type HubViewData } from '@/components/league-settings/hub/LeagueSettingsHubView'
import { JoinRequestsSlot } from '@/components/league-settings/hub/JoinRequestsSlot'
import { HubCsvDownload } from '@/components/league-settings/hub/HubCsvDownload'
import { LeagueRecords, LeagueRivalries } from '@/components/league-settings/hub/LeagueRecordsRivalries'
import { LeagueDocs } from '@/components/league-settings/hub/LeagueDocs'
import { leagueConceptArtUrl, readLeagueCustomSkin } from '@/lib/league/leagueCustomSkin'
import type { LeagueDocsView } from '@/lib/league-docs/leagueDocs'
import { previewLeagueH2H } from './h2hPreviewFixture'
import { pastSeasonsFor } from '@/lib/league-settings-hub/recordBookModel'
import { HubTabFrame } from '@/components/league-settings/hub/HubTabFrame'
import { NativeLeagueWorkspace } from '@/components/league/native/NativeLeagueWorkspace'
import type { UserLeague } from '@/app/dashboard/types'
import '@/components/core-app/af-comms.css'
import { HubSetupDecisions } from '@/components/league-settings/home/HubSetupDecisions'
import { CommissionerOsRow, ImportedHostCard, ImportedLeagueHealth, ImportedSwitchSlot, NativeLeagueHealth } from '@/components/league-settings/hub/CommissionerHubExtras'
import { previewRunsItself } from './runsItselfFixture'
import { ImportedLeagueSkin } from '@/components/league-settings/ImportedLeagueSkin'
import { getAfDefaultMlbScoring } from '@/lib/mlb-scoring/MlbScoringPresets'
import { getAfDefaultNbaScoring } from '@/lib/nba-scoring/NbaScoringPresets'
import { getAfDefaultNhlScoring } from '@/lib/nhl-scoring/NhlScoringPresets'
import { getSoccerScoringPreset } from '@/lib/soccer-scoring/SoccerScoringPresets'
import { MLB_ROSTER_SLOTS } from '@/lib/mlb-roster/MlbRosterTemplates'
import { NBA_ROSTER_SLOTS } from '@/lib/nba-roster/NbaRosterTemplates'
import { NHL_ROSTER_SLOTS } from '@/lib/nhl-roster/NhlRosterTemplates'
import { SOCCER_ROSTER_SLOTS } from '@/lib/soccer-roster/SoccerRosterTemplates'

/** `?sport=` fixtures for the non-football sports: each sport's AF default scoring and roster slots. */
const SPORT_FIXTURES: Record<string, { rules: Record<string, number>; slots: Record<string, number>; defs: Array<{ key: string; label: string; shortLabel: string; color: string }> }> = {
  NBA: { rules: getAfDefaultNbaScoring().rules, slots: { PG: 1, SG: 1, SF: 1, PF: 1, C: 1, G: 1, F: 1, UTIL: 2, BN: 3, IL: 2 }, defs: NBA_ROSTER_SLOTS },
  MLB: { rules: getAfDefaultMlbScoring().rules, slots: { C: 1, '1B': 1, '2B': 1, '3B': 1, SS: 1, OF: 3, UTIL: 1, SP: 5, RP: 3, BN: 5, IL: 2 }, defs: MLB_ROSTER_SLOTS },
  NHL: { rules: getAfDefaultNhlScoring().rules, slots: { C: 2, LW: 2, RW: 2, D: 4, G: 2, UTIL: 1, BN: 4, IR: 2 }, defs: NHL_ROSTER_SLOTS },
  SOCCER: { rules: getSoccerScoringPreset('af_default').rules, slots: { GK: 1, DEF: 4, MID: 4, FWD: 2, FLEX: 1, BN: 5, IR: 1 }, defs: SOCCER_ROSTER_SLOTS },
}

const KINDS: HubKind[] = ['redraft', 'dynasty', 'keeper', 'best_ball', 'guillotine', 'devy', 'c2c', 'salary_cap', 'survivor', 'big_brother', 'zombie', 'tournament', 'survivor_guillotine', 'pirate', 'idp']
const MANAGERS = ['BlitzKing22', 'LateRoundQB', 'WaiverWizard', 'GridironGhost', 'DynastyDon', 'TacoTuesdayFF', 'RedZoneRita', 'NightOwlGM', 'FourthAndLong', 'CommishCarl', 'HailMaryHank', 'BenchMob']
const TEAMS = ['Blitz Brigade', 'Late Round Legends', 'Wizards of Waivers', 'Ghost Protocol', "Don's Dynasty", 'Taco Tuesday', 'Red Zone Royalty', 'Night Owls', 'Fourth & Long', "Carl's Kingdom", 'Hail Mary Heroes', 'Bench Mob']
/** Record Book › League Records and Rivalries: four made-up seasons, viewed as the first manager. */
const H2H_PREVIEW = previewLeagueH2H(MANAGERS)

/** Sample league docs for the preview: two docs and one piece of lore, with a long title and long text. */
function previewDocs(canEdit: boolean): LeagueDocsView {
  const at = '2026-09-02T15:00:00.000Z'
  return {
    canEdit,
    remaining: 27,
    docs: [
      {
        id: 'doc-1', kind: 'doc', title: 'League bylaws', createdAt: at, updatedAt: at,
        body: '1. Dues are $50, due before the draft. AllFantasy tracks who has paid; the money moves between us.\n2. Trades are reviewed by the commissioner within 24 hours.\n3. No tanking. A team that benches healthy starters two weeks in a row loses its first-round pick.\n\nChanges to these rules need 8 of 12 votes.',
      },
      {
        id: 'doc-2', kind: 'doc', title: 'How the draft order is set, including the lottery for the six teams that miss the playoffs', createdAt: at, updatedAt: '2026-11-20T15:00:00.000Z',
        body: 'Playoff teams pick in reverse order of finish. The six teams that miss the playoffs go into a lottery held on the first Sunday of August.',
      },
      {
        id: 'doc-3', kind: 'lore', title: 'The 2025 punishment', createdAt: at, updatedAt: at,
        body: 'Last place sat the SAT. Gridiron Ghosts scored 1040 and has not lived it down.',
      },
    ],
  }
}

/** The keys an AF-created league's scoring config stores (lib/nfl-scoring/NflScoringPresets.ts). */
const NATIVE_RULES = [
  ['passing_yards', 0.04], ['passing_td', 4], ['interception_thrown', -1], ['passing_2pt', 2],
  ['rushing_yards', 0.1], ['rushing_td', 6], ['rushing_2pt', 2],
  ['reception', 1], ['receiving_yards', 0.1], ['receiving_td', 6],
  ['fumble_lost', -2],
].map(([statKey, pointsValue]) => ({ statKey: String(statKey), pointsValue: Number(pointsValue), enabled: true }))

function fixturePayload(kind: HubKind, native = false): HubSettingsPayload {
  const carry = HUB_KIND_META[kind].carriesOver
  return {
    canEdit: true,
    settingsSnapshot: {
      trade_review_mode: kind === 'redraft' ? 'commissioner' : 'league_vote',
      commissioner_notes: kind === 'redraft' ? '' : 'Trade deadline is firm. Lineups lock at kickoff of each game.',
      conceptSetup: kind === 'survivor' ? { tribeCount: 4, playersPerTribe: 4, idolCount: 2, tribeShuffle: false } : kind === 'guillotine' ? { teamsPerChop: 1, chopTiming: 'after_stat_corrections', dangerMargin: 10 } : kind === 'big_brother' ? { nominees: 2, vetoPlayers: 6, juryAfterEvictions: 3 } : kind === 'zombie' ? { serumsToRevive: 2, ambushesPerWeek: 1, whisperer: 'random' } : kind === 'salary_cap' ? { salaryCap: 250, capGrowthPct: 5, maxContractYears: 4, deadMoneyPct: 25 } : undefined,
    },
    league: {
      id: 'kn-2026', name: 'Kingdom North', sport: 'NFL', season: 2026, timezone: 'America/New_York',
      teamCount: kind === 'zombie' ? 20 : kind === 'guillotine' ? 18 : 12, scoring: kind === 'best_ball' ? 'Half PPR' : 'PPR',
      tradeDeadlineWeek: 11, tradeReviewHours: 24, draftPickTrading: carry || kind === 'keeper', preventBenchDrops: false,
      irSlots: kind === 'best_ball' ? 0 : 2, irAllowOut: true, irAllowDoubtful: kind !== 'best_ball', allowPreDraftMoves: true, lockAllMoves: false,
      playoffTeams: 6, playoffStartWeek: 15, playoffWeeksPerRound: 1, playoffSeedingRule: 'record_then_points', playoffLowerBracket: 'consolation',
      medianGame: kind === 'redraft' ? false : undefined,
      waiverType: kind === 'zombie' ? 'none' : 'faab', waiverBudget: kind === 'guillotine' ? 1000 : 100, waiverMinBid: 0, waiverClearAfterGames: true, waiverHours: 24,
      customDailyWaivers: kind !== 'zombie', waiverProcessTime: '3:00 AM',
      waiverSchedule: { mon: 'waivers_to_fa', tue: 'waivers', wed: 'waivers', thu: 'waivers_to_fa', fri: 'waivers', sat: 'waivers', sun: 'waivers_to_fa' },
      taxiSlots: carry ? (kind === 'devy' || kind === 'c2c' ? 6 : 4) : undefined, taxiAllowNonRookies: false, taxiYearsLimit: 1, taxiDeadlineWeek: 8,
      keeperCount: kind === 'keeper' ? 3 : undefined, keeperMaxYears: 3, keeperCostSystem: 'round_based', keeperRoundPenalty: 1, keeperWaiverAllowed: true, keeperConflictRule: 'player_chooses', keeperMissedDeadlineRule: 'auto_no_keepers', keeperSelectionDeadline: '2027-08-30T23:00:00Z',
      teams: [],
    },
    settings: { draftType: kind === 'salary_cap' ? 'auction' : kind === 'dynasty' ? 'linear' : 'snake', rounds: kind === 'dynasty' ? 4 : 15, pickTimerPreset: '60s', draftDateUtc: '2026-11-19T01:00:00Z', autostart: true, cpuAutoPick: true, alphabeticalSort: false, playerPool: kind === 'dynasty' ? 'rookies_only' : 'all' },
    scoringConfig: {
      formatType: 'ppr',
      rules: native ? NATIVE_RULES : [
        { statKey: 'pass_yd', pointsValue: 0.04, enabled: true }, { statKey: 'pass_td', pointsValue: 4, enabled: true }, { statKey: 'pass_int', pointsValue: -1, enabled: true }, { statKey: 'pass_2pt', pointsValue: 2, enabled: true }, { statKey: 'pass_cmp', pointsValue: 0.1, enabled: true },
        { statKey: 'rush_yd', pointsValue: 0.1, enabled: true }, { statKey: 'rush_td', pointsValue: 6, enabled: true }, { statKey: 'rush_2pt', pointsValue: 2, enabled: true },
        { statKey: 'rec', pointsValue: kind === 'best_ball' ? 0.5 : 1, enabled: true }, { statKey: 'rec_yd', pointsValue: 0.1, enabled: true }, { statKey: 'rec_td', pointsValue: 6, enabled: true },
        { statKey: 'fgm_0_19', pointsValue: 3, enabled: true }, { statKey: 'fgm_50p', pointsValue: 5, enabled: true }, { statKey: 'xpm', pointsValue: 1, enabled: true },
        { statKey: 'def_int', pointsValue: 2, enabled: true }, { statKey: 'def_td', pointsValue: 6, enabled: true }, { statKey: 'sack', pointsValue: 1, enabled: true },
        { statKey: 'fum_lost', pointsValue: -2, enabled: true },
      ],
    },
  }
}

function fixtureRoster(kind: HubKind) {
  if (kind === 'idp') return { rosterConfig: { sections: [{ key: 'pro', label: 'Pro roster', slots: newIdpLeagueSlots('NFL', { bench: 6, ir: 2 }) }] } }
  const pro: Record<string, number> = { QB: 1, RB: 2, WR: kind === 'dynasty' || kind === 'best_ball' ? 3 : 2, TE: 1, FLEX: kind === 'guillotine' ? 2 : 1 }
  if (HUB_KIND_META[kind].carriesOver) pro.SUPER_FLEX = 1
  if (!HUB_KIND_META[kind].carriesOver && kind !== 'best_ball') { pro.K = 1; pro.DEF = 1 }
  pro.BN = kind === 'dynasty' || kind === 'devy' ? 15 : kind === 'best_ball' ? 10 : 6
  if (kind !== 'best_ball') pro.IR = 2
  if (HUB_KIND_META[kind].carriesOver) pro.TAXI = kind === 'dynasty' ? 4 : 6
  if (kind === 'devy') pro.DEVY = 6
  const sections = [{ key: 'pro', label: 'Pro roster', slots: pro }]
  if (kind === 'c2c') sections.push({ key: 'college', label: 'College roster', slots: { QB: 1, RB: 2, WR: 2, TE: 1, FLEX: 1, BN: 13 } })
  return { rosterConfig: { sections } }
}

const FRAME_TABS = [
  { id: 'native_home', label: 'League home' }, { id: 'matchups', label: 'Matchups' }, { id: 'roster', label: 'My Team' },
  { id: 'standings', label: 'Standings' }, { id: 'settings', label: 'League settings' },
]

/** The league page around its Settings tab, as LeagueShell draws it: the workspace, the hub's own frame, the chat bubble. */
function LeagueFrame({ kind, sport, skin, children }: { kind: HubKind; sport: string; skin: string | null; children: ReactNode }) {
  const variant = ['zombie', 'pirate', 'guillotine', 'survivor'].includes(kind) ? kind : null
  const league = {
    id: 'kn-2026', name: 'Kingdom North', platform: 'allfantasy', sport, season: 2026, currentWeek: 10, teamCount: 12, scoring: 'PPR',
    format: variant ?? 'redraft', leagueType: variant ?? 'redraft', leagueVariant: variant, isDynasty: false, isCommissioner: true,
    lifecycleState: 'in_season', settings: skin ? { af_league_skin: skin } : {},
  } as unknown as UserLeague
  return (
    <div className="af-core">
      <NativeLeagueWorkspace native league={league} leagues={[league]} tabs={FRAME_TABS} activeTab="settings" isCommissioner
        onSelectTab={() => {}} onOpenSettings={() => {}} leftPanel={null} rightPanel={null}
        seasonFacts={{ totalWeeks: 17, playoffStartWeek: 15, draftComplete: true }}>
        <HubTabFrame>{children}</HubTabFrame>
      </NativeLeagueWorkspace>
      <button type="button" className="af-cm-launch" aria-label="Open chat" />
    </div>
  )
}

/**
 * `importedFrom` previews an imported league's read-only mirror; `embedded` drops the page chrome and the
 * kind switcher, for /e2e/league-settings-guide, which draws the hub inside the real /core shell.
 */
export function HubPreviewClient({
  type,
  role,
  tab,
  native = false,
  sport = 'NFL',
  importedFrom = null,
  embedded = false,
  inline = false,
  setup = false,
  skin = null,
  frame = false,
  panel = null,
}: {
  /** `?panel=roster`: opens that editor at the top of its tab, as a link into Settings does. Needs `inline`. */
  panel?: string | null
  /** `?frame=1`: inside the league page's own frame, where a sticky bar has to work, with the chat bubble. */
  frame?: boolean
  /** `?skin=cyberpunk`: the league's picked skin. */
  skin?: string | null
  /** `?inline=1`: edit in place, as a redraft league's Settings tab does, with the real editors. */
  inline?: boolean
  /** `?setup=1`: before the draft (the 5-decisions card heads the Commissioner Hub). */
  setup?: boolean
  type: string
  role: 'commish' | 'manager'
  tab: string
  native?: boolean
  sport?: string
  importedFrom?: string | null
  embedded?: boolean
}) {
  const sf = SPORT_FIXTURES[sport]
  const [kind, setKind] = useState<HubKind>((KINDS as string[]).includes(type) ? (type as HubKind) : 'redraft')
  const [commish, setCommish] = useState(role === 'commish')
  const [muted, setMuted] = useState<string[]>([])
  const [leagueOn, setLeagueOn] = useState(true)
  const [co, setCo] = useState<Record<string, boolean>>({ t10: true })
  const [note, setNote] = useState<string | null>(null)
  // The real editors, fed a fixture league. Their reads and saves go to the dev server (stubbed by the e2e spec).
  const editorCtx = useMemo(() => {
    const fixture = fixturePayload('redraft', native).league as Record<string, unknown>
    const league = { ...fixture, id: 'kn-2026', name: 'Kingdom North', sport, platform: 'allfantasy', platformLeagueId: 'kn-2026', leagueSize: 12, userId: 'u-commish', bestBallMode: kind === 'best_ball', settings: skin ? { af_league_skin: skin } : {}, teams: [] }
    return {
      league, displayLeague: league, userId: 'u-commish', userTeam: null, sleeperLeagueId: null, platformLeagueId: 'kn-2026',
      isCommissioner: commish, isHeadCommissioner: commish, sleeperMemberMap: {}, onGoToDraftTab: () => {}, commissionerToolsView: null,
    } as unknown as SubPanelContext
  }, [native, sport, commish, skin, kind])
  const inlineEditor = useMemo<HubInlineEditor | undefined>(() => {
    if (!inline) return undefined
    return { canInline: (panel) => inlineSubPageFor(panel) != null, render: (panel) => <InlineSettingsEditor ctx={editorCtx} panel={panel} /> }
  }, [inline, editorCtx])
  const directEditor = useMemo(() => {
    const id = panel ? inlineSubPageFor(panel) : null
    return panel && id ? { panel, title: panel, tab: hubTabForSubPage(id), nonce: 1 } : null
  }, [panel])
  // `&setup=1`: the pre-draft "5 decisions" card at the top of the Commissioner Hub, as the league page shows it.
  const setupDecisions = setup && commish ? <HubSetupDecisions ctx={editorCtx} /> : undefined

  const data: HubViewData = useMemo(() => {
    const p = fixturePayload(kind, native)
    p.canEdit = commish
    if (p.league) p.league.sport = sport
    if (sf) p.scoringConfig = { formatType: 'points', rules: Object.entries(sf.rules).map(([statKey, pointsValue]) => ({ statKey, pointsValue, enabled: true })) }
    const groups = buildNotificationGroups(kind, commish, sport)
    const on: Record<string, boolean> = {}
    for (const g of groups) for (const r of g.rows) on[r.id] = !muted.includes(r.id) && r.id !== 'league_drama'
    return {
      leagueId: 'kn-2026', kind, leagueName: 'Kingdom North', leagueAvatarUrl: null, sport, season: 2026,
      teamCount: Number(p.league?.teamCount), leagueArt: null, canEdit: commish, isHeadCommissioner: commish, importedFrom,
      leagueSkin: { current: readLeagueCustomSkin({ af_league_skin: skin }), art: leagueConceptArtUrl({ leagueType: kind }) },
      myTeam: { name: 'Ghost Protocol', avatarUrl: null },
      notifications: { groups, on, leagueEnabled: leagueOn },
      general: buildGeneralGroups(p, kind), waivers: buildWaiverGroups(p, kind), typeRules: buildTypeRuleGroups(p, kind),
      commissionerNote: note ?? (p.settingsSnapshot?.commissioner_notes as string) ?? null,
      positionLimits: importedFrom ? null : { QB: 3, K: 1 },
      idpRoster: kind === 'idp' && !importedFrom,
      roster: sf ? buildRosterItems({ rosterConfig: { sections: [{ key: 'pro', label: 'Roster', slots: sf.slots }] } }, sf.defs, sport) : buildRosterItems(fixtureRoster(kind), [], sport),
      scoring: { preset: sf ? 'AllFantasy Default' : kind === 'best_ball' ? 'Half PPR' : 'PPR', categories: groupScoringRules(p.scoringConfig?.rules, sport) },
      draft: buildDraftGroups(p),
      draftOrder: MANAGERS.map((m, i) => ({ slot: i + 1, name: MANAGERS[(i * 5 + 3) % 12] })),
      members: MANAGERS.map((m, i) => ({ id: `t${i + 1}`, name: m, teamName: TEAMS[i], avatarUrl: null, isCommissioner: i === 3, isCoCommissioner: Boolean(co[`t${i + 1}`]), isYou: i === 3, paid: i === 0 || i === 3 })),
      coOwners: { rosterId: 'r4', invitations: [{ id: 'c1', name: 'SundayScaries', accepted: true }, { id: 'c2', name: 'FlexFiend', accepted: false }] },
      invite: { link: commish ? 'https://allfantasy.ai/join/7Q2K9X41' : null, filled: 12, capacity: 12 },
      draftHistory: { title: kind === 'dynasty' ? '2026 Rookie Draft' : '2026 Season Draft', status: 'completed · snake · 15 rounds', resultsHref: '/league/kn-2026/draft-results' },
      // Through the same shaping the real hub uses: 2026 is being played, so it is not a past season.
      seasons: pastSeasonsFor([
        { season: 2026, championName: null, runnerUpName: null, status: 'active' },
        ...[2025, 2024, 2023, 2022].map((y, i) => ({ season: y, championName: MANAGERS[i * 2], runnerUpName: MANAGERS[i * 2 + 1], status: 'complete' })),
        { season: 2021, championName: null, runnerUpName: null, status: 'complete' },
      ]),
      standings: buildAllTimeStandings(MANAGERS.map((m, i) => ({ managerName: m, managerAvatar: null, totalWins: 46 - i * 2, totalLosses: 24 + i * 2, totalTies: 0, winPct: (46 - i * 2) / 70, totalPoints: 6412.3 - i * 61.4, seasonsPlayed: 5, championships: i < 4 ? 1 : 0 }))),
      // Native leagues whose record-book engine has not run: team highs come from final results.
      highScores: native
        ? TEAMS.slice(0, 8).map((t, i) => ({ rank: i + 1, holder: t, season: 2026 - (i % 2), week: [7, 3, 11, 5, 14, 2, 9, 6][i], value: (171.42 - i * 4.1).toFixed(2) }))
        : MANAGERS.slice(0, 8).map((m, i) => ({ rank: i + 1, holder: m, season: 2025 - (i % 4), value: (212.68 - i * 3.4).toFixed(2) })),
      highScoresSeasons: native ? [2026, 2025] : null,
      playerHighScores: {
        seasons: [2026, 2025],
        rows: [['J. Allen', 'Late Round Legends', 2025, 14, 56.58], ['J. Gibbs', 'Blitz Brigade', 2026, 6, 54.9], ['J. Chase', 'Ghost Protocol', 2025, 10, 51.2], ['L. Jackson', 'Wizards of Waivers', 2026, 3, 50.36], ['C. McCaffrey', "Don's Dynasty", 2025, 16, 49.1], ['A. St. Brown', 'Night Owls', 2026, 9, 46.2], ['J. Hurts', 'Red Zone Royalty', 2025, 7, 45.8], ['B. Robinson', 'Taco Tuesday', 2026, 2, 44.7]]
          .map(([name, team, season, week, pts], i) => ({ rank: i + 1, name: String(name), team: String(team), season: Number(season), week: Number(week), points: Number(pts).toFixed(2) })),
      },
      // Week 10 is open with three changed players; week 9 was checked and nothing moved; earlier
      // weeks were never checked (no `changes`), so all three states of the card are one click apart.
      afOptions: buildAfOptions(p, kind, 'kn-2026'),
      // Commissioner Hub › Dynasty tools, as LeagueSettingsHub sets it (dispersal-draft eligibility).
      dynastyTools: commish && HUB_KIND_META[kind].carriesOver,
      // Connected leagues (Phase C4), sample: a Zombie universe, a tournament round, Survivor's two islands.
      connected: kind === 'zombie'
        ? { kind: 'zombie', name: 'The Outbreak', hubHref: '#', isGroupOwner: true, draftSchedule: { kind: 'zombie', universeId: 'u1' }, leagues: [
            { leagueId: 'kn-2026', name: 'Kingdom North', role: 'Gamma', status: 'in_season', draftAt: null, current: true },
            { leagueId: 'z2', name: 'Outbreak South', role: 'Gamma', status: 'in_season', draftAt: null, current: false },
            { leagueId: 'z3', name: 'Quarantine Zone', role: 'Beta', status: 'setup', draftAt: '2026-11-29T00:00:00Z', current: false },
          ] }
        : kind === 'tournament'
          ? { kind: 'tournament', name: 'Fall Classic', hubHref: '#', isGroupOwner: false, draftSchedule: null, leagues: [
              { leagueId: 'kn-2026', name: 'Group A', role: 'Round 1', status: 'forming', draftAt: null, current: true },
              { leagueId: 't2', name: 'Group B', role: 'Round 1', status: 'forming', draftAt: null, current: false },
              { leagueId: null, name: 'Group C', role: 'Round 1', status: 'forming', draftAt: null, current: false },
            ] }
          : kind === 'survivor'
            ? { kind: 'survivor', name: 'Kingdom North', hubHref: '#', isGroupOwner: true, draftSchedule: null, leagues: [
                { leagueId: 'kn-2026', name: 'Kingdom North', role: 'Main Island', status: 'in_season', draftAt: null, current: true },
                { leagueId: 'x2', name: 'Kingdom North Exile', role: 'Exile Island', status: 'in_season', draftAt: null, current: false },
              ] }
            : null,
      // Commissioner Hub "Needs you" (sample; the live list comes from /api/leagues/[id]/commissioner-hub).
      // League care's editors that need server data (sample; live from /api/leagues/[id]/commissioner-hub `extras`).
      opsData: {
        recipes: {
          values: { lineupReminder: true, weeklyRecap: true, inactivityWarning: false, votingDeadline: false, playoffAnnouncement: true },
          saved: true, updatedAt: null, sendEnabled: true, chimmySpeaksUp: true,
          catalog: [
            { key: 'lineupReminder', label: 'Lineup reminder', description: 'A nudge before lineups lock.', cadence: 'Weekly', unavailable: null },
            { key: 'weeklyRecap', label: 'Weekly recap', description: 'The week’s story, posted to league chat.', cadence: 'Weekly', unavailable: null },
          ],
        },
        publicStandings: { enabled: false, url: '/standings/kn-2026' },
        formatTemplate: null,
        waiverBudget: importedFrom ? { value: 100, settableHere: importedFrom.toLowerCase() === 'yahoo' } : null,
        depth: null,
      } as unknown as HubViewData['opsData'],
      // The real builder over a made-up league (./runsItselfFixture); a switch here saves nothing.
      runsItself: commish
        ? previewRunsItself({
            host: importedFrom,
            format: kind === 'guillotine' || kind === 'big_brother' || kind === 'survivor' || kind === 'zombie' || kind === 'pirate' ? kind : null,
            dynasty: kind === 'dynasty',
            bestBall: kind === 'best_ball',
          })
        : undefined,
      commissionerTasks: {
        cards: [
          { id: 's1', severity: 'bad', source: 'review', title: 'A trade is waiting on your review', detail: 'Blitz Brigade sends Justin Jefferson for Bijan Robinson and a 2027 1st.', due: null, action: { label: 'Review', href: '#', external: false } },
          { id: 's2', severity: 'warn', source: 'health', title: '2 teams have an empty starting slot', detail: 'Taco Tuesday and Gridiron Ghosts, before Sunday’s lock.', due: null, action: { label: 'Remind them', href: '#', external: false } },
          { id: 's3', severity: 'info', source: 'deadline', title: 'Trade deadline in 5 days', detail: 'Week 11, Wednesday 11:59 PM.', due: null, action: null },
        ],
        overflow: [
          { id: 's4', severity: 'info', source: 'deadline', title: 'Rookie draft not scheduled', detail: 'Set a date so managers can queue players.', due: null, action: null },
        ],
      },
      correctionWeeks: {
        season: 2026,
        weeks: Array.from({ length: 10 }, (_, i) => ({
          week: i + 1,
          final: i < 9,
          rescoredAt: i === 4 ? '2026-10-08T14:00:00Z' : null,
          ...(i === 9
            ? { changes: [
                { player: 'Bijan Robinson', position: 'RB', team: 'Blitz Brigade', before: 18.4, after: 21.4, delta: 3 },
                { player: 'CeeDee Lamb', position: 'WR', team: 'Gridiron Ghosts', before: 24.1, after: 22.9, delta: -1.2 },
                { player: 'Sam LaPorta', position: 'TE', team: 'Taco Tuesday', before: 11.6, after: 12.1, delta: 0.5 },
              ] }
            : i === 8 ? { changes: [] } : {}),
        })),
      },
    }
  }, [kind, commish, muted, leagueOn, co, note, native, sport, sf, importedFrom, skin])

  // As LeagueSettingsHub mounts it for an imported league.
  const importedSkinPicker = (
    <div className="af-core af-lsh-core-host af-league-admin min-w-0">
      <ImportedLeagueSkin leagueId="kn-2026" league={{ leagueType: kind, settings: { af_league_skin: skin } }} canEdit hasAfCommissionerSub headingHidden />
    </div>
  )

  const hub = (
    <LeagueSettingsHubView
      key={kind + String(commish)}
      data={data}
      initialTab={(['my', 'setup', 'members', 'hub', 'record'].includes(tab) ? tab : 'setup') as HubTabId}
      inlineEditor={inlineEditor}
      directEditor={directEditor}
      sleeperLayout={kind === 'redraft'}
      slots={{ exportCsv: <HubCsvDownload leagueId="kn-2026" />, leagueDocs: <LeagueDocs key={String(commish)} leagueId="kn-2026" preload={previewDocs(commish)} />, leagueRecords: <LeagueRecords leagueId="kn-2026" preload={H2H_PREVIEW} />, rivalries: <LeagueRivalries leagueId="kn-2026" preload={H2H_PREVIEW} />, setupDecisions, ...(!importedFrom && commish ? { joinRequests: <JoinRequestsSlot leagueId="kn-2026" />, leagueHealth: <NativeLeagueHealth leagueId="kn-2026" onOpenTab={() => {}} onOpenSettings={() => {}} />, commissionerOs: <CommissionerOsRow leagueId="kn-2026" /> } : {}), ...(importedFrom && commish ? { importedCommish: <ImportedSwitchSlot leagueId="kn-2026" />, leagueSkin: importedSkinPicker, importedHost: <ImportedHostCard sport="NFL" leagueName="Kingdom North" platform={importedFrom.toLowerCase()} sourceLeagueId="1180000000000000000" season={2026} />, leagueHealth: <ImportedLeagueHealth leagueId="kn-2026" />, commissionerOs: <CommissionerOsRow leagueId="kn-2026" /> } : {}), ...(inline ? { myDraftMusic: <MyDraftMusicPanel leagueId="kn-2026" />, myLineupHelp: <MyLineupHelpPanel leagueId="kn-2026" /> } : {}) }}
      cb={{
        onToggleSetting: () => {},
        onSetSetting: async () => null,
        onSaveTeamName: async () => null,
        onSaveNote: async (t) => { setNote(t); return null },
        onToggleNotification: (id, isOn) => setMuted((m) => (isOn ? m.filter((x) => x !== id) : [...m, id])),
        onToggleLeagueNotifications: setLeagueOn,
        onToggleCoCommissioner: (id, next) => setCo((c) => ({ ...c, [id]: next })),
        onInviteCoOwner: async () => null,
        onOpenEditor: () => {},
        onLeaveLeague: importedFrom ? undefined : () => {},
        onCopy: () => {},
        onScheduleConnectedDrafts: async () => null,
        // The stat sheet opens only with a writer; the preview accepts every save and changes nothing.
        ...(commish ? { onSetScoringRule: async () => ({ error: null }) } : {}),
      }}
    />
  )
  if (embedded) return hub
  if (frame) return <LeagueFrame kind={kind} sport={sport} skin={skin}>{hub}</LeagueFrame>

  return (
    <div className="af-lsh-preview-page" style={{ minHeight: '100vh', fontFamily: 'Inter, "Segoe UI", system-ui, sans-serif' }}>
      {/* The page follows the app's mode like /league does, so a light-mode regression shows up here. */}
      <style>{'.af-lsh-preview-page{background:#050814}html[data-mode="light"] .af-lsh-preview-page{background:var(--bg,#f7f8fb)}'}</style>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, padding: '10px 14px', borderBottom: '1px dashed #262c6a', background: '#070c1e' }} data-testid="hub-preview-controls">
        {KINDS.map((k) => (
          <button key={k} type="button" onClick={() => setKind(k)} aria-pressed={k === kind} style={{ minHeight: 32, padding: '0 10px', borderRadius: 16, border: `1px solid ${k === kind ? '#22d3ee' : '#262c6a'}`, background: k === kind ? 'rgba(34,211,238,.15)' : 'transparent', color: '#e6edf7', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>{HUB_KIND_META[k].label}</button>
        ))}
        <button type="button" onClick={() => setCommish((c) => !c)} style={{ marginLeft: 'auto', minHeight: 32, padding: '0 12px', borderRadius: 16, border: '1px solid #262c6a', background: '#12163e', color: '#e6edf7', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>{commish ? 'Viewing as commissioner' : 'Viewing as manager'}</button>
      </div>
      <div style={{ maxWidth: 1180, margin: '0 auto', padding: '16px 14px 48px' }}>
        <LeagueSettingsHubView
          key={kind + String(commish)}
          data={data}
          initialTab={(['my', 'setup', 'members', 'hub', 'record'].includes(tab) ? tab : 'setup') as HubTabId}
              inlineEditor={inlineEditor}
      sleeperLayout={kind === 'redraft'}
          slots={{ exportCsv: <HubCsvDownload leagueId="kn-2026" />, leagueDocs: <LeagueDocs key={String(commish)} leagueId="kn-2026" preload={previewDocs(commish)} />, leagueRecords: <LeagueRecords leagueId="kn-2026" preload={H2H_PREVIEW} />, rivalries: <LeagueRivalries leagueId="kn-2026" preload={H2H_PREVIEW} />, setupDecisions, ...(!importedFrom && commish ? { joinRequests: <JoinRequestsSlot leagueId="kn-2026" />, leagueHealth: <NativeLeagueHealth leagueId="kn-2026" onOpenTab={() => {}} onOpenSettings={() => {}} />, commissionerOs: <CommissionerOsRow leagueId="kn-2026" /> } : {}), ...(importedFrom && commish ? { importedCommish: <ImportedSwitchSlot leagueId="kn-2026" />, leagueSkin: importedSkinPicker, importedHost: <ImportedHostCard sport="NFL" leagueName="Kingdom North" platform={importedFrom.toLowerCase()} sourceLeagueId="1180000000000000000" season={2026} />, leagueHealth: <ImportedLeagueHealth leagueId="kn-2026" />, commissionerOs: <CommissionerOsRow leagueId="kn-2026" /> } : {}), ...(inline ? { myDraftMusic: <MyDraftMusicPanel leagueId="kn-2026" />, myLineupHelp: <MyLineupHelpPanel leagueId="kn-2026" /> } : {}) }}
          cb={{
            onToggleSetting: () => {},
            onSaveTeamName: async () => null,
            onSaveNote: async (t) => { setNote(t); return null },
            onToggleNotification: (id, isOn) => setMuted((m) => (isOn ? m.filter((x) => x !== id) : [...m, id])),
            onToggleLeagueNotifications: setLeagueOn,
            onToggleCoCommissioner: (id, next) => setCo((c) => ({ ...c, [id]: next })),
            onInviteCoOwner: async () => null,
            onOpenEditor: () => {},
            onLeaveLeague: () => {},
            onCopy: () => {},
            onScheduleConnectedDrafts: async () => null,
          }}
        />
      </div>
    </div>
  )
}

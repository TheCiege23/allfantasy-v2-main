import { readSurvivorFullSeasonPlan } from '@/lib/survivor/survivorFullSeasonPlan'
import { normalizeSurvivorFoundationSettings } from '@/lib/survivor/survivorSettings'
/**
 * Runs all sport-specific bootstrap steps after league creation so the league
 * has correct roster, scoring, waiver, settings, and context for its sport.
 */
import type { LeagueSport, Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { bootstrapLeagueRoster } from '@/lib/roster-defaults/LeagueRosterBootstrapService'
import { initializeLeagueWithSportDefaults } from '@/lib/sport-defaults/LeagueCreationInitializer'
import { resolveSportConfigForLeague } from '@/lib/multi-sport/SportConfigResolver'
import { bootstrapLeagueScoring } from '@/lib/scoring-defaults/LeagueScoringBootstrapService'
import { bootstrapLeaguePlayerPool } from '@/lib/sport-teams/LeaguePlayerPoolBootstrapService'
import { bootstrapLeagueDraftConfig } from '@/lib/draft-defaults/LeagueDraftBootstrapService'
import { bootstrapLeagueWaiverSettings } from '@/lib/waiver-defaults/LeagueWaiverBootstrapService'
import { bootstrapLeaguePlayoffConfig } from '@/lib/playoff-defaults/LeaguePlayoffBootstrapService'
import { bootstrapLeagueScheduleConfig } from '@/lib/schedule-defaults/LeagueScheduleBootstrapService'
import { getDefaultScheduleConfig, type ScheduleSport } from '@/lib/fantasy-schedule/types'
import { updateScheduleConfigForLeague } from '@/lib/fantasy-schedule/ScheduleConfigService'
import { createDefaultLeagueRosterConfig, getRosterEngineRegistry, type SupportedRosterSport } from '@/lib/roster-engine'
import { warmLeagueSportsDataAfterCreate } from '@/lib/league-creation/warmLeagueSportsData'
import { receptionPointsForScoringPresetId } from '@/lib/league-creation-preset/scoring-presets'
import { notifySurvivorCommissionerOnce } from '@/lib/survivor/survivorCommissionerAlerts'

/**
 * Tell the live scorer the league's reception value. `calculateScoreFromSportConfig` falls back
 * to `sportConfig.scoringPreset` — defaulting to full PPR — whenever no scoring store overrides
 * `rec`, and nothing wrote it at create. College football has no store the scorer reads, so every
 * NCAAF league scored full PPR, including the half-PPR default.
 */
async function seedFootballReceptionPreset(
  leagueId: string,
  receptionPoints: number | null,
  options: { enableTEPremium?: boolean } = {},
): Promise<void> {
  if (receptionPoints == null) return
  const scoringPreset = receptionPoints === 1 ? 'PPR' : receptionPoints === 0 ? 'STANDARD' : 'HALF_PPR'
  const row = await prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true } })
  const current = (row?.settings as Record<string, unknown> | null) ?? {}
  const sportConfig =
    current.sportConfig && typeof current.sportConfig === 'object' && !Array.isArray(current.sportConfig)
      ? (current.sportConfig as Record<string, unknown>)
      : {}
  await prisma.league.update({
    where: { id: leagueId },
    // TE premium is scored only when the engine's TE_PREMIUM toggle is on (`enableTEPremium`); the
    // per-catch amount itself lives in `nfl_scoring_config.rules.te_premium`.
    data: { settings: { ...current, sportConfig: { ...sportConfig, scoringPreset, ...(options.enableTEPremium ? { enableTEPremium: true } : {}) } } as Prisma.InputJsonValue },
  })
}

export interface BootstrapResult {
  roster: { templateId: string }
  settings: { settingsApplied: boolean; waiverApplied: boolean }
  scoring: { templateId: string; isDefault: boolean }
  playerPool: { playerCount: number; teamCount: number }
  draft: { draftConfigApplied: boolean }
  waiver: { waiverSettingsApplied: boolean }
  playoff: { playoffConfigApplied: boolean }
  schedule: { scheduleConfigApplied: boolean }
}

/**
 * Run full sport-specific bootstrap after league create.
 * Call once after League is created; idempotent where applicable.
 * When League.settings has roster_format_type or scoring_format_type (e.g. dynasty), those are used for roster/scoring.
 */
export async function runLeagueBootstrap(
  leagueId: string,
  leagueSport: LeagueSport,
  scoringFormat?: string
): Promise<BootstrapResult> {
  const config = resolveSportConfigForLeague(leagueSport)
  const leagueRow = await prisma.league.findUnique({
    where: { id: leagueId },
    select: { settings: true, scoringPresetId: true },
  })
  const settings = (leagueRow?.settings as Record<string, unknown>) ?? {}
  // Points per reception of the preset the manager picked (football only; null otherwise).
  const receptionPoints = receptionPointsForScoringPresetId(leagueRow?.scoringPresetId)
  const rosterFormat =
    (settings.roster_format_type as string) ?? (settings.roster_format as string) ?? scoringFormat ?? config.defaultFormat
  const scoringFormatResolved =
    (settings.scoring_format_type as string) ?? (settings.scoring_format as string) ?? scoringFormat ?? config.defaultFormat
  const isIdp =
    leagueSport === 'NFL' &&
    (rosterFormat === 'IDP' || rosterFormat === 'idp' || scoringFormatResolved === 'IDP' || scoringFormatResolved === 'idp')

  const rosterResult = await bootstrapLeagueRoster(leagueId, leagueSport, rosterFormat).then((r) => ({
    templateId: r.templateId,
  }))

  // Apply/merge full sport defaults first so downstream boosters only backfill true gaps.
  const settingsResult = await initializeLeagueWithSportDefaults({
    leagueId,
    sport: leagueSport,
    mergeIfExisting: true,
  })

  const scoringResult = await bootstrapLeagueScoring(leagueId, leagueSport, scoringFormatResolved).then(
    (r) => ({
      templateId: r.templateId,
      isDefault: r.isDefault,
    })
  )

  const poolResult = await bootstrapLeaguePlayerPool(leagueId, leagueSport).catch(
    () =>
      ({
        playerCount: 0,
        teamCount: 0,
      }) as { playerCount: number; teamCount: number }
  )

  // Keep settings writes sequential to avoid read-modify-write races.
  const draftResult = await bootstrapLeagueDraftConfig(leagueId).catch(() => ({
    leagueId,
    draftConfigApplied: false,
    sport: String(leagueSport),
    variant: null,
  }))
  const playoffResult = await bootstrapLeaguePlayoffConfig(leagueId).catch(() => ({
    leagueId,
    playoffConfigApplied: false,
    sport: String(leagueSport),
    variant: null,
  }))
  const scheduleResult = await bootstrapLeagueScheduleConfig(leagueId).catch(() => ({
    leagueId,
    scheduleConfigApplied: false,
    sport: String(leagueSport),
    variant: null,
  }))

  // Apply fantasy-schedule defaults (volume thresholds, dynamic low-volume days, etc.)
  // These are sport-specific and power the scheduling intelligence layer for specialty leagues.
  try {
    const sportKey = String(leagueSport).toUpperCase() as ScheduleSport
    const fantasyScheduleDefaults = getDefaultScheduleConfig(sportKey)
    await updateScheduleConfigForLeague(leagueId, fantasyScheduleDefaults)
  } catch {
    // Non-fatal — league still works with runtime defaults from getDefaultScheduleConfig()
  }

  // Apply sport-specific scoring preset defaults
  if (leagueSport === 'NBA') {
    try {
      const { applyDefaultNbaScoringOnCreate } = await import('@/lib/nba-scoring')
      await applyDefaultNbaScoringOnCreate(leagueId)
    } catch { /* non-fatal */ }
  }
  if (leagueSport === 'MLB' && !settings.importCarryover) {
    try {
      const { applyDefaultMlbScoringOnCreate } = await import('@/lib/mlb-scoring')
      await applyDefaultMlbScoringOnCreate(leagueId)
    } catch { /* non-fatal */ }
  }
  if (leagueSport === 'NHL') {
    try {
      const { applyDefaultNhlScoringOnCreate } = await import('@/lib/nhl-scoring')
      await applyDefaultNhlScoringOnCreate(leagueId)
    } catch { /* non-fatal */ }
  }
  let nflTePremium = false
  // An imported league carried over its own rules (`importedNflScoring`); seeding the preset here
  // would replace them, the same reason MLB skips its seed above.
  const nflImportedScoring = asObject(settings.nfl_scoring_config).source === 'IMPORTED_MAPPED'
  if (leagueSport === 'NFL' && !nflImportedScoring) {
    try {
      // ESPN / Sleeper presets seed that site's own rules; TE premium adds its per-catch amount.
      const { applyDefaultNflScoringOnCreate, nflScoringSeedForCreate } = await import('@/lib/nfl-scoring')
      const seed = nflScoringSeedForCreate({
        scoringPresetId: leagueRow?.scoringPresetId,
        tePremiumPoints: settings.te_premium_points,
        zombieBetaDefaults: (settings.league_type ?? settings.leagueType) === 'zombie',
      })
      await applyDefaultNflScoringOnCreate(leagueId, seed.presetKey, seed.rules)
      nflTePremium = seed.enableTEPremium
      await fillEmptyScoringRulebook(leagueId, seed.rules)
    } catch { /* non-fatal */ }
  }
  if (leagueSport === 'NCAAF') {
    try {
      const { applyDefaultNcaafScoringOnCreate } = await import('@/lib/ncaaf-scoring')
      const { normalizeTePremiumPoints } = await import('@/lib/nfl-scoring')
      const ncaafTePremium = normalizeTePremiumPoints(settings.te_premium_points)
      await applyDefaultNcaafScoringOnCreate(leagueId, receptionPoints, ncaafTePremium)
      nflTePremium = ncaafTePremium !== null
    } catch { /* non-fatal */ }
  }
  if (leagueSport === 'NCAAB') {
    try {
      const { applyDefaultNcaabScoringOnCreate } = await import('@/lib/ncaab-scoring')
      await applyDefaultNcaabScoringOnCreate(leagueId)
    } catch { /* non-fatal */ }
  }
  if (leagueSport === 'SOCCER') {
    try {
      const { applyDefaultSoccerScoringOnCreate } = await import('@/lib/soccer-scoring')
      await applyDefaultSoccerScoringOnCreate(leagueId)
    } catch { /* non-fatal */ }
  }

  if (leagueSport === 'NFL' || leagueSport === 'NCAAF') {
    try {
      await seedFootballReceptionPreset(leagueId, receptionPoints, { enableTEPremium: nflTePremium })
    } catch { /* non-fatal */ }
  }

  // Apply unified roster defaults (one-league one-config) through the shared roster engine.
  const leagueType = (settings.league_type as string) ?? (settings.leagueType as string) ?? 'redraft'
  const rosterRegistry = getRosterEngineRegistry()
  if (rosterRegistry.isSupported(String(leagueSport)) && !(leagueSport === 'MLB' && settings.importCarryover)) {
    try {
      await createDefaultLeagueRosterConfig(leagueId, leagueSport as SupportedRosterSport, leagueType)
    } catch {
      // non-fatal
    }
  }

  // The draft config above was seeded from the SPORT default (NBA = 13 rounds) before the roster
  // template existed, and variant templates differ (NBA guillotine has 11 spots). Start the league
  // with rounds = draftable roster spots, unless the creator chose a round count themselves.
  if (settings.draft_rounds == null && settings.draftRounds == null) {
    try {
      const { applyRosterTemplateChange } = await import('@/lib/draft/syncDraftRoundsToRoster')
      await applyRosterTemplateChange(leagueId, { keepManualOverride: false, logTag: 'league bootstrap' })
    } catch {
      // non-fatal
    }
  }

  const waiverResult = await bootstrapLeagueWaiverSettings(leagueId).catch(() => ({
    leagueId,
    waiverSettingsApplied: false,
    sport: String(leagueSport),
    variant: null,
  }))

  if (isIdp) {
    try {
      const { upsertIdpLeagueConfig } = await import('@/lib/idp')
      await upsertIdpLeagueConfig(leagueId, {})
    } catch {
      // non-fatal; league still works with in-memory IDP defaults
    }
  }

  const isSurvivor =
    leagueType === 'survivor' ||
    scoringFormat === 'survivor' ||
    Boolean((settings as Record<string, unknown>).survivorMode)
  if (isSurvivor) {
    try {
      const [{ upsertSurvivorConfig }, { getOrCreateExileLeague }, { runSurvivorLeagueBootstrap }] = await Promise.all([
        import('@/lib/survivor/SurvivorLeagueConfig'),
        import('@/lib/survivor/SurvivorExileEngine'),
        import('@/lib/survivor/survivorLeagueBootstrap'),
      ])
      const teamCount =
        (await prisma.league.findUnique({ where: { id: leagueId }, select: { leagueSize: true } }))?.leagueSize ?? 20
      const sw = settings as Record<string, unknown>
      const suggested =
        typeof sw.survivor_suggested_tribe_count === 'number' && Number.isFinite(sw.survivor_suggested_tribe_count)
          ? Math.max(2, Math.min(4, Math.round(Number(sw.survivor_suggested_tribe_count))))
          : null
      const tribeCount =
        suggested ??
        (typeof sw.tribeCount === 'number' && Number.isFinite(sw.tribeCount)
          ? Math.max(2, Math.min(4, Math.round(Number(sw.tribeCount))))
          : 4)
      const tribeSize = Math.max(1, Math.ceil(teamCount / tribeCount))
      const mode = String(sw.mode ?? 'redraft').toLowerCase() === 'bestball' ? 'bestball' : 'redraft'
      const foundation = normalizeSurvivorFoundationSettings({ ...sw, defaultTeamCount: teamCount, tribeCount })
      await upsertSurvivorConfig(leagueId, {
        mode,
        tribeCount,
        tribeSize,
        tribeFormation: String(sw.tribeFormation ?? 'random'),
        mergeTrigger: foundation.mergeTriggerType === 'active_player_count' ? 'player_count' : 'week',
        mergeWeek: foundation.mergeWeek,
        mergePlayerCount: foundation.mergeActivePlayerCount,
        exileReturnEnabled: foundation.exileIslandEnabled,
        exileReturnTokens: foundation.exileReturnTokens,
        idolCount: foundation.idolCount,
        selfVoteDisallowed: !foundation.selfVotesAllowed,
        seasonThemeLabel:
          typeof sw.survivor_season_theme_label === 'string' && sw.survivor_season_theme_label.trim().length > 0
            ? String(sw.survivor_season_theme_label).trim()
            : null,
        challengesSystemRun: sw.survivor_challenges_system_run !== false,
        regularSeasonEndWeek: readSurvivorFullSeasonPlan(sw)?.endWeek ?? null,
      })
      if (foundation.exileIslandEnabled) {
        await getOrCreateExileLeague(leagueId).catch(async (error: unknown) => {
          // Exile is where voted-out managers go. A league without it looks fine until the first
          // Torch Ceremony, so the commissioner hears about it now, and the dashboard lists it.
          const message = error instanceof Error ? error.message : String(error)
          await notifySurvivorCommissionerOnce(leagueId, 'exile_setup_failed', {
            dedupeKey: 'creation',
            title: 'Exile Island could not be created',
            body: `Your Survivor league was created, but its Exile Island side league failed to set up (${message.slice(0, 160)}). Open Settings → Exile to retry before the first elimination.`,
            deepLinkPath: `/league/${leagueId}?guide=settings`, urgency: 'critical',
          }).catch(() => {})
        })
      }
      await runSurvivorLeagueBootstrap(leagueId).catch(() => {})
    } catch {
      // non-fatal; legacy wizard path will fill in if used
    }
  }

  /*
   * 🛑 ZOMBIE AND BIG BROTHER WERE THE ONLY TWO FORMATS THE LIVE WIZARD COULD
   * CREATE WITHOUT CONFIGURING.
   *
   * Their bootstrap lived exclusively in `legacyWizardSpecialtyBootstraps.ts` (deleted 2026-12-12),
   * whose only two callers were in `app/api/league/create/route.ts` (deleted 2026-12-12) — the route
   * that labels itself DEPRECATED and that the wizard does not use. The wizard
   * posts to `POST /api/leagues`, offers both formats (they have team-count
   * tiers in the rules engine), and validation blocks only devy/c2c. So a
   * zombie league came out with no `ZombieLeagueConfig` and no `ZombieLeague`
   * row, and a Big Brother league with no config and no week-1 cycle. Measured
   * 2026-09-07: both config tables hold zero rows in production.
   *
   * ⚠ THE FIX IS NOT TO CALL THE LEGACY BOOTSTRAP WHOLESALE. That function
   * covers nine concepts, and this path already handles seven of them — six in
   * the create transaction (guillotine, IDP, devy, C2C, dynasty, salary cap)
   * and survivor immediately above. Calling it here would re-run every one:
   * re-seeding survivor's exile league, FAQ and draft session, and overwriting
   * the transaction's computed configs with the legacy path's bare `{}`
   * defaults. Only the two genuinely missing concepts are added, beside
   * survivor, which is the precedent this mirrors.
   *
   * ⚠ THESE ARE DEFAULTS, AND DELIBERATELY SO. The V2 wizard collects no
   * zombie or Big Brother settings at all — no whisperer mode, no universe, no
   * house rules — so everything below falls back. A valid default config that
   * the concept's own engines and settings routes can then edit is the point;
   * the alternative on this path today is no row at all, which is what makes
   * the league structurally broken from birth. `settings.conceptSetup` is read
   * anyway so the values land the moment the wizard learns to collect them.
   */
  const conceptSetup = ((settings as Record<string, unknown>).conceptSetup ?? {}) as Record<string, unknown>

  if (leagueType === 'zombie') {
    try {
      const [{ upsertZombieLeagueConfig }, { createZombieLeague }] = await Promise.all([
        import('@/lib/zombie/ZombieLeagueConfig'),
        import('@/lib/zombie/setupEngine'),
      ])
      const league = await prisma.league.findUnique({
        where: { id: leagueId },
        select: { name: true, leagueSize: true },
      })
      const whispererSelection =
        conceptSetup.zombie_whisperer_selection === 'veteran_priority' ? 'veteran_priority' : 'random'
      const universeId =
        typeof conceptSetup.zombie_universe_id === 'string' && conceptSetup.zombie_universe_id.trim()
          ? String(conceptSetup.zombie_universe_id).trim()
          : null
      const levelId =
        typeof conceptSetup.zombie_level_id === 'string' && conceptSetup.zombie_level_id.trim()
          ? String(conceptSetup.zombie_level_id).trim()
          : null

      await upsertZombieLeagueConfig(leagueId, { whispererSelection, universeId })
      const attached = await prisma.zombieLeague.findUnique({ where: { leagueId }, select: { id: true } })
      if (!attached) await createZombieLeague(
        {
          leagueId,
          name: league?.name ?? null,
          sport: String(leagueSport),
          teamCount: typeof league?.leagueSize === 'number' ? league.leagueSize : 20,
          isPaid: false,
          buyInAmount: null,
          whispererSelectionMode: whispererSelection,
          namingMode: 'hybrid',
          isSingleLeague: !universeId,
        },
        universeId,
        levelId,
      )
    } catch (error) {
      // Non-fatal, matching survivor above: the league itself is already
      // committed, and a half-configured league is recoverable through the
      // concept's own settings route. Failing creation here is not.
      console.warn('[league-bootstrap] zombie bootstrap non-fatal:', error)
    }
  }

  if (leagueType === 'big_brother') {
    try {
      const { upsertBigBrotherConfig } = await import('@/lib/big-brother/BigBrotherLeagueConfig')
      await upsertBigBrotherConfig(leagueId, {})
      // The commissioner's setup choices (tie-break, finale, jury, HOH challenge) become the game's rules.
      const { applyBigBrotherSetupRules } = await import('@/lib/big-brother/bigBrotherSetupRulesApply')
      await applyBigBrotherSetupRules(leagueId)
      try {
        const { runBigBrotherLeagueBootstrap } = await import('@/lib/big-brother/bigBrotherLeagueBootstrap')
        const boot = await runBigBrotherLeagueBootstrap(leagueId)
        if (!boot.weekOneCycle.ok && boot.weekOneCycle.error) {
          console.warn('[league-bootstrap] big brother week-1 cycle:', boot.weekOneCycle.error)
        }
      } catch (bootError) {
        // The config is what makes the league usable; the week-1 cycle is
        // recoverable from the commissioner panel. Keep them separately
        // fallible so one cannot cost the other.
        console.warn('[league-bootstrap] big brother bootstrap non-fatal:', bootError)
      }
    } catch (error) {
      console.warn('[league-bootstrap] big brother config non-fatal:', error)
    }
  }

  void warmLeagueSportsDataAfterCreate(leagueSport).catch(() => {
    // non-fatal — chain warms on first read if this fails
  })

  try {
    const { ensureLeagueDraftSetupDefaults } = await import('@/lib/league/ensureLeagueDraftSetupDefaults')
    await ensureLeagueDraftSetupDefaults(leagueId, { scope: 'both' })
  } catch {
    /* non-fatal — pre-draft checklist columns may still be filled manually */
  }

  return {
    roster: rosterResult,
    settings: settingsResult,
    scoring: scoringResult,
    playerPool: poolResult,
    draft: { draftConfigApplied: draftResult.draftConfigApplied },
    waiver: { waiverSettingsApplied: waiverResult.waiverSettingsApplied },
    playoff: { playoffConfigApplied: playoffResult.playoffConfigApplied },
    schedule: { scheduleConfigApplied: scheduleResult.scheduleConfigApplied },
  }
}

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

/**
 * A format with no settings snapshot of its own (zombie is one) is created with
 * `scoringSettings: { rules: [], preset, ... }`: a label and no rulebook. Its real rules are seeded
 * into the scoring panel's store just above, so the league scored correctly while everything that
 * reads `scoringSettings` (projections first) saw nothing (production, 2026-11-22: five hosted NFL
 * leagues). Write the same rules there in the vocabulary those readers use. A league that already
 * has a rulebook is left alone, and a failure here never fails creation.
 */
async function fillEmptyScoringRulebook(leagueId: string, panelRules: Record<string, number>): Promise<void> {
  const { extractScoringSettings, hasScoringRules, projectionRulesFromNflPanelRules } = await import('@/lib/projections/leagueScoring')
  const rules = projectionRulesFromNflPanelRules(panelRules)
  if (!rules) return
  const row = await prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true } })
  const settings = asObject(row?.settings)
  const { nfl_scoring_config: _panel, ...withoutPanel } = settings
  // Judged without the panel store, which the reader would otherwise fall back to.
  if (hasScoringRules(extractScoringSettings(withoutPanel))) return
  await prisma.league.update({
    where: { id: leagueId },
    data: { settings: { ...settings, scoringSettings: { ...asObject(settings.scoringSettings), rules } } as never },
  })
}

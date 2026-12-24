'use client'

import { useEffect, useMemo, useState } from 'react'
import { HelpCircle } from 'lucide-react'
import { useLanguage } from '@/components/i18n/LanguageProviderClient'
import { AutosaveStatus } from '@/components/league-settings/AutosaveStatus'
import { useSettingsSaveScope } from '@/components/league-settings/home/SettingsSaveScope'
import { useLeagueSettingsSectionAutosave } from '@/hooks/useLeagueSettingsSectionAutosave'
import { RosterValidationBanner } from '@/components/league-settings/roster/RosterValidationBanner'
import { readSavedLeagueOverrides, savedOr } from '@/lib/league-settings/savedLeagueOverrides'
import { canChangeDynastyBestBall, DYNASTY_BEST_BALL_KEY, isProDynastyRow, readDynastyBestBall } from '@/lib/dynasty/dynastyBestBall'
import { readDynastyExpansion } from '@/lib/redraft/offseason/dynastyExpansionRecord'
import { isDynastyFamilyLeague } from '@/lib/redraft/offseason/dynastyFamily'
import { RemoveDynastyTeamsPanel } from '@/components/league-settings/RemoveDynastyTeamsPanel'
import { LeagueSkinCard } from '@/components/league-settings/LeagueSkinCard'
import { readLeagueCustomSkin } from '@/lib/league/leagueCustomSkin'
import type { LeagueSettingsTabProps } from '../league-settings-tabs-types'
import { SETTINGS_CARD_CLASS, SETTINGS_INPUT_CLASS, SETTINGS_LABEL_CLASS, WaiversSection } from './WaiversTab'

const TZ_PRESETS = [
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Phoenix',
  'America/Los_Angeles',
  'America/Anchorage',
  'Pacific/Honolulu',
  'Europe/London',
  'UTC',
]

const DEFAULT_TZ = 'America/New_York'

/**
 * General — league basics plus the Waivers & free agents section.
 *
 * 🛑 This hub only renders for NATIVE AllFantasy leagues (`LeagueSettingsModal` routes imported
 * leagues to its own read-only summary), so there is no host platform here: the old
 * "League rules — read-only snapshot · edit on your host platform" block was removed from this tab.
 */
export function GeneralTab({
  ctx,
  canEdit,
  hasAfCommissionerSub,
  showWaivers = true,
}: LeagueSettingsTabProps & {
  /** The League Settings list opens Waivers as its own row, so its General page omits it. */
  showWaivers?: boolean
}) {
  const { t } = useLanguage()
  const manual = useSettingsSaveScope() != null
  const leagueId = ctx.league.id
  // Teams added this offseason (lib/redraft/offseason/dynastyExpansion.ts): two or more build their rosters in an
  // expansion draft; a single new team signs free agents.
  const expansionTeams = ctx.league.season != null ? readDynastyExpansion(ctx.league.settings, ctx.league.season).length : 0
  // Best ball: a new team count that saved but leaves the sport's player pool tight
  // (lib/bestball/poolCapacity.ts) comes back as plain-English warnings, shown under the field.
  const [poolWarnings, setPoolWarnings] = useState<string[]>([])
  const { queuePatch, saving, lastError, savedAt } = useLeagueSettingsSectionAutosave(leagueId, 'general', {
    enabled: canEdit,
    onSuccess: (data) => {
      const saved = data as { updatedFields?: unknown; bestBallPoolWarnings?: unknown }
      if (!Array.isArray(saved.updatedFields) || !saved.updatedFields.includes('leagueSize')) return
      setPoolWarnings(Array.isArray(saved.bestBallPoolWarnings) ? saved.bestBallPoolWarnings.map(String) : [])
    },
  })

  const seedName = () => String(savedOr(leagueId, 'name', ctx.league.name ?? ''))
  const seedTz = () => String(savedOr(leagueId, 'timezone', ctx.league.timezone ?? DEFAULT_TZ) || DEFAULT_TZ)
  const seedLogo = () => String(savedOr<string | null>(leagueId, 'logoUrl', ctx.league.logoUrl ?? '') ?? '')

  const [capacityError, setCapacityError] = useState<string | null>(null)
  const [teamCount, setTeamCount] = useState(String(savedOr(leagueId, 'leagueSize', ctx.league.leagueSize ?? 12)))
  const [name, setName] = useState(seedName)
  const [timezone, setTimezone] = useState(seedTz)
  const [logoUrl, setLogoUrl] = useState(seedLogo)

  useEffect(() => {
    setTeamCount(String(savedOr(leagueId, 'leagueSize', ctx.league.leagueSize ?? 12)))
    setName(seedName())
    setTimezone(seedTz())
    setLogoUrl(seedLogo())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx.league.name, ctx.league.timezone, ctx.league.logoUrl, ctx.league.leagueSize])

  // Dynasty best ball (lib/dynasty/dynastyBestBall.ts): a pro dynasty league only, switched before the startup draft.
  const proDynasty = isProDynastyRow(ctx.league)
  const bestBallChangeable = canEdit && canChangeDynastyBestBall(ctx.league)
  const [bestBallOn, setBestBallOn] = useState(() => {
    const saved = readSavedLeagueOverrides(leagueId).settingsMerge as Record<string, unknown> | undefined
    return typeof saved?.[DYNASTY_BEST_BALL_KEY] === 'boolean' ? saved[DYNASTY_BEST_BALL_KEY] === true : readDynastyBestBall(ctx.league.settings)
  })

  // A league saved with a zone outside the presets must still show (and keep) that zone.
  const tzOptions = useMemo(
    () => (TZ_PRESETS.includes(timezone) ? TZ_PRESETS : [timezone, ...TZ_PRESETS]),
    [timezone],
  )

  return (
    <div className="min-w-0 space-y-4 overflow-x-hidden">
      <section className={SETTINGS_CARD_CLASS}>
        <div className="mb-4 flex items-center gap-2">
          <h3 className="text-[13px] font-bold uppercase tracking-wide text-cyan-200/90">{t('lsHub.gen.basics')}</h3>
          {!manual ? <span
            className="inline-flex items-center gap-1 text-[11px] text-white/40"
            title={t('lsHub.gen.autosaveHint')}
          >
            <HelpCircle className="h-3 w-3" aria-hidden />
            {t('lsHub.gen.autosave')}
          </span> : null}
          {saving || savedAt != null ? <AutosaveStatus className="ml-auto" saving={saving} savedAt={savedAt} /> : null}
        </div>

        {capacityError ? <p role="alert" className="mb-3 text-sm text-red-300">{capacityError}</p> : null}
        {lastError ? <p role="alert" className="mb-3 text-sm text-red-300">{lastError}</p> : null}
        <div className="space-y-4">
          <label className="block">
            <span className={SETTINGS_LABEL_CLASS}>{t('lsHub.gen.teamCount')}</span>
            <input type="number" inputMode="numeric" min={2} max={32} value={teamCount} disabled={!canEdit}
              onChange={event => setTeamCount(event.target.value)}
              onBlur={() => {
                const size = Number(teamCount)
                if (!Number.isInteger(size) || size < 2 || size > 32) { setCapacityError(t('lsHub.gen.teamCountRange')); return }
                setCapacityError(null)
                if (size !== ctx.league.leagueSize) queuePatch({ leagueSize: size })
              }}
              className={SETTINGS_INPUT_CLASS} data-testid="league-settings-general-team-count" />
            <span className="mt-1 block text-xs text-white/60">{t('lsHub.gen.teamCountHint')}</span>
            {expansionTeams >= 2 && canEdit ? (
              <a href={`/league/${encodeURIComponent(leagueId)}/supplemental-draft/setup?kind=expansion`} className="mt-2 inline-block text-xs font-semibold text-cyan-300 hover:text-cyan-200" data-testid="league-settings-general-expansion-draft">
                {t('lsHub.gen.expansionDraftLink')}
              </a>
            ) : expansionTeams === 1 ? (
              <span className="mt-2 block text-xs text-white/60">{t('lsHub.gen.expansionOneTeam')}</span>
            ) : null}
            {canEdit && isDynastyFamilyLeague(ctx.league) ? <RemoveDynastyTeamsPanel leagueId={leagueId} /> : null}
            {poolWarnings.length > 0 ? (
              <div className="mt-2" data-testid="league-settings-general-best-ball-pool-warning">
                <RosterValidationBanner warnings={poolWarnings} />
              </div>
            ) : null}
          </label>
          <label className="block">
            <span className={SETTINGS_LABEL_CLASS}>{t('lsHub.gen.leagueName')}</span>
            <input
              type="text"
              value={name}
              disabled={!canEdit}
              onChange={(e) => {
                const v = e.target.value
                setName(v)
                // A blank name is refused server-side; do not send one while the field is cleared.
                if (v.trim()) queuePatch({ name: v.trim() })
              }}
              className={SETTINGS_INPUT_CLASS}
              maxLength={120}
              autoComplete="off"
              data-testid="league-settings-general-name"
            />
          </label>

          <label className="block">
            <span className={SETTINGS_LABEL_CLASS}>{t('lsHub.gen.timezone')}</span>
            <select
              value={timezone}
              disabled={!canEdit}
              onChange={(e) => {
                const v = e.target.value
                setTimezone(v)
                queuePatch({ timezone: v })
              }}
              className={SETTINGS_INPUT_CLASS}
              data-testid="league-settings-general-timezone"
            >
              {tzOptions.map((tz) => (
                <option key={tz} value={tz} className="bg-[#0d1117]">
                  {tz.replace(/_/g, ' ')}
                </option>
              ))}
            </select>
          </label>

          <label className="block">
            <span className={SETTINGS_LABEL_CLASS}>{t('lsHub.gen.logoUrl')}</span>
            <input
              type="url"
              inputMode="url"
              value={logoUrl}
              disabled={!canEdit}
              onChange={(e) => {
                const v = e.target.value
                setLogoUrl(v)
                queuePatch({ logoUrl: v.trim() || null })
              }}
              placeholder="https://…"
              className={SETTINGS_INPUT_CLASS}
              autoComplete="off"
              data-testid="league-settings-general-logo"
            />
          </label>
        </div>

        {!canEdit ? (
          <p className="mt-3 text-[11px] text-amber-200/70">{t('lsHub.gen.commishOnly')}</p>
        ) : null}
      </section>

      {proDynasty ? (
        <section className={SETTINGS_CARD_CLASS} data-testid="league-settings-general-lineups">
          <h3 className="mb-3 text-[13px] font-bold uppercase tracking-wide text-cyan-200/90">{t('lsHub.gen.lineups')}</h3>
          <label className="flex min-h-11 cursor-pointer items-start gap-3">
            <input
              type="checkbox"
              className="mt-1 h-5 w-5 shrink-0 accent-violet-500"
              checked={bestBallOn}
              disabled={!bestBallChangeable}
              onChange={(e) => {
                const on = e.target.checked
                setBestBallOn(on)
                queuePatch({ settingsMerge: { [DYNASTY_BEST_BALL_KEY]: on } })
              }}
              data-testid="league-settings-general-dynasty-best-ball"
            />
            <span>
              <span className="block text-sm font-semibold text-white">{t('lsHub.gen.dynastyBestBall')}</span>
              <span className="mt-1 block text-xs text-white/60">{t('lsHub.gen.dynastyBestBallHint')}</span>
              {canEdit && !bestBallChangeable ? (
                <span className="mt-1 block text-xs text-white/60">{t('lsHub.gen.dynastyBestBallLocked')}</span>
              ) : null}
            </span>
          </label>
        </section>
      ) : null}

      <LeagueSkinCard
        league={ctx.league}
        initial={readLeagueCustomSkin(ctx.league.settings)}
        canEdit={canEdit}
        hasAfCommissionerSub={hasAfCommissionerSub}
        cardClassName={SETTINGS_CARD_CLASS}
        onSave={(skin) => queuePatch({ leagueSkin: skin ?? 'standard' })}
      />

      {showWaivers ? <WaiversSection ctx={ctx} canEdit={canEdit} timezone={timezone} hasAfCommissionerSub={hasAfCommissionerSub} /> : null}
    </div>
  )
}

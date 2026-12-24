'use client'

/**
 * League skin picker (lib/league/leagueCustomSkin.ts): League settings → League Setup → League skin (tabs/SkinTab),
 * and the tournament settings window.
 *
 * Picking a skin is AF Commissioner; going back to Standard is always free, so a league whose plan
 * lapsed can still turn its skin off. Without the plan the skins stay visible, locked, with one
 * link to the plans page. The league type's own look (Pirate, Zombie…) is never replaced: the hint
 * under the tiles says so, because that is the first thing a commissioner of those leagues asks.
 */
import { useState } from 'react'
import { Check, Lock } from 'lucide-react'
import {
  LEAGUE_CUSTOM_SKIN_COPY,
  LEAGUE_CUSTOM_SKINS,
  leagueConceptArtUrl,
  leagueSkinSwatchStyle,
  type LeagueCustomSkin,
} from '@/lib/league/leagueCustomSkin'
import { upgradePathForPlan } from '@/lib/monetization/upgradeDestination'
import { SettingsSwitch } from '@/components/league-settings/SettingsSwitch'
import { useLeagueSkinsHidden } from '@/hooks/useLeagueSkinsHidden'
import { useLanguage } from '@/components/i18n/LanguageProviderClient'

type Choice = LeagueCustomSkin | null


export function LeagueSkinCard({
  league,
  initial,
  canEdit,
  hasAfCommissionerSub,
  cardClassName,
  headingHidden = false,
  onSave,
}: {
  league: Parameters<typeof leagueConceptArtUrl>[0]
  initial: Choice
  canEdit: boolean
  hasAfCommissionerSub: boolean
  cardClassName: string
  /** The card it sits in already shows the title; the heading then only names the picker for screen readers. */
  headingHidden?: boolean
  onSave: (skin: Choice) => void
}) {
  const { t } = useLanguage()
  const [picked, setPicked] = useState<Choice>(initial)
  const locked = !hasAfCommissionerSub
  const [skinsHidden, setSkinsHidden] = useLeagueSkinsHidden()
  const art = leagueConceptArtUrl(league)

  const tile = (value: Choice, label: string, hint: string) => {
    const on = picked === value
    // Standard is always pickable; a skin needs the plan unless it is the one already on.
    const blocked = !canEdit || (value !== null && locked && !on)
    return (
      <button
        key={value ?? 'standard'}
        type="button"
        role="radio"
        aria-checked={on}
        disabled={blocked}
        onClick={() => {
          if (on) return
          setPicked(value)
          onSave(value)
        }}
        className={`flex min-h-11 w-full items-center gap-3 rounded-xl border p-2 text-left transition-colors ${
          on ? 'border-cyan-300 bg-cyan-300/10' : 'border-white/15 bg-white/[0.03] hover:border-white/30'
        } ${blocked ? 'cursor-not-allowed' : ''}`}
        data-testid={`league-skin-option-${value ?? 'standard'}`}
      >
        <span
          aria-hidden
          // Only the picture fades when a skin is locked: its name and description are what sells the plan.
          className={`h-12 w-16 shrink-0 rounded-lg border border-white/15 bg-cover bg-center${blocked ? ' opacity-60' : ''}`}
          style={leagueSkinSwatchStyle(value, art)}
        />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-white">{label}</span>
          <span className="mt-0.5 block text-xs text-white/60">{hint}</span>
        </span>
        {on ? (
          <Check aria-hidden className="h-5 w-5 shrink-0 text-cyan-300" strokeWidth={3} data-testid="league-skin-picked" />
        ) : value !== null && locked ? (
          <Lock aria-hidden className="h-4 w-4 shrink-0 text-amber-200" />
        ) : null}
      </button>
    )
  }

  return (
    <section className={cardClassName} data-testid="league-settings-skin">
      <div className="mb-1 flex items-center justify-between gap-3">
        <h3 id="league-skin-heading" className={headingHidden ? 'sr-only' : 'text-[13px] font-bold uppercase tracking-wide text-cyan-200/90'}>{t('lsHub.skin.title')}</h3>
        {locked ? (
          <a
            href={upgradePathForPlan('af_commissioner', { feature: 'league_skins' })}
            className="inline-flex min-h-11 items-center text-[12px] font-bold text-amber-200 underline"
            data-testid="league-skin-upgrade"
          >
            {t('lsHub.skin.unlock')}
          </a>
        ) : null}
      </div>
      <p className="mb-3 text-xs text-white/60">
        {t('lsHub.skin.body')}
      </p>
      <div role="radiogroup" aria-labelledby="league-skin-heading" className="grid gap-2 sm:grid-cols-2">
        {tile(null, t('lsHub.skin.standard'), t('lsHub.skin.standardHint'))}
        {LEAGUE_CUSTOM_SKINS.map((skin) => tile(skin, LEAGUE_CUSTOM_SKIN_COPY[skin].label, t(`lsHub.skin.tagline.${skin}`)))}
      </div>
      {/* Every manager's own switch, free on every plan, and not a league setting: it is never disabled by canEdit. */}
      <div className="mt-3 flex min-h-11 items-center gap-3 border-t border-white/10 pt-3" data-testid="league-skin-show-row">
        <div className="min-w-0 flex-1">
          <p id="league-skin-show-label" className="text-[13px] font-semibold text-white/90">{t('lsHub.skin.show')}</p>
          <p className="mt-0.5 text-xs text-white/60">{t('lsHub.skin.showHint')}</p>
        </div>
        <SettingsSwitch checked={!skinsHidden} onChange={(on) => setSkinsHidden(!on)} labelledBy="league-skin-show-label" />
      </div>
    </section>
  )
}

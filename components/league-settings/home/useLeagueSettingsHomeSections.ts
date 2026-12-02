'use client'

import { useEffect, useMemo, useState } from 'react'
import type { SubPanelContext } from '@/app/league/[leagueId]/components/LeagueSettingsSubPanels'
import {
  buildLeagueSettingsHome,
  isGuillotineSettingsLeague,
  type SettingsHomeDraft,
  type SettingsHomeGuillotine,
} from '@/lib/league-settings-home/buildLeagueSettingsHome'
import { readSavedLeagueOverrides } from '@/lib/league-settings/savedLeagueOverrides'
import { getLeagueTypeMedia, resolveLeagueConceptIntroKey } from '@/lib/league-media/leagueTypeMedia'
import { findScoringPresetRule } from '@/lib/league-creation-preset/scoring-presets'
import { leagueJoinUrl, nativeLeagueInviteCode } from '@/lib/league/league-invite-link'
import type { PirateRules } from '@/lib/pirate/rules'
import type { GuillotineAdvanced } from '@/lib/guillotine/chopSchedule'

type Json = Record<string, unknown>

async function getJson(url: string, signal: AbortSignal): Promise<Json | null> {
  try {
    const res = await fetch(url, { credentials: 'include', signal, cache: 'no-store' })
    if (!res.ok) return null
    return (await res.json()) as Json
  } catch {
    return null
  }
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/**
 * The League Settings rows for a real league: reads the current values from the existing GET endpoints and
 * builds them (lib/league-settings-home). Shared by the settings container and the hub's pre-draft
 * "5 decisions" card (2026-12-01), so both read the same answers from one place.
 */
export function useLeagueSettingsHomeSections(ctx: SubPanelContext) {
  const league = ctx.league
  const leagueId = league.id
  const guillotine = isGuillotineSettingsLeague(league)
  const [reloadKey, setReloadKey] = useState(0)
  const [rosterSlots, setRosterSlots] = useState<Record<string, number> | null>(null)
  const [savedScoringLabel, setSavedScoringLabel] = useState<string | null>(null)
  const [draft, setDraft] = useState<SettingsHomeDraft | null>(null)
  const [hasAfCommissionerSub, setHasAfCommissionerSub] = useState(Boolean(ctx.hasAfCommissionerSub))
  const [guillotineState, setGuillotineState] = useState<SettingsHomeGuillotine | null>(null)
  const [pirateRules, setPirateRules] = useState<PirateRules | null>(null)

  useEffect(() => {
    const ac = new AbortController()
    const id = encodeURIComponent(leagueId)
    void getJson(`/api/commissioner/leagues/${id}/roster-settings`, ac.signal).then((d) => {
      if (ac.signal.aborted) return
      const slots = (d?.config as Json | undefined)?.slots
      setRosterSlots(slots && typeof slots === 'object' ? (slots as Record<string, number>) : {})
    })
    if (String(league.sport).toUpperCase() === 'NFL') {
      void getJson(`/api/commissioner/leagues/${id}/nfl-scoring`, ac.signal).then(d => {
        if (!ac.signal.aborted && typeof (d?.config as Json | undefined)?.presetLabel === 'string') {
          setSavedScoringLabel((d!.config as Json).presetLabel as string)
        }
      })
    }
    void getJson(`/api/leagues/${id}/draft/settings`, ac.signal).then((d) => {
      if (ac.signal.aborted) return
      const cfg = (d?.config as Json | undefined) ?? {}
      setDraft({
        dateIso: typeof d?.draftDate === 'string' ? d.draftDate : null,
        type: typeof cfg.draft_type === 'string' ? cfg.draft_type : null,
        rounds: num(cfg.rounds) ?? num(d?.computedRounds),
        timerSeconds: num(cfg.timer_seconds),
        autostart: typeof d?.autostartEnabled === 'boolean' ? d.autostartEnabled : null,
      })
      if (typeof d?.hasAfCommissionerSub === 'boolean') setHasAfCommissionerSub(d.hasAfCommissionerSub)
    })
    if (guillotine) {
      void getJson(`/api/leagues/${id}/guillotine/summary`, ac.signal).then((d) => {
        if (ac.signal.aborted) return
        const cfg = (d?.config as Json | undefined) ?? {}
        const events = Array.isArray(d?.recentChopEvents) ? (d?.recentChopEvents as unknown[]) : []
        setGuillotineState({
          firstChopWeek: num(cfg.eliminationStartWeek) ?? 1,
          endWeek: num(cfg.eliminationEndWeek),
          locked: events.length > 0,
          scheduleLines: Array.isArray(cfg.scheduleLines) ? (cfg.scheduleLines as unknown[]).filter((l): l is string => typeof l === 'string') : [],
          advanced: cfg.advanced && typeof cfg.advanced === 'object' ? (cfg.advanced as GuillotineAdvanced) : null,
          teamsPerChop: num(cfg.teamsPerChop) ?? 1,
          canEditPaidRules: typeof cfg.canEditPaidRules === 'boolean' ? cfg.canEditPaidRules : null,
        })
      })
    }
    return () => ac.abort()
  }, [leagueId, guillotine, reloadKey, league.sport])

  useEffect(() => {
    const onSaved = (event: Event) => {
      const detail = (event as CustomEvent<{ leagueId?: string; scoringLabel?: string }>).detail
      if (detail?.leagueId !== leagueId) return
      if (detail.scoringLabel) setSavedScoringLabel(detail.scoringLabel)
      setReloadKey(k => k + 1)
    }
    window.addEventListener('af:league-settings-saved', onSaved)
    return () => window.removeEventListener('af:league-settings-saved', onSaved)
  }, [leagueId])

  // Values saved this page-session (autosaving tabs record them) win over the stale page props.
  const effectiveLeague = useMemo(
    () => ({ ...league, ...readSavedLeagueOverrides(leagueId) }) as typeof league,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [league, leagueId, reloadKey],
  )

  const sections = useMemo(() => {
    const conceptKey = resolveLeagueConceptIntroKey({
      leagueType: effectiveLeague.leagueType,
      leagueVariant: effectiveLeague.leagueVariant,
      settings: effectiveLeague.settings,
      isDynasty: effectiveLeague.isDynasty,
      guillotineMode: effectiveLeague.guillotineMode,
      bestBallMode: effectiveLeague.bestBallMode,
    })
    return buildLeagueSettingsHome({
      league: effectiveLeague,
      teams: effectiveLeague.teams ?? [],
      canEdit: ctx.isCommissioner,
      canDelete: Boolean(ctx.isHeadCommissioner),
      formatLabel: getLeagueTypeMedia(conceptKey).label,
      scoringLabel:
        savedScoringLabel ?? (effectiveLeague.scoringPresetId ? findScoringPresetRule(effectiveLeague.scoringPresetId)?.label : null) ?? null,
      rosterSlots,
      draft,
      guillotine: guillotineState,
      pirateRules,
      inviteUrl: leagueJoinUrl(nativeLeagueInviteCode(effectiveLeague.settings, effectiveLeague.invites)),
    })
  }, [effectiveLeague, ctx.isCommissioner, ctx.isHeadCommissioner, rosterSlots, draft, guillotineState, savedScoringLabel, pirateRules])

  return { sections, effectiveLeague, hasAfCommissionerSub, setGuillotineState, setPirateRules, reload: () => setReloadKey((k) => k + 1) }
}

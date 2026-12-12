/**
 * Dynasty creation: "How much should AllFantasy run?" (phase 10, 2026-10-29).
 *
 * The screen that offered this choice (AiAutomationSettingsPanel, in the unused LeagueCreationWizard)
 * was deleted 2026-12-12 with that wizard. The rule and its defaults stay, pinned here.
 */
import { describe, expect, it } from 'vitest'

import { DEFAULT_AUTOMATION_SETTINGS } from '@/lib/league-creation-wizard/types'
import { DEFAULT_SELF_RUNNING_PRESET, offersSelfRunningPreset } from '@/lib/league-creation-wizard/selfRunningPreset'
import { isAutomationPreset } from '@/lib/commissioner-hub/automationPreset'

describe('the choice', () => {
  it('is offered for dynasty, devy and C2C leagues only', () => {
    expect(['dynasty', 'devy', 'c2c'].every((t) => offersSelfRunningPreset(t as never))).toBe(true)
    expect(['redraft', 'keeper', 'best_ball', 'survivor'].some((t) => offersSelfRunningPreset(t as never))).toBe(false)
  })

  it('defaults to Recommended, and every option is a preset the hub knows', () => {
    expect(DEFAULT_AUTOMATION_SETTINGS.selfRunningPreset).toBe('recommended')
    expect(DEFAULT_SELF_RUNNING_PRESET).toBe('recommended')
    for (const id of ['hands_on', 'recommended', 'run_it']) expect(isAutomationPreset(id)).toBe(true)
  })
})

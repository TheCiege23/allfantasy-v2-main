/**
 * The autopilot card says how long THIS league's chop waits for stat corrections (2026-12-16, audit finding 2.8).
 * It said the sport's default, so a league whose commissioner had set 12 hours read "48".
 */
import React from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { GuillotineAutopilotCard } from '@/components/guillotine/GuillotineAutopilotCard'
import { getGuillotineSportConfig } from '@/lib/guillotine/sportConfig'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
const show = (config: Record<string, unknown>) => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ config }) })))
  render(<GuillotineAutopilotCard leagueId="L" sport="NBA" isCommissioner={false} onOpenSettings={() => {}} onSelectTab={() => {}} />)
}

it('🛑 the saved wait, not the sport default', async () => {
  const standard = getGuillotineSportConfig('NBA').correctionWindowHours
  expect(standard).not.toBe(6)
  show({ statCorrectionHours: 6 })
  await waitFor(() => expect(document.body.textContent).toContain('the 6-hour stat-correction window has passed'))
  expect(document.body.textContent).not.toContain(`the ${standard}-hour`)
})

it('[control] a server that does not send it still shows the sport default', async () => {
  show({})
  await waitFor(() => expect(document.body.textContent).toContain(`the ${getGuillotineSportConfig('NBA').correctionWindowHours}-hour stat-correction window`))
})

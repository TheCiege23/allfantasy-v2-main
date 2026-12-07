import { resolveWriteAuthority } from '@/lib/league/write-authority'

export type IntegrityScanStatus = 'unsupported' | 'disabled' | 'never_scanned' | 'scanned'

export type IntegrityCoverage = {
  collusion: { status: IntegrityScanStatus; lastScannedAt: string | null }
  tanking: { status: IntegrityScanStatus; lastScannedAt: string | null }
}

/** A scan timestamp proves that a scan ran, not that every event was covered. */
export function buildIntegrityCoverage(input: {
  platform: string | null
  /** `League.settings`: an imported league made official on AllFantasy is scanned like a native one. */
  settings: unknown
  hasNativeRedraftSeason: boolean
  sport?: string | null
  yahooValuationEnabled?: boolean
  tankingEnabled: boolean
  lastCollusionScanAt: Date | null
  lastTankingScanAt: Date | null
}): IntegrityCoverage {
  const native = resolveWriteAuthority(input) === 'NATIVE' && input.hasNativeRedraftSeason
  // Completed trades in an imported Sleeper league are scanned from the trade ledger
  // (lib/integrity/scanImportedTrades.ts), and its finished weeks' lineups from the lineup audit
  // (lib/integrity/scanImportedTanking.ts).
  const platform = (input.platform ?? '').trim().toLowerCase()
  const importedSleeper = platform === 'sleeper'
  const espnLineup = platform === 'espn' && input.sport?.toUpperCase() === 'NFL'
  const yahoo = platform === 'yahoo'
  const one = (supported: boolean, enabled: boolean, at: Date | null): IntegrityCoverage['collusion'] => ({
    status: !supported ? 'unsupported' : !enabled ? 'disabled' : !at ? 'never_scanned' : 'scanned',
    lastScannedAt: at?.toISOString() ?? null,
  })
  return {
    // Collusion scanning is triggered by trade acceptance; the legacy setting
    // column does not gate the engine and must not be presented as an off switch.
    collusion: one(native || importedSleeper || yahoo, !yahoo || input.yahooValuationEnabled === true, input.lastCollusionScanAt),
    tanking: one(native || importedSleeper || espnLineup, input.tankingEnabled, input.lastTankingScanAt),
  }
}

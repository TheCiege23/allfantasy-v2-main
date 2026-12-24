import { importedPlatformLabel } from '@/lib/dashboard/platform-label'

/**
 * Platforms whose leagues AllFantasy may read but may not move here.
 *
 * Fantrax (owner decision, 2026-12-24): its terms of service (updated 2026-12-15) do not allow its data to be used to
 * "copy, move, import or recreate a league" on another service that hosts leagues without written permission. A Fantrax
 * league can still be followed on AllFantasy. Only remove it from this list with that permission in hand.
 *
 * Every path that would run an imported league on AllFantasy asks this one file: the in-place switch and the imported
 * Zombie takeover (through nativeReadiness.ts), "Make it official" and a manager's own team switch (lib/league/switching),
 * the Campus to Canton import that builds a new league (lib/league-import/c2cMultiSourceCommit.ts), and saving a league's
 * rules as a template for a new one (lib/rule-templates/templateService.ts). The screens that offer those read it too.
 * Undoing a switch does not ask it.
 *
 * Client-safe: no server imports.
 */
const CANNOT_MOVE: ReadonlySet<string> = new Set(['fantrax'])

export function canMoveToAllFantasy(platform: string | null | undefined): boolean {
  return !CANNOT_MOVE.has(String(platform ?? '').trim().toLowerCase())
}

/** Why a league from this platform cannot move, for a commissioner. */
export function cannotMoveCopy(platform: string | null | undefined): { title: string; action: string } {
  const label = importedPlatformLabel(platform) ?? 'These'
  return {
    title: `${label} leagues can't switch to AllFantasy`,
    action: `Keep running this league on ${label}. You can still follow it here.`,
  }
}

/** The same, as one sentence for an error message. */
export function cannotMoveMessage(platform: string | null | undefined): string {
  const { title, action } = cannotMoveCopy(platform)
  return `${title}. ${action}`
}

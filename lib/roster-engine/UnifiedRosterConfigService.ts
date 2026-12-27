import { prisma } from '../prisma'
import { toPrismaJsonInput } from '@/lib/prisma-json'
import {
  getRosterEngineRegistry,
} from './RosterEngineRegistry'
import {
  checkCommissionerPermission,
  detectReadOnlyRosterView,
} from './RosterPermissionsService'
import { mapImportedRosterToAF } from './RosterImportMapper'
import { rosterTemplateTypeOf } from '@/lib/idp/idpLineup'
import { stripProspectStashSlots } from '@/lib/league-creation/prospectStashPolicy'
import { applyDynastyCreationChoices } from '@/lib/league-creation/canonical/dynastyCreationRoster'
import { TAXI_DEFAULT_CORE_DYNASTY } from '@/lib/taxi/constants'
import { syncTaxiSize, taxiSeatCount } from '@/lib/taxi/taxiSlotsSync'
import { validateRosterConfig } from './RosterValidationEngine'
import { syncSavedLayoutCopies } from './syncSavedLayoutCopies'
import type {
  RosterAuditEntry,
  RosterDiffResult,
  RosterSlotDefinition,
  RosterTemplateDefinition,
  SupportedRosterSport,
  UnifiedRosterConfig,
} from './RosterEngineTypes'

function buildSectionsFromSlots(slots: Record<string, number>) {
  const hasC2C = Object.keys(slots).some((k) => k.startsWith('C2C_'))
  if (!hasC2C) {
    return [{ key: 'primary', label: 'Primary', slots }]
  }

  const primary: Record<string, number> = {}
  const c2c: Record<string, number> = {}

  for (const [key, value] of Object.entries(slots)) {
    if (key.startsWith('C2C_')) c2c[key] = value
    else primary[key] = value
  }

  return [
    { key: 'primary', label: 'Primary', slots: primary },
    { key: 'c2c', label: 'C2C / Dual Track', slots: c2c },
  ]
}

function compareRosterToTemplate(
  slots: Record<string, number>,
  template: RosterTemplateDefinition,
): { matchesTemplate: boolean; diff: RosterDiffResult } {
  const keys = new Set([...Object.keys(slots), ...Object.keys(template.slots)])
  const changedKeys: string[] = []

  for (const key of keys) {
    const a = Number(slots[key] ?? 0)
    const b = Number(template.slots[key] ?? 0)
    if (a !== b) changedKeys.push(key)
  }

  return {
    matchesTemplate: changedKeys.length === 0,
    diff: {
      changedKeys,
      changedCount: changedKeys.length,
    },
  }
}

export async function resolveDefaultRosterTemplate(
  sport: SupportedRosterSport,
  leagueType: string,
): Promise<RosterTemplateDefinition> {
  return getRosterEngineRegistry().getService(sport).resolveDefaultTemplate(leagueType)
}

export async function getLeagueRosterConfig(
  leagueId: string,
): Promise<UnifiedRosterConfig> {
  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    select: { sport: true, leagueType: true, leagueVariant: true, settings: true },
  })
  if (!league) throw new Error('League not found')

  const sport = league.sport as SupportedRosterSport
  const leagueType = league.leagueType ?? 'redraft'
  const service = getRosterEngineRegistry().getService(sport)
  const config = await service.getConfig(leagueId)
  const template = service.resolveDefaultTemplate(rosterTemplateTypeOf(league))
  const validation = validateRosterConfig(sport, leagueType, config.slots, service.getSlots())
  const compare = compareRosterToTemplate(config.slots, template)

  const settings = (league.settings as Record<string, unknown>) ?? {}
  const meta = (settings.roster as Record<string, unknown>) ?? {}

  return {
    sport,
    leagueType,
    rosterTemplateKey: config.templateKey,
    rosterSource: (meta.source as UnifiedRosterConfig['rosterSource']) ?? (config.isCustom ? 'CUSTOM' : 'AF_DEFAULT'),
    rosterConfigVersion: Number(meta.version ?? 1),
    rosterLastUpdatedAt: config.lastUpdatedAt,
    rosterLastUpdatedBy: config.lastUpdatedBy,
    rosterIsCustom: config.isCustom,
    rosterMatchesTemplate: compare.matchesTemplate,
    rosterWarnings: validation.warnings,
    rosterAuditLog: Array.isArray(meta.auditLog) ? (meta.auditLog as RosterAuditEntry[]) : [],
    rosterConfig: {
      sections: buildSectionsFromSlots(config.slots),
    },
  }
}

export async function updateLeagueRosterConfig(
  leagueId: string,
  config: { templateKey: string; slots: Record<string, number> },
  userId: string,
  options?: { auditAction?: 'updated' | 'reset' | 'import' },
): Promise<UnifiedRosterConfig> {
  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    select: { sport: true, leagueType: true, leagueVariant: true, settings: true },
  })
  if (!league) throw new Error('League not found')

  const permission = await checkCommissionerPermission(userId, leagueId)
  if (!permission.isCommissioner) throw new Error(permission.reason ?? 'Commissioner only')

  return writeRosterConfig(leagueId, league, config, { userId, auditAction: options?.auditAction ?? 'updated' })
}

/**
 * The same write with no permission check: for AllFantasy acting on a rule the commissioner already saved
 * (a scheduled roster change, lib/guillotine/rosterScheduleApply.ts). A request from a person goes through
 * {@link updateLeagueRosterConfig}. Both end in one function, so there is one writer.
 */
export async function writeLeagueRosterConfig(
  leagueId: string,
  config: { templateKey: string; slots: Record<string, number> },
  actor: { userId: string | null; auditAction: RosterAuditEntry['action'] },
): Promise<UnifiedRosterConfig> {
  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    select: { sport: true, leagueType: true, leagueVariant: true, settings: true },
  })
  if (!league) throw new Error('League not found')
  return writeRosterConfig(leagueId, league, config, actor)
}

async function writeRosterConfig(
  leagueId: string,
  league: { sport: string; leagueType: string | null; leagueVariant: string | null; settings: unknown },
  config: { templateKey: string; slots: Record<string, number> },
  actor: { userId: string | null; auditAction: RosterAuditEntry['action'] },
): Promise<UnifiedRosterConfig> {
  const userId = actor.userId

  const sport = league.sport as SupportedRosterSport
  const leagueType = league.leagueType ?? 'redraft'
  const service = getRosterEngineRegistry().getService(sport)
  const validation = validateRosterConfig(sport, leagueType, config.slots, service.getSlots())
  if (!validation.valid) {
    throw new Error(validation.errors.join('; '))
  }

  await service.saveConfig(leagueId, {
    templateKey: config.templateKey,
    slots: config.slots,
    isCustom: config.templateKey === 'custom',
    userId: userId ?? undefined,
  })

  const latest = await service.getConfig(leagueId)
  const template = service.resolveDefaultTemplate(rosterTemplateTypeOf(league))
  const compare = compareRosterToTemplate(latest.slots, template)

  /*
   * Re-read AFTER saveConfig. `league.settings` was read before it, and saveConfig writes the
   * sport's `<sport>_roster_config` into these same settings, so spreading the earlier copy below
   * put the OLD slots back while LeagueRosterConfig kept the new ones.
   */
  const fresh = await prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true } })
  const currentSettings = ((fresh?.settings ?? league.settings) as Record<string, unknown>) ?? {}
  const previousMeta = (currentSettings.roster as Record<string, unknown>) ?? {}
  const nextVersion = Number(previousMeta.version ?? 0) + 1
  const previousAudit = Array.isArray(previousMeta.auditLog) ? (previousMeta.auditLog as RosterAuditEntry[]) : []
  const auditEntry: RosterAuditEntry = {
    timestamp: new Date().toISOString(),
    userId,
    action: actor.auditAction,
    templateKey: latest.templateKey,
    changedKeys: compare.diff.changedKeys,
  }
  const nextAudit = [...previousAudit, auditEntry].slice(-50)

  await prisma.league.update({
    where: { id: leagueId },
    data: {
      settings: toPrismaJsonInput({
        // Every older copy of the layout the league carries is rewritten to this save, so no reader can
        // prefer a stale one over the commissioner's edit (syncSavedLayoutCopies.ts).
        // 🛑 EXCEPT AN IMPORT, whose slots were READ FROM those copies: rewriting them changes nothing a
        // reader needs and replaces the provider's own spelling. The in-place switch saves its layout this
        // way before its undo snapshot, and its undo leaves the layout on the promise that only `roster` and
        // the sport's config were written — so a rewrite here outlived the undo (2026-12-02,
        // __tests__/league/convert-in-place-db.test.ts).
        ...(actor.auditAction === 'import' ? currentSettings : syncSavedLayoutCopies(sport, currentSettings, latest.slots)),
        roster: {
          sport,
          leagueType,
          templateKey: latest.templateKey,
          source: config.templateKey === 'custom' ? 'CUSTOM' : 'AF_DEFAULT',
          version: nextVersion,
          updatedAt: new Date().toISOString(),
          updatedBy: userId,
          isCustom: config.templateKey === 'custom',
          matchesTemplate: compare.matchesTemplate,
          warnings: validation.warnings,
          auditLog: nextAudit,
          config: {
            sections: buildSectionsFromSlots(latest.slots),
          },
        },
      }),
    },
  })

  return getLeagueRosterConfig(leagueId)
}

export async function createDefaultLeagueRosterConfig(
  leagueId: string,
  sport: SupportedRosterSport,
  leagueType: string,
): Promise<void> {
  const service = getRosterEngineRegistry().getService(sport)
  // An IDP league is stored as Redraft: its variant is what gives it spots for defenders (lib/idp/idpLineup.ts).
  const stored = await prisma.league.findUnique({ where: { id: leagueId }, select: { leagueVariant: true } })
  const templateType = rosterTemplateTypeOf({ leagueType, leagueVariant: stored?.leagueVariant })
  await service.applyDefaultOnCreate(leagueId, templateType)

  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true, scoringPresetId: true } })
  const settings = (league?.settings as Record<string, unknown>) ?? {}
  let config = await service.getConfig(leagueId)
  const setup = settings.conceptSetup as Record<string, unknown> | undefined
  const withoutStash = stripProspectStashSlots(sport, config.slots)
  if (Object.keys(withoutStash).length !== Object.keys(config.slots).length) {
    // NHL / MLB: the sport templates still carry PROSPECT / RIGHTS / MINORS for existing
    // leagues, but a NEW league gets none of them (lib/league-creation/prospectStashPolicy.ts).
    await service.saveConfig(leagueId, { templateKey: config.templateKey, slots: withoutStash, isCustom: config.isCustom })
    config = await service.getConfig(leagueId)
  }
  if (leagueType === 'dynasty') {
    // The same choices the creation transaction applied (bench / IR / taxi counts, Superflex only when
    // picked), so the saved layout and the league's roster settings agree. A request without a
    // conceptSetup (the legacy /api/league/create form) still gets 4 taxi and no default Superflex.
    const slots = { ...config.slots }
    const changed = applyDynastyCreationChoices(sport, slots, { taxiSlots: TAXI_DEFAULT_CORE_DYNASTY, ...(setup ?? {}) }, league?.scoringPresetId)
    if (changed) {
      await service.saveConfig(leagueId, { templateKey: 'custom', slots, isCustom: true })
      config = await service.getConfig(leagueId)
    }
  }
  // A Devy or C2C league's taxi size is its layout's: the create form does not ask for one. Until 2026-12-27 the league
  // was left with 0, so nobody could use the taxi squad its settings described (lib/taxi/taxiSlotsSync.ts).
  if (leagueType === 'devy' || leagueType === 'c2c') await syncTaxiSize(leagueId, taxiSeatCount(config.slots))
  // saveConfig updates the sport-specific slots in League.settings. Reload before writing metadata.
  const latestLeague = await prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true } })
  const latestSettings = (latestLeague?.settings as Record<string, unknown>) ?? settings
  const template = service.resolveDefaultTemplate(templateType)
  const compare = compareRosterToTemplate(config.slots, template)
  const auditEntry: RosterAuditEntry = {
    timestamp: new Date().toISOString(),
    userId: null,
    action: 'created',
    templateKey: config.templateKey,
  }

  await prisma.league.update({
    where: { id: leagueId },
    data: {
      rosterSize: Object.values(config.slots).reduce((total, count) => total + count, 0),
      settings: toPrismaJsonInput({
        ...latestSettings,
        roster: {
          sport,
          leagueType,
          templateKey: config.templateKey,
          source: config.isCustom ? 'CUSTOM' : 'AF_DEFAULT',
          version: 1,
          updatedAt: new Date().toISOString(),
          updatedBy: null,
          isCustom: config.isCustom,
          matchesTemplate: compare.matchesTemplate,
          warnings: [],
          auditLog: [auditEntry],
          config: {
            sections: buildSectionsFromSlots(config.slots),
          },
        },
      }),
    },
  })
}

export async function getAvailableRosterSlots(
  sport: SupportedRosterSport,
  _leagueType: string,
): Promise<RosterSlotDefinition[]> {
  return getRosterEngineRegistry().getService(sport).getSlots()
}

export async function compareLeagueRosterToTemplate(
  leagueId: string,
): Promise<{ matchesTemplate: boolean; diff: RosterDiffResult; templateKey: string }> {
  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { sport: true, leagueType: true, leagueVariant: true } })
  if (!league) throw new Error('League not found')

  const sport = league.sport as SupportedRosterSport
  const service = getRosterEngineRegistry().getService(sport)
  const config = await service.getConfig(leagueId)
  const template = service.resolveDefaultTemplate(rosterTemplateTypeOf(league))
  const compare = compareRosterToTemplate(config.slots, template)

  return { ...compare, templateKey: template.key }
}

export async function mapImportedRosterToLeagueConfig(
  leagueId: string,
  sourcePlatform: string,
  importedConfig: Record<string, number>,
): Promise<UnifiedRosterConfig> {
  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { sport: true } })
  if (!league) throw new Error('League not found')

  const sport = league.sport as SupportedRosterSport
  const mapped = mapImportedRosterToAF({ sourcePlatform, sport, importedConfig })

  return updateLeagueRosterConfig(
    leagueId,
    { templateKey: 'custom', slots: mapped.mappedSlots },
    'import-mapper',
    { auditAction: 'import' },
  )
}

export async function resetLeagueRosterToDefault(
  leagueId: string,
  userId: string,
): Promise<UnifiedRosterConfig> {
  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    select: { sport: true, leagueType: true, leagueVariant: true },
  })
  if (!league) throw new Error('League not found')

  const sport = league.sport as SupportedRosterSport
  const template = await resolveDefaultRosterTemplate(sport, rosterTemplateTypeOf(league))

  return updateLeagueRosterConfig(
    leagueId,
    { templateKey: template.key, slots: template.slots },
    userId,
    { auditAction: 'reset' },
  )
}

export async function previewImportedRosterForLeague(
  leagueId: string,
  sourcePlatform: string,
  importedConfig: Record<string, number>,
): Promise<{
  mappedSlots: Record<string, number>
  unmappedSlots: string[]
  validation: ReturnType<typeof validateRosterConfig>
}> {
  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    select: { sport: true, leagueType: true },
  })
  if (!league) throw new Error('League not found')

  const sport = league.sport as SupportedRosterSport
  const leagueType = league.leagueType ?? 'redraft'
  const service = getRosterEngineRegistry().getService(sport)
  const mapped = mapImportedRosterToAF({ sourcePlatform, sport, importedConfig })
  const validation = validateRosterConfig(sport, leagueType, mapped.mappedSlots, service.getSlots())

  return {
    mappedSlots: mapped.mappedSlots,
    unmappedSlots: mapped.unmappedSlots,
    validation,
  }
}

export {
  checkCommissionerPermission,
  detectReadOnlyRosterView,
  mapImportedRosterToAF,
  validateRosterConfig,
}

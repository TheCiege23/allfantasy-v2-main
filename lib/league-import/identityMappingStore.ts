/**
 * Where a league's provider ids are kept: the `external_entity_mappings` table, and nowhere else.
 *
 * Every import used to write the whole list a second time into `League.settings`. Nothing read that
 * copy, and it was 81% of what `settings` weighed (58 of 72 MB across production, 2026-12-25), so
 * every page that loaded a league's settings carried it. Do not put it back.
 *
 * Leagues imported before that still hold an old copy. A refresh leaves it alone; it is removed by
 * `scripts/cleanup-league-settings-identity-mappings.ts`, which only touches a league whose list is
 * fully in the table.
 */

import { prisma } from '@/lib/prisma'
import type { ExternalIdentityMapping } from '@/lib/league-import/types'

/** The key older imports left behind in `League.settings`. */
export const LEGACY_IDENTITY_MAPPINGS_KEY = 'identity_mappings'

const isRecord = (v: unknown): v is Record<string, unknown> =>
  Boolean(v) && typeof v === 'object' && !Array.isArray(v)

const isFilled = (v: unknown): v is string => typeof v === 'string' && v.length > 0

function isMapping(v: unknown): v is ExternalIdentityMapping {
  return isRecord(v) && isFilled(v.source_provider) && isFilled(v.entity_type) && isFilled(v.source_id)
}

/** The old copy, or an empty list when the league has none. */
export function legacyIdentityMappings(settings: unknown): ExternalIdentityMapping[] {
  const list = isRecord(settings) ? settings[LEGACY_IDENTITY_MAPPINGS_KEY] : null
  return Array.isArray(list) ? list.filter(isMapping) : []
}

/** The same settings without the old copy. Every other key is untouched. */
export function withoutLegacyIdentityMappings(settings: Record<string, unknown>): Record<string, unknown> {
  const { [LEGACY_IDENTITY_MAPPINGS_KEY]: _dropped, ...rest } = settings
  return rest
}

/**
 * Save a league's mappings to the table. Returns how many rows were written.
 *
 * The scheduled refresh calls this for about a thousand leagues an hour and almost nothing changes
 * between two of them, so the statement writes only rows that are missing or different. It never
 * clears an `internalId` and leaves `runId` to the import audit, which is the only caller with a run.
 * Rows go in key order so two saves of one league cannot lock each other.
 */
export async function saveIdentityMappings(
  leagueId: string,
  mappings: ExternalIdentityMapping[] | undefined,
): Promise<number> {
  const rows = new Map<string, Record<string, unknown>>()
  for (const mapping of (mappings ?? []).filter(isMapping)) {
    rows.set(JSON.stringify([mapping.source_provider, mapping.entity_type, mapping.source_id]), {
      provider: mapping.source_provider,
      entityType: mapping.entity_type,
      sourceId: mapping.source_id,
      internalId: mapping.af_id ?? null,
      metadata: {
        ...(mapping.stable_key ? { stable_key: mapping.stable_key } : {}),
        ...(mapping.external_ids ? { external_ids: mapping.external_ids } : {}),
      },
    })
  }
  if (rows.size === 0) return 0

  return prisma.$executeRaw`
    INSERT INTO "external_entity_mappings" (
      "id", "leagueId", "provider", "entityType", "sourceId", "internalId", "confidence", "metadata"
    )
    SELECT
      gen_random_uuid()::text, ${leagueId}::text, incoming."provider", incoming."entityType",
      incoming."sourceId", incoming."internalId",
      CASE WHEN incoming."internalId" IS NULL THEN 0.5 ELSE 1 END, incoming."metadata"
    FROM jsonb_to_recordset(${JSON.stringify([...rows.values()])}::jsonb) AS incoming(
      "provider" text, "entityType" text, "sourceId" text, "internalId" text, "metadata" jsonb
    )
    LEFT JOIN "external_entity_mappings" AS saved
      ON saved."leagueId" = ${leagueId}::text
      AND saved."provider" = incoming."provider"
      AND saved."entityType" = incoming."entityType"
      AND saved."sourceId" = incoming."sourceId"
    WHERE saved."id" IS NULL
      OR NOT (COALESCE(saved."metadata", '{}'::jsonb) @> incoming."metadata")
      OR (incoming."internalId" IS NOT NULL AND saved."internalId" IS DISTINCT FROM incoming."internalId")
    ORDER BY incoming."provider", incoming."entityType", incoming."sourceId"
    ON CONFLICT ("leagueId", "provider", "entityType", "sourceId")
    DO UPDATE SET
      "internalId" = COALESCE(EXCLUDED."internalId", "external_entity_mappings"."internalId"),
      "confidence" = CASE
        WHEN EXCLUDED."internalId" IS NULL THEN "external_entity_mappings"."confidence"
        ELSE EXCLUDED."confidence"
      END,
      "metadata" = COALESCE("external_entity_mappings"."metadata", '{}'::jsonb) || EXCLUDED."metadata"
  `
}

/**
 * The same save for callers whose real job is something else: an import or a refresh must not fail
 * over this list. The provider sends it again on the next read, so a miss repairs itself.
 */
export async function trySaveIdentityMappings(
  leagueId: string,
  mappings: ExternalIdentityMapping[] | undefined,
): Promise<boolean> {
  try {
    await saveIdentityMappings(leagueId, mappings)
    return true
  } catch (error) {
    console.error('[identityMappingStore] could not save identity mappings', {
      leagueId,
      error: error instanceof Error ? error.message : String(error),
    })
    return false
  }
}

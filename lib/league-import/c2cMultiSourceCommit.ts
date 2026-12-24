/**
 * C2C multi-source import commit. Creates a Campus-to-Canton league shell
 * via the canonical creation pipeline, then writes one placeholder Roster
 * per merged manager plus the `C2CPlayerState` rows for their combined
 * pro + college rosters. Managers claim their placeholder rosters later
 * via the league's invite/join flow.
 */

import type { Prisma } from '@prisma/client'
import { executeCanonicalLeagueCreation } from '@/lib/league-creation/canonical/executeCanonicalLeagueCreation'
import { canMoveToAllFantasy, cannotMoveMessage } from '@/lib/league/platformMovePolicy'
import type { MergedC2CRoster } from './c2cMultiSourceMerge'
import type { C2CImportSource } from './types'

function platformIdFor(provider: string, teamId: string): string {
  return `import:${provider}:${teamId}`
}

function collegeSportFor(primary: 'NFL' | 'NBA'): 'NCAAF' | 'NCAAB' {
  return primary === 'NFL' ? 'NCAAF' : 'NCAAB'
}

interface C2CCommitInput {
  appUserId: string
  leagueName: string
  sport: 'NFL' | 'NBA'
  draftType: 'c2c_snake' | 'c2c_linear' | 'c2c_auction'
  scoringPreset: string
  merged: MergedC2CRoster[]
  proSource: C2CImportSource
  collegeSource: C2CImportSource
}

interface C2CCommitResult {
  leagueId: string
  rostersCreated: number
  playerStatesCreated: number
  joinCode: string | null
}

export async function persistC2CMultiSource(input: C2CCommitInput): Promise<C2CCommitResult> {
  const { appUserId, leagueName, sport, draftType, scoringPreset, merged, proSource, collegeSource } = input

  // This builds a NEW AllFantasy league from the sources' rosters, which some platforms do not allow.
  for (const { provider } of [proSource, collegeSource]) {
    if (!canMoveToAllFantasy(provider)) throw new Error(cannotMoveMessage(provider))
  }
  if (merged.length === 0) {
    throw new Error('No merged managers to commit')
  }

  const completed: { rostersCreated: number; playerStatesCreated: number; joinCode: string | null } = {
    rostersCreated: 0, playerStatesCreated: 0, joinCode: null,
  }

  const shell = await executeCanonicalLeagueCreation({
    appUserId,
    prepareImportedRosters: async (tx, leagueId) => {
      let rostersCreated = 0
      let playerStatesCreated = 0

      const collegeSport = collegeSportFor(sport)

      for (const manager of merged) {
        const roster = await tx.roster.create({
          data: {
            leagueId,
            platformUserId: platformIdFor(proSource.provider, manager.proSource.teamId),
            playerData: {
              players: [
                ...manager.proPlayers.map((p) => p.playerId),
                ...manager.collegePlayers.map((p) => p.playerId),
              ],
              import: {
                displayName: manager.displayName,
                proProvider: proSource.provider,
                proTeamId: manager.proSource.teamId,
                proTeamName: manager.proTeamName,
                collegeProvider: collegeSource.provider,
                collegeTeamId: manager.collegeSource.teamId,
                collegeTeamName: manager.collegeTeamName,
              },
            } as Prisma.JsonObject,
          },
        })
        rostersCreated++

        const playerStateRows = [
          ...manager.proPlayers.map((p) => ({
            leagueId,
            rosterId: roster.id,
            playerId: p.playerId,
            playerName: p.name,
            position: p.position,
            sport,
            playerSide: 'canton',
            bucketState: 'bench',
            scoringEligibility: 'display_only',
          })),
          ...manager.collegePlayers.map((p) => ({
            leagueId,
            rosterId: roster.id,
            playerId: p.playerId,
            playerName: p.name,
            position: p.position,
            sport: collegeSport,
            playerSide: 'campus',
            bucketState: 'bench',
            scoringEligibility: 'display_only',
          })),
        ]

        if (playerStateRows.length > 0) {
          const inserted = await tx.c2CPlayerState.createMany({
            data: playerStateRows,
            skipDuplicates: true,
          })
          playerStatesCreated += inserted.count
        }
      }

      // Stamp the import snapshot onto league settings so later flows (invite
      // claim, roster sync) know where the data came from.
      const current = await tx.league.findUnique({
        where: { id: leagueId },
        select: { settings: true, joinCode: true },
      })
      await tx.league.update({
        where: { id: leagueId },
        data: {
          settings: {
            ...((current?.settings as Record<string, unknown> | null) ?? {}),
            c2cImport: {
              pro: { provider: proSource.provider, sourceId: proSource.sourceId, depth: proSource.rosterDepth },
              college: {
                provider: collegeSource.provider,
                sourceId: collegeSource.sourceId,
                depth: collegeSource.rosterDepth,
              },
              committedAt: new Date().toISOString(),
            },
          } as Prisma.InputJsonValue,
        },
      })
      Object.assign(completed, { rostersCreated, playerStatesCreated, joinCode: current?.joinCode ?? null })
    },
    body: {
      concept: 'c2c',
      sport,
      scoringPreset,
      teamCount: merged.length,
      draftType,
      leagueName,
      conceptSetup: {
        importSource: 'c2c-multi',
        proProvider: proSource.provider,
        collegeProvider: collegeSource.provider,
      },
    },
  })
  if (!shell.ok) {
    throw new Error(shell.response.error ?? 'League shell creation failed')
  }

  return { leagueId: shell.response.league.id, ...completed }
}

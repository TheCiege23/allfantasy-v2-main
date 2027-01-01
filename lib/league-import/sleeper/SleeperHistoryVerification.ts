import { createHash } from 'node:crypto'
import { prisma } from '@/lib/prisma'

// Stable checksums for comparison only. No user data is authenticated with these.
export function historyDigest(values: string[]) {
  return createHash('md5').update(values.sort().join('|')).digest('hex')
}

type ProofRow = {
  season: number; ext: string; teams: number; standings: number
  standingHash: string; managerHash: string; trades?: number; players: number; scores: number; hp: string; hl: string; hs: string; ht: string; ha: string
  opening?: import('./SleeperSeasonEvidence').OpeningLink | null
  orders?: Record<string, import('./SleeperRecoveryEvidence').DraftOrder> | null
  weeks: { inactive?: boolean; vacancies?: import('./SleeperRecoveryEvidence').Vacancy[]; issues?: string[]; eliminatedSlots?: number; id: string; hp: string; hl: string; hs: string } | null
  proof: { standingHash: string; managerHash: string; id: string; ht: string; ha: string; teams: number; unresolved: number } | null
}

export function rosterHistoryMatches(row: ProofRow | undefined, id: string) {
  return !!row && row.ext === id && row.weeks?.id === id && row.hp === row.weeks.hp && row.hl === row.weeks.hl
}

export function weekMatches(row: ProofRow | undefined, id: string) {
  return rosterHistoryMatches(row, id) && row?.hs === row?.weeks?.hs
}

export function tradesMatch(row: ProofRow | undefined, id: string) {
  return !!row && row.ext === id && row.proof?.id === id && row.ht === row.proof.ht &&
    row.standingHash === row.proof.standingHash && row.ha === row.proof.ha && row.managerHash === row.proof.managerHash &&
    row.teams === row.proof.teams && row.standings === row.proof.teams
}

// Re-read the actual tables before accepting an old completion marker and after
// writing. A missing row or same-count replacement reopens only its own gate.
export function readHistoryProof(leagueId: string, season: number | null = null) {
  return prisma.$queryRaw<ProofRow[]>`
    with season as (SELECT d."leagueId" id,d."platformLeagueId" ext,d.season,d.metadata
    FROM league_dynasty_seasons d

    WHERE d."leagueId"=${leagueId} and d.provider='sleeper' and (${season}::int is null or d.season=${season}::int)),
snap as (SELECT s.id,s.season,count(*) filter(where r."weekOrPeriod"=0)::int as teams,count(*) filter(where r."weekOrPeriod">0)::int as players,
    md5(coalesce(string_agg(r."weekOrPeriod"::text||':'||r."teamId"||':'||coalesce((SELECT string_agg(j->>'id',',' order by (j->>'id') collate "C")
    FROM jsonb_array_elements(case when jsonb_typeof(r.roster_players)='array' then r.roster_players else '[]' end) j),''),'|' order by r."weekOrPeriod"::text||':' collate "C",r."teamId"||':' collate "C") filter(where r."weekOrPeriod">0),'')) hp,

    md5(coalesce(string_agg(r."weekOrPeriod"::text||':'||r."teamId"||':'||coalesce((SELECT string_agg(j->>'id',',' order by (j->>'id') collate "C")
    FROM jsonb_array_elements(case when jsonb_typeof(r.lineup_players)='array' then r.lineup_players else '[]' end) j),''),'|' order by r."weekOrPeriod"::text||':' collate "C",r."teamId"||':' collate "C") filter(where r."weekOrPeriod">0),'')) hl
    FROM season s join dw_roster_snapshots r on r."leagueId"=s.id and r.season=s.season group by 1,2),
played as (SELECT w."leagueId",w.week,w."seasonYear"
    FROM "WeeklyMatchup" w join season d on d.ext=w."leagueId" and d.season=w."seasonYear"
    WHERE w."pointsFor"<>0
      -- Sleeper also scores weeks before a league's first one. They are stored, and are not its season.
      and w.week>=coalesce(case when d.metadata->'sleeperWeeksV1'->>'id'=d.ext
        then (d.metadata->'sleeperWeeksV1'->>'from')::int end,1) group by 1,2,3),
games as (SELECT w."leagueId" ext,count(*)::int scores,
    md5(string_agg(w.week::text||':'||w."rosterId"||':'||round(w."pointsFor"*100)::bigint,'|' order by w.week::text||':' collate "C",w."rosterId"||':' collate "C")) hs
    FROM "WeeklyMatchup" w join played using("leagueId",week,"seasonYear") join (SELECT distinct ext,season
    FROM season) d on d.ext=w."leagueId" and d.season=w."seasonYear"
    WHERE w.game=1 group by 1),
tx as (SELECT t."leagueId" id,t.season,count(distinct t.payload->>'sleeperTransactionId')::int as trades,
    md5(string_agg(distinct (t.payload->>'sleeperTransactionId') collate "C",'|' order by (t.payload->>'sleeperTransactionId') collate "C")) ht
    FROM dw_transaction_facts t
    WHERE t."leagueId" in(SELECT id
    FROM season) and t.type='trade' and t.payload ? 'sleeperTransactionId' group by 1,2),
ledger as (SELECT h."sleeperLeagueId" ext,
    md5(string_agg(t."transactionId" || ':' || h."sleeperUsername", '|'
      order by (t."transactionId" || ':' || h."sleeperUsername") collate "C")) manager_digest,
    md5(string_agg(distinct t."transactionId" collate "C",'|' order by t."transactionId" collate "C")) ha
    FROM "LeagueTradeHistory" h join "LeagueTrade" t on t."historyId"=h.id
    WHERE h."sleeperLeagueId" in(SELECT ext
    FROM season) group by 1)
SELECT s.season,s.ext,s.metadata->'sleeperOpeningManagerV1' opening,s.metadata->'sleeperDraftOrdersV1' orders,s.metadata->'sleeperWeeksV1' weeks,s.metadata->'historyProof' proof,
 (SELECT md5(coalesce(string_agg(sr."rosterId" || ':' || coalesce(sr.wins::text,'') || ':' ||
    coalesce(sr.losses::text,'') || ':' || coalesce((sr."pointsFor"*100)::bigint::text,'') || ':' ||
    coalesce((sr."pointsAgainst"*100)::bigint::text,''), '|' order by sr."rosterId" || ':' collate "C"),''))
    FROM season_results sr WHERE sr."leagueId"=s.id and sr.season=s.season::text) "standingHash",
 (SELECT count(*)::int
    FROM season_results sr
    WHERE sr."leagueId"=s.id and sr.season=s.season::text) standings,snap.teams,snap.players,snap.hp,snap.hl,coalesce(games.scores,0) scores,coalesce(games.hs,
    md5('')) hs,coalesce(tx.trades,0) trades,coalesce(tx.ht,
    md5('')) ht,coalesce(ledger.ha,
    md5('')) ha, coalesce(ledger.manager_digest, md5('')) "managerHash"
    FROM season s
    LEFT JOIN snap using(id,season)
    LEFT JOIN games using(ext)
    LEFT JOIN tx using(id,season)
    LEFT JOIN ledger using(ext)
  `
}

/** Merge after the season writers finish. Never replace picks or another draft. */
export async function saveDraftOrders(leagueId: string, orders: import('./SleeperRecoveryEvidence').DraftOrder[]) {
  for (const order of orders) {
    const written = await prisma.$executeRaw`
      UPDATE league_dynasty_seasons SET metadata = jsonb_set(coalesce(metadata, '{}'::jsonb),
        '{sleeperDraftOrdersV1}', coalesce(metadata->'sleeperDraftOrdersV1', '{}'::jsonb)
          || ${JSON.stringify({ [order.draftId]: order })}::jsonb, true)
      WHERE "leagueId"=${leagueId} AND provider='sleeper' AND "platformLeagueId"=${order.leagueId}
        AND season=${order.season}::int
        AND NOT EXISTS (
          SELECT 1 FROM jsonb_array_elements(coalesce(
            metadata->'sleeperDraftOrdersV1'->(${order.draftId}::text)->'slots','[]'::jsonb)) prev
          WHERE NOT EXISTS (
            SELECT 1 FROM jsonb_array_elements(${JSON.stringify(order.slots)}::jsonb) candidate
            WHERE candidate->>'slot'=prev->>'slot' AND candidate->>'rosterId'=prev->>'rosterId'
              AND (prev->>'accountId' IS NULL OR prev->>'accountId'=candidate->>'accountId')
          )
        )
    `
    if (written) continue
    // Sleeper blanks the account of a manager who leaves, even in a finished draft. The copy saved
    // first is the better evidence, so keeping it is not a failure. Having none is.
    const kept = await prisma.$queryRaw<Array<{ ok: number }>>`
      SELECT 1 AS ok FROM league_dynasty_seasons
      WHERE "leagueId"=${leagueId} AND provider='sleeper' AND "platformLeagueId"=${order.leagueId}
        AND season=${order.season}::int
        AND jsonb_array_length(coalesce(metadata->'sleeperDraftOrdersV1'->(${order.draftId}::text)->'slots','[]'::jsonb)) > 0
    `
    if (!kept.length) return false
  }
  return true
}

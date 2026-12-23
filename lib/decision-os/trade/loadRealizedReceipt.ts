import 'server-only'
import { prisma } from '@/lib/prisma'
import { TRADE_GRADES_CACHE_PREFIX } from '@/lib/trade-intel/sleeperTradeGradeService'
import { realizedReceipt } from './realizedReceipt'
/**
 * Caller must first authorize the completed trade and resolve the participant's provider identity.
 *
 * `leagueId` is the league season the trade was made in. `currentLeagueId` is the league's newest season,
 * whose ledger holds the earlier seasons' trades too (see `realizedReceipt`). The trade's own season is read
 * first, so nothing changes for a trade made this season; an older trade is then looked for in the newest
 * season's ledger. Before 2026-12-23 only the first read existed, so "Review trade over time" showed no
 * points for a trade from an earlier season, which is most of the trades a look-back is about.
 */
export async function loadRealizedReceipt(args:{leagueId:string;transactionId:string;ownerId:string;currentLeagueId?:string|null}) {
  const {currentLeagueId,...trade}=args
  const read=async(ledgerLeagueId:string)=>{
    const row=await prisma.sportsDataCache.findUnique({where:{cacheKey:`${TRADE_GRADES_CACHE_PREFIX}${ledgerLeagueId}`},select:{data:true,expiresAt:true}})
    return row?realizedReceipt(row.data,{...trade,ledgerLeagueId,expiresAt:row.expiresAt,now:new Date()}):null
  }
  const own=await read(trade.leagueId)
  if (own||!currentLeagueId||currentLeagueId===trade.leagueId) return own
  return read(currentLeagueId)
}

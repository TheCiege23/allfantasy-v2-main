import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { refreshLiveRookieOrder } from '@/lib/rookie-order/liveRookieOrderService'
import { isDynastyFamilyLeague } from '@/lib/redraft/offseason/dynastyFamily'

export async function GET(_req: Request, {params}:{params:Promise<{leagueId:string}>}) {
  const session = await getServerSession(authOptions as never) as {user?:{id?:string}}|null
  const userId=session?.user?.id
  if (!userId) return NextResponse.json(null,{status:401})
  const {leagueId}=await params
  const league=await prisma.league.findUnique({where:{id:leagueId},select:{userId:true,isDynasty:true,leagueType:true,platform:true}})
  if (!league || !isDynastyFamilyLeague(league)) return NextResponse.json(null,{status:404})
  if (league.userId!==userId) {
    const claim=await prisma.leagueTeam.findFirst({where:{leagueId,claimedByUserId:userId,role:{not:'viewer'}},select:{id:true}})
    const native=!claim && league.platform==='manual' && await prisma.roster.findFirst({where:{leagueId,OR:[
      {managerUserId:userId},{managerUserId:null,platformUserId:userId},
    ]},select:{id:true}})
    if (!claim && !native) return NextResponse.json(null,{status:403})
  }
  // Only the pick review is public to members. Never return commissioner settings.
  const view=await refreshLiveRookieOrder(leagueId,{viewerId:userId,readOnly:true,entitled:false})
  return NextResponse.json(view?.review??null,{headers:{'Cache-Control':'private, no-store'}})
}

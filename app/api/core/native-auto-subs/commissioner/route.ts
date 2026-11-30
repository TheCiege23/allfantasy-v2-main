import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { assertCommissionerAccess } from '@/lib/league/commissionerAccess'
import { resolveWriteAuthority } from '@/lib/league/write-authority'
import { NATIVE_AUTOSUBS_BLOCKED_KEY,nativeAutoSubsBlocked } from '@/lib/core-app/nativeAutoSubsPolicy'
export const dynamic='force-dynamic'
async function handle(req:Request){
  const session=await getServerSession(authOptions as never) as {user?:{id?:string}}|null,userId=session?.user?.id
  if(!userId)return NextResponse.json({error:'Unauthorized'},{status:401})
  const leagueId=new URL(req.url).searchParams.get('league')??''
  let league
  try{league=(await assertCommissionerAccess(leagueId,userId,req.method==='GET'?'view':'league')).league}catch{return NextResponse.json({error:'Commissioner only'},{status:403})}
  if(resolveWriteAuthority(league)!=='NATIVE')return NextResponse.json({error:'Native leagues only'},{status:409})
  const enabled=(league.settings as Record<string,unknown>|null)?.nativeAutoSubsEnabled===true
  if(req.method==='GET'){
    // Every team, and whether the commissioner switched AutoSubs off for it (owner, 2026-11-30).
    const [rosters,names]=await Promise.all([
      prisma.roster.findMany({where:{leagueId},select:{id:true},orderBy:{id:'asc'}}),
      prisma.leagueTeam.findMany({where:{leagueId},select:{externalId:true,teamName:true,ownerName:true}}),
    ])
    const nameOf=new Map(names.map(t=>[t.externalId,t.teamName||t.ownerName||null]))
    const teams=rosters.map((r,i)=>({rosterId:r.id,name:nameOf.get(r.id)??`Team ${i+1}`,blocked:nativeAutoSubsBlocked(league.settings,r.id)}))
    return NextResponse.json({enabled,teams},{headers:{'Cache-Control':'private, no-store'}})
  }
  let body:Record<string,unknown>
  try{body=await req.json()}catch{return NextResponse.json({error:'Invalid JSON'},{status:400})}
  // One team on or off. Atomic on the array itself, so two commissioners toggling different teams both land.
  if(typeof body.rosterId==='string'){
    const rosterId=body.rosterId
    if(typeof body.blocked!=='boolean')return NextResponse.json({error:'Explicit blocked value required'},{status:400})
    const member=await prisma.roster.findFirst({where:{id:rosterId,leagueId},select:{id:true}})
    if(!member)return NextResponse.json({error:'Team not in this league'},{status:404})
    const saved=await prisma.$transaction(async tx=>{
      const count=body.blocked
        ? await tx.$executeRaw`UPDATE leagues SET settings=COALESCE(settings,'{}'::jsonb)||jsonb_build_object(${NATIVE_AUTOSUBS_BLOCKED_KEY}::text,COALESCE(settings->${NATIVE_AUTOSUBS_BLOCKED_KEY},'[]'::jsonb)||to_jsonb(${rosterId}::text)),"updatedAt"=NOW() WHERE id=${leagueId} AND NOT COALESCE(settings->${NATIVE_AUTOSUBS_BLOCKED_KEY},'[]'::jsonb) ? ${rosterId}`
        : await tx.$executeRaw`UPDATE leagues SET settings=settings||jsonb_build_object(${NATIVE_AUTOSUBS_BLOCKED_KEY}::text,(settings->${NATIVE_AUTOSUBS_BLOCKED_KEY})-${rosterId}::text),"updatedAt"=NOW() WHERE id=${leagueId} AND COALESCE(settings->${NATIVE_AUTOSUBS_BLOCKED_KEY},'[]'::jsonb) ? ${rosterId}`
      if(count!==1)return false
      await tx.leagueAuditLog.create({data:{leagueId,userId,actionType:'native_autosubs.team_policy_changed',entityType:'roster',entityId:rosterId,beforeState:{blocked:!body.blocked},afterState:{blocked:body.blocked as boolean}}})
      return true
    })
    return saved?NextResponse.json({rosterId,blocked:body.blocked}):NextResponse.json({error:'Already set that way. Reload to see the current setting.'},{status:409})
  }
  if(typeof body.enabled!=='boolean'||typeof body.expectedEnabled!=='boolean')return NextResponse.json({error:'Explicit enabled and expectedEnabled values required'},{status:400})
  const updated=await prisma.$transaction(async tx=>{
    const count=await tx.$executeRaw`UPDATE leagues SET settings=COALESCE(settings,'{}'::jsonb)||jsonb_build_object('nativeAutoSubsEnabled',${body.enabled}::boolean),"updatedAt"=NOW() WHERE id=${leagueId} AND COALESCE(settings->>'nativeAutoSubsEnabled','false')=${String(body.expectedEnabled)}`
    if(count!==1)return false
    await tx.leagueAuditLog.create({data:{leagueId,userId,actionType:'native_autosubs.policy_changed',entityType:'league',entityId:leagueId,beforeState:{enabled:body.expectedEnabled as boolean},afterState:{enabled:body.enabled as boolean}}})
    return true
  })
  return updated?NextResponse.json({enabled:body.enabled}):NextResponse.json({error:'Policy changed. Reload before saving.'},{status:409})
}
export const GET=handle,PUT=handle

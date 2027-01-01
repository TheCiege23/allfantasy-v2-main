import { SleeperRookieBoard } from '@/components/core-app/commissioner/SleeperRookieBoard'

export const metadata = { robots: { index: false, follow: false } }

export default async function RookieSharePage({params}:{params:Promise<{leagueId:string}>}) {
  const {leagueId}=await params
  return <main style={{background:'#06111e',minHeight:'100dvh',padding:'max(10px,env(safe-area-inset-top)) 0 max(20px,env(safe-area-inset-bottom))'}}>
    <SleeperRookieBoard id={leagueId}/>
  </main>
}

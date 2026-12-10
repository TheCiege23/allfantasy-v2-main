'use client'

import { useParams } from 'next/navigation'
import { ZombieArmory } from '@/components/zombie/ZombieArmory'
export type { InvPayload } from '@/components/zombie/ZombieArmory'

export default function ZombieArmoryPage() {
  const params = useParams<{ leagueId: string }>()
  return params?.leagueId ? <ZombieArmory leagueId={params.leagueId} /> : null
}

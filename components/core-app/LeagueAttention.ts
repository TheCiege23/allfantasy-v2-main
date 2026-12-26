'use client'

import { createContext } from 'react'
import type { RailAttention } from '@/lib/core-app/railAttention'

/** Use the same live signals as the rail, with no extra request per league. */
export const LeagueAttention = createContext<ReadonlyMap<string, readonly RailAttention[]>>(new Map())

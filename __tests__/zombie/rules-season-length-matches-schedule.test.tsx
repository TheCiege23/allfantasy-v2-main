/**
 * The Zombie rules page's Schedule tab states the season length twice: in its heading ("NBA Season — 25 Weeks")
 * and under the roster ("Season length: ~23 weeks"). Until 2026-12-13 the second read `seasonLength` from
 * lib/zombie/sportRulesConfig.ts, a hand-kept number that disagreed with the real schedule in five of seven
 * sports (NFL 17 vs 18, NBA 23 vs 25, MLB 23 vs 27, NHL 23 vs 28, NCAAF 14 vs 15). Both now come from the
 * season schedule, which is built from the league-creation profile.
 */
import React from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ZombieRulesClient } from '@/app/zombie/[leagueId]/rules/ZombieRulesClient'
import { getZombieSeasonSchedule } from '@/lib/zombie/zombieSeasonSchedule'

afterEach(cleanup)

function openSchedule(sport: string) {
  render(
    <ZombieRulesClient
      leagueId="L1" sport={sport} isPaid={false} leagueName="Outbreak League" currentWeek={1} season={2026}
      rulesHtml="<section><h2>Overview</h2></section>"
      rules={{ sport, bashingThreshold: 60, maulingThreshold: 60, weaponShieldThreshold: 140, weaponAmbushThreshold: 150, weaponAxeMargin: 40, reviveThreshold: 2, serumMaxHold: 3, lineupLockDesc: null }}
      experienceMode={null} serumAwardHighScore={false} serumAwardOnBashMaul={false} infectionLossToWhisperer infectionLossToZombie
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: 'Schedule' }))
}

describe('Zombie rules: one season length on the Schedule tab', () => {
  it.each(['NFL', 'NBA', 'MLB', 'NHL', 'NCAAF', 'NCAAB', 'SOCCER'])('%s: the roster footer says the schedule\'s week count', (sport) => {
    const weeks = getZombieSeasonSchedule(sport).totalWeeks
    openSchedule(sport)
    expect(screen.getByText(new RegExp(`Season — ${weeks} Weeks$`))).toBeTruthy()
    expect(screen.getByText(/Season length:/).textContent).toMatch(new RegExp(`Season length: ${weeks} weeks$`))
  })
})

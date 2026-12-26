import React from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { LeagueConceptIntroGate } from '@/components/league/LeagueConceptIntroGate'
import { KOTH_CREATE_SPORTS } from '@/lib/king-of-the-hill/creation'
import { KOTH_BASE_FORMATS } from '@/lib/king-of-the-hill/rules'
import { SG_CREATE_SPORTS } from '@/lib/survivor-guillotine/createFit'

describe('LeagueConceptIntroGate', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('does not fetch or render when shouldPlayIntro is false', async () => {
    const fetchSpy = vi.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ seen: false }),
    } as Response)

    render(
      <LeagueConceptIntroGate
        leagueId="league-1"
        shouldPlayIntro={false}
        leagueType="redraft"
        settings={{}}
      />,
    )

    expect(screen.queryByTestId('concept-intro-overlay')).not.toBeInTheDocument()
    await waitFor(() => {
      expect(fetchSpy).not.toHaveBeenCalled()
    })
  })

  it('replays the NBA intro from home after automatic playback has settled', async () => {
    const fetchSpy = vi.spyOn(global, 'fetch').mockResolvedValue({ ok: true, json: async () => ({ seen: true }) } as Response)
    render(<LeagueConceptIntroGate leagueId="nba-replay" shouldPlayIntro={false} leagueType="redraft" sport="NBA" settings={{}} />)
    fireEvent(window, new CustomEvent('af:replay-league-intro', { detail: { leagueId: 'nba-replay' } }))
    expect(await screen.findByTestId('concept-intro-video')).toHaveAttribute('src', '/media/create-league/sports/videos/Basketball.mp4')
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('renders overlay when handoff is true and intro is unseen', async () => {
    const fetchSpy = vi.spyOn(global, 'fetch').mockResolvedValueOnce({
      ok: true,
      json: async () => ({ seen: false }),
    } as Response)

    render(
      <LeagueConceptIntroGate
        leagueId="league-1"
        shouldPlayIntro={true}
        leagueType="redraft"
        settings={{}}
      />,
    )

    await screen.findByTestId('concept-intro-overlay')
    expect(fetchSpy).toHaveBeenCalledWith('/api/leagues/league-1/intro-status', {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
    })
  })

  it('marks intro seen when dismissed', async () => {
    const fetchSpy = vi
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ seen: false }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ ok: true }),
      } as Response)

    render(
      <LeagueConceptIntroGate
        leagueId="league-1"
        shouldPlayIntro={true}
        leagueType="redraft"
        settings={{}}
      />,
    )

    const closeButton = await screen.findByTestId('concept-intro-close')
    fireEvent.click(closeButton)

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith('/api/leagues/league-1/intro-seen', {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({}),
      })
    })
  })

  describe('sport intro tier', () => {
    function mockUnseen() {
      vi.spyOn(global, 'fetch').mockResolvedValue({
        ok: true,
        json: async () => ({ seen: false }),
      } as Response)
    }

    async function videoSrc(): Promise<string> {
      const video = await screen.findByTestId('concept-intro-video')
      return video.getAttribute('src') ?? ''
    }

    it('a generic format plays the sport-native intro', async () => {
      mockUnseen()
      render(
        <LeagueConceptIntroGate
          leagueId="league-1"
          shouldPlayIntro
          leagueType="redraft"
          sport="MLB"
          settings={{}}
        />,
      )
      expect(await videoSrc()).toBe('/media/league-intros/sports/Baseball.mp4')
      expect(screen.getByText(/Welcome to Baseball/)).toBeInTheDocument()
    })

    it('a themed concept keeps its own intro on the same sport', async () => {
      mockUnseen()
      render(
        <LeagueConceptIntroGate
          leagueId="league-2"
          shouldPlayIntro
          leagueType="zombie"
          sport="MLB"
          settings={{}}
        />,
      )
      const src = await videoSrc()
      expect(src).toBe('/league-type-zombie-intro.mp4')
      expect(src).not.toContain('/sports/')
    })

    it('NBA plays the packaged basketball clip', async () => {
      mockUnseen()
      render(
        <LeagueConceptIntroGate
          leagueId="league-3"
          shouldPlayIntro
          leagueType="redraft"
          sport="NBA"
          settings={{}}
        />,
      )
      expect(await videoSrc()).toBe('/media/create-league/sports/videos/Basketball.mp4')
    })

    it('a sport with no shipped clip falls through to the concept intro', async () => {
      mockUnseen()
      render(<LeagueConceptIntroGate leagueId="league-college" shouldPlayIntro leagueType="redraft" sport="NCAAB" settings={{}} />)
      expect(await videoSrc()).toBe('/media/create-league/concept/videos/Redraft.mp4')
    })

    it('omitting sport preserves the previous behaviour exactly', async () => {
      mockUnseen()
      render(
        <LeagueConceptIntroGate
          leagueId="league-4"
          shouldPlayIntro
          leagueType="redraft"
          settings={{}}
        />,
      )
      expect(await videoSrc()).toBe('/media/create-league/concept/videos/Redraft.mp4')
    })

    /** The type column holds the base, so before this a King of the Hill league played the sport or Redraft clip. */
    describe('King of the Hill', () => {
      const FILM = '/media/league-intros/king-of-the-hill.mp4'
      const setup = (baseFormat: string) => ({
        conceptRules: { aliasTags: ['king_of_the_hill'] },
        conceptSetup: { kingOfTheHill: { baseFormat }, introVideoUrl: '/league-type-keeper-intro.mp4' },
      })

      it.each(
        KOTH_CREATE_SPORTS.flatMap((sport) => KOTH_BASE_FORMATS.map(({ id }) => [sport, id] as const)),
      )('a %s %s league plays its own intro', async (sport, base) => {
        mockUnseen()
        render(
          <LeagueConceptIntroGate leagueId="koth" shouldPlayIntro leagueType={base} leagueVariant="king_of_the_hill" sport={sport} settings={setup(base)} />,
        )
        expect(await videoSrc()).toBe(FILM)
        expect(screen.getByTestId('concept-intro-video')).toHaveAttribute('poster', '/media/league-intros/king-of-the-hill-poster.jpg')
        expect(screen.getByText('Welcome to King of the Hill')).toBeInTheDocument()
      })

      it('knows the league by its saved rules when the variant is gone', async () => {
        mockUnseen()
        render(<LeagueConceptIntroGate leagueId="koth" shouldPlayIntro leagueType="redraft" sport="NBA" settings={setup('redraft')} />)
        expect(await videoSrc()).toBe(FILM)
      })

      it('replays from League Home', async () => {
        render(<LeagueConceptIntroGate leagueId="koth" shouldPlayIntro={false} leagueType="redraft" leagueVariant="king_of_the_hill" sport="NFL" settings={setup('redraft')} />)
        fireEvent(window, new CustomEvent('af:replay-league-intro', { detail: { leagueId: 'koth' } }))
        expect(await videoSrc()).toBe(FILM)
      })
    })

    /** The type column says "redraft" here too, so these leagues played the sport or Redraft clip until 2026-12-26. */
    describe('Survivor Guilly', () => {
      const FILM = '/league-type-survivor-guilly-intro.mp4'
      const created = { league_type: 'redraft', conceptRules: { concept: 'redraft', aliasTags: ['survivor_guillotine'] } }

      it.each([...SG_CREATE_SPORTS])('a %s league plays its own intro', async (sport) => {
        mockUnseen()
        render(<LeagueConceptIntroGate leagueId="sg" shouldPlayIntro leagueType="redraft" leagueVariant="survivor_guillotine" sport={sport} settings={created} />)
        expect(await videoSrc()).toBe(FILM)
        expect(screen.getByTestId('concept-intro-video')).toHaveAttribute('poster', '/media/league-intros/survivor-guilly-poster.jpg')
        expect(screen.getByText('Welcome to Survivor Guilly')).toBeInTheDocument()
      })

      it('replays from League Home', async () => {
        render(<LeagueConceptIntroGate leagueId="sg" shouldPlayIntro={false} leagueType="redraft" leagueVariant="survivor_guillotine" sport="NFL" settings={created} />)
        fireEvent(window, new CustomEvent('af:replay-league-intro', { detail: { leagueId: 'sg' } }))
        expect(await videoSrc()).toBe(FILM)
      })

      it('plays for an imported league whose commissioner confirmed the format', async () => {
        mockUnseen()
        render(<LeagueConceptIntroGate leagueId="sg" shouldPlayIntro leagueType="guillotine" guillotineMode sport="NFL" settings={{ leagueTypeConfirmation: { type: 'survivor_guillotine' } }} />)
        expect(await videoSrc()).toBe(FILM)
      })

      it('stops once the league changes format, though the old tag stays in its settings', async () => {
        mockUnseen()
        render(<LeagueConceptIntroGate leagueId="sg" shouldPlayIntro leagueType="guillotine" leagueVariant="guillotine" guillotineMode sport="NFL" settings={{ conceptRules: { concept: 'guillotine', aliasTags: ['survivor_guillotine'] } }} />)
        expect(await videoSrc()).toBe('/league-type-guillotine-intro.mp4')
      })
    })

    it('a commissioner-set custom intro still outranks the sport clip', async () => {
      mockUnseen()
      render(
        <LeagueConceptIntroGate
          leagueId="league-5"
          shouldPlayIntro
          leagueType="dynasty"
          sport="NHL"
          settings={{ intro_video: { url: 'https://cdn.example.com/custom.mp4' } }}
        />,
      )
      expect(await videoSrc()).toBe('https://cdn.example.com/custom.mp4')
    })

    it('a stored poster applies without a stored video, as it did before the sport tier', async () => {
      mockUnseen()
      render(
        <LeagueConceptIntroGate
          leagueId="league-6"
          shouldPlayIntro
          leagueType="dynasty"
          sport="NHL"
          settings={{ intro_video: { posterUrl: 'https://cdn.example.com/custom.png' } }}
        />,
      )
      const video = await screen.findByTestId('concept-intro-video')
      expect(video.getAttribute('src')).toBe('/media/league-intros/sports/Hockey.mp4')
      expect(video.getAttribute('poster')).toBe('https://cdn.example.com/custom.png')
    })
  })
})

import type { Metadata } from 'next'
import Image from 'next/image'
import Link from 'next/link'

export const metadata: Metadata = {
  title: 'Zombie Fantasy Leagues and Zombie Universe | AllFantasy',
  description: 'Draft a fantasy team, play weekly head-to-head matchups, and try to survive the Horde. Connect redraft leagues in a yearly Zombie Universe.',
  alternates: { canonical: '/zombie-league' },
  openGraph: { title: 'Zombie Fantasy League | AllFantasy', description: 'Weekly head-to-head fantasy with Survivors, a Whisperer, and the Horde.', images: ['/zombie/universe-outbreak.webp'] },
}

export default function ZombieLeagueGuide() {
  return <main className="mx-auto max-w-5xl space-y-8 px-4 py-8 sm:px-8">
    <header className="relative isolate overflow-hidden rounded-3xl border border-lime-300/25 bg-[#10180f] px-5 py-12 text-white sm:p-12">
      <Image fill priority src="/zombie/universe-outbreak.webp" alt="" sizes="(max-width: 1024px) 100vw, 1024px" className="-z-20 object-cover" />
      <div aria-hidden className="absolute inset-0 -z-10 bg-gradient-to-r from-[#080d08] to-[#080d08]/60" />
      <h1 className="text-4xl font-black tracking-tight text-lime-100 sm:text-6xl">Zombie Fantasy League</h1>
      <p className="mt-4 max-w-lg text-lg text-white/90">Draft a fresh team. Face a new opponent each week. Stay a Survivor as the Horde grows.</p>
      <Link href="/discover/leagues" className="mt-6 inline-flex min-h-11 items-center rounded-lg bg-lime-200 px-4 font-bold text-lime-950">Discover leagues</Link>
    </header>
    <section className="space-y-2"><h2 className="text-2xl font-bold">How Zombie leagues work</h2><p>Every manager begins as a Survivor until the league chooses its Whisperer. A Survivor who loses to the Whisperer or a Zombie joins the Horde. Serums and weapons give managers ways to fight back. Commissioners set the league rules for their sport.</p></section>
    <section className="space-y-2"><h2 className="text-2xl font-bold">Zombie Universe</h2><p>A Universe connects several leagues under one commissioner. Follow each league’s Survivors and Horde status, then return next year for fresh redraft rosters and reviewed league placements.</p></section>
  </main>
}

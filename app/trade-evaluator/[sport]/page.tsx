import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { buildSeoMeta } from '@/lib/seo'
import { tradeSportPages } from '@/lib/trade-value/tradeSportPages'
import { TradeSportDemo } from '@/components/trades/TradeSportDemo'
import { LandingViewBeacon } from '@/components/landing/LandingViewBeacon'

type Props = { params: Promise<{ sport: string }> }
const pageFor = (slug: string) => tradeSportPages.find((page) => page.slug === slug)

export function generateStaticParams() {
  return tradeSportPages.map((page) => ({ sport: page.slug }))
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const page = pageFor((await params).sport)
  if (!page) return {}
  return buildSeoMeta({ title: `${page.label} Trade Analyzer`, description: page.detail, canonicalPath: `/trade-evaluator/${page.slug}` })
}

export default async function TradeSportPage({ params }: Props) {
  const page = pageFor((await params).sport)
  if (!page) notFound()
  const href = `/trade-evaluator?sport=${page.sport}`
  return <main className="min-h-screen bg-slate-950 px-4 py-12 text-slate-100 sm:py-20">
    <LandingViewBeacon landingPath={`/trade-evaluator/${page.slug}`} />
    <div className="mx-auto max-w-4xl">
      <Link href="/" className="text-sm font-semibold text-cyan-200">AllFantasy</Link>
      <h1 className="mt-6 text-4xl font-bold tracking-tight sm:text-6xl">{page.label} Trade Analyzer</h1>
      <p className="mt-4 max-w-2xl text-lg text-slate-300">{page.detail}</p>
      <div className="mt-6 flex flex-wrap gap-3">
        <Link className="rounded-full bg-cyan-200 px-5 py-3 font-semibold text-slate-950" href={href}>Analyze a trade</Link>
        <Link className="rounded-full border border-white/20 px-5 py-3 font-semibold" href={`${href}&mode=league`}>Use my league</Link>
      </div>
      {(page.sport === 'NHL' || page.sport === 'MLB') && <TradeSportDemo sport={page.sport} />}
      <nav className="mt-10" aria-label="Other fantasy sports">
        <ul className="flex flex-wrap gap-4">{tradeSportPages.filter((other) => other !== page).map((other) =>
          <li key={other.slug}><Link className="text-cyan-200 underline underline-offset-4" href={`/trade-evaluator/${other.slug}`}>{other.label}</Link></li>)}</ul>
      </nav>
    </div>
  </main>
}

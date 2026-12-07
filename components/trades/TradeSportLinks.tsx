import Link from 'next/link'
import { tradeSportPages } from '@/lib/trade-value/tradeSportPages'

const spanish = {
  hockey: 'Hockey', baseball: 'Béisbol', basketball: 'Baloncesto', soccer: 'Fútbol',
  'college-football': 'Fútbol americano universitario', 'college-basketball': 'Baloncesto universitario', football: 'Fútbol americano',
}

export function TradeSportLinks({ lang = 'en' }: { lang?: string }) {
  return <section className="af-lp-faq" aria-label={lang === 'es' ? 'Analizadores por deporte' : 'Trade analyzers by sport'}>
    <h2 className="af-lp-h2">{lang === 'es' ? '¿Aceptarías ese intercambio?' : 'Should you take that trade?'}</h2>
    <p>{lang === 'es' ? 'Compara los cambios para tu equipo.' : 'See who starts, what you gain, and how the deal fits your season.'}</p>
    <ul className="my-4 flex flex-wrap gap-3">
      {tradeSportPages.map(({ slug, label }) => <li key={slug}><Link className="underline underline-offset-4"
        href={`/trade-evaluator/${slug}`}>{lang === 'es' ? spanish[slug] : label}</Link></li>)}
    </ul>
    <Link className="font-semibold underline underline-offset-4" href="/trade-evaluator/hockey#example">
      {lang === 'es' ? 'Prueba un ejemplo de hockey' : 'Try an NHL example'}
    </Link>
  </section>
}

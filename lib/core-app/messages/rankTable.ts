import { countIn } from '@/lib/i18n/countText'
import { defineMessages } from '@/lib/i18n/messages'

/**
 * The shared pieces of every Rankings view: the table with its sort links and phone "More" toggle
 * (RankTable.tsx), the folded phone controls (PhoneFold.tsx) and the trend lines (TrendLine.tsx).
 */
const es = countIn('es')

export const rankTableMessages = defineMessages({
  en: {
    rank: 'Rank',
    more: 'More',
    sort: 'Sort',
    /** Read after the caption: "Overall — 12 rows". */
    rows: (count: number) => `${count} ${count === 1 ? 'row' : 'rows'}`,
    scrollAria: (caption: string, rows: number) => `${caption} — scroll to see all ${rows} rows`,
    sortAria: (column: string, sorted: 'ascending' | 'descending' | null) =>
      `${column}${sorted ? `, sorted ${sorted}` : ''}. Activate to sort.`,
    firstRows: (shown: number, rows: number) => `Showing the first ${shown} of ${rows} rows. Use the filters above to narrow the list.`,

    foldAria: 'Board options: ',

    asTable: 'Show as a table',
    point: 'Point',
    value: 'Value',
    notRecorded: 'Not recorded',
  },
  es: {
    rank: 'Puesto',
    more: 'Más',
    sort: 'Ordenar',
    rows: (count) => es(count, 'fila', 'filas'),
    scrollAria: (caption, rows) => `${caption}: desplázate para ver las ${rows} filas`,
    sortAria: (column, sorted) =>
      `${column}${sorted ? `, en orden ${sorted === 'ascending' ? 'ascendente' : 'descendente'}` : ''}. Actívalo para ordenar.`,
    firstRows: (shown, rows) => `Se muestran las primeras ${shown} de ${rows} filas. Usa los filtros de arriba para reducir la lista.`,

    foldAria: 'Opciones de la tabla: ',

    asTable: 'Ver como tabla',
    point: 'Momento',
    value: 'Valor',
    notRecorded: 'Sin registro',
  },
})

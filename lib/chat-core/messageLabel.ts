/**
 * The lines the app writes in place of a message in a list (`toMessagePreview`), in Spanish. GIF, Meme
 * and Video read the same in both.
 */
const LABEL_ES: Record<string, string> = {
  'Message deleted': 'Mensaje eliminado',
  Photo: 'Foto',
  Poll: 'Encuesta',
  'Pinned a message': 'Fijó un mensaje',
  'Commissioner announcement': 'Anuncio del comisionado',
  'Weekly outbreak report': 'Reporte semanal del brote',
  'Chimmy draft intel connected': 'Chimmy ya sigue tu draft',
  'Chimmy updated your Chimmy queue': 'Chimmy actualizó tu lista de Chimmy',
  "Chimmy says you're on the clock": 'Chimmy avisa que es tu turno',
  'Chimmy posted your draft recap': 'Chimmy publicó el resumen de tu draft',
}

/**
 * ⚠ PASS ONLY A LINE THE APP WROTE — `toMessagePreview(type, null, meta)`, with the body left out. A
 * person can type "Poll", and what a person wrote is never translated.
 */
export function messageLabelEs(label: string | null | undefined): string | null {
  return (label && LABEL_ES[label]) || null
}

import './player-availability-preview.css'

export const playerAvailabilityCopy = {
  en: {
    question: 'Is he playing?',
    promise: 'Check player status before your fantasy lineup locks.',
    example: 'Example player update',
    player: 'Theo Banks',
    status: 'Inactive',
    update: 'Ruled out at 11:40 AM',
  },
  es: {
    question: '¿Va a jugar?',
    promise: 'Consulta el estado de tus jugadores antes del partido.',
    example: 'Ejemplo de actualización',
    player: 'Theo Banks',
    status: 'Inactivo',
    update: 'Descartado a las 11:40 a. m.',
  },
}

export function PlayerAvailabilityPreview({ lang }: { lang: keyof typeof playerAvailabilityCopy }) {
  const copy = playerAvailabilityCopy[lang]

  return (
    <figure className="af-player-availability">
      <figcaption>{copy.example}</figcaption>
      <div className="af-player-availability-row">
        <span className="af-player-availability-avatar" aria-hidden="true">TB</span>
        <div className="af-player-availability-player">
          <strong>{copy.player}</strong>
          <span>{copy.update}</span>
        </div>
        <strong className="af-player-availability-status">{copy.status}</strong>
      </div>
    </figure>
  )
}

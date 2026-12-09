export function openTournamentHub(tournamentId: string) {
  // The directory, wizard and Hub have separate server data. Open a fresh document
  // after creation so a shell refresh cannot replace the post-save navigation.
  window.location.assign('/tournament-hub/' + encodeURIComponent(tournamentId))
}

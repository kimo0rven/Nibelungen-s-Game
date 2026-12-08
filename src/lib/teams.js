export const TEAMS = [
  { name: 'Prontera', color: '#f5c542' },
  { name: 'Geffen', color: '#c58bff' },
  { name: 'Payon', color: '#5fd38d' },
  { name: 'Morocc', color: '#ff8a4c' },
  { name: 'Juno', color: '#5ce1e6' },
  { name: 'Rachel', color: '#ff6b8b' },
]

export const teamOf = (i) => TEAMS[i] ?? TEAMS[0]

// Consistent ranking across Leaderboard, Podium, Play, and CSV exports.
export function sortPlayers(players) {
  return [...players].sort((a, b) => b.score - a.score || String(a.joined_at ?? '').localeCompare(String(b.joined_at ?? '')))
}

// Team score = average per member, so uneven teams stay fair.
export function teamStandings(players, count) {
  return Array.from({ length: count }, (_, i) => {
    const members = players.filter((p) => p.team === i)
    const total = members.reduce((s, p) => s + p.score, 0)
    return { index: i, ...teamOf(i), members: members.length, total, score: members.length ? Math.round(total / members.length) : 0 }
  }).sort((a, b) => b.score - a.score)
}

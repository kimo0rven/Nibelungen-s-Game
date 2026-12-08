import { JOB_CLASSES } from './classes'

export const QUESTION_TYPE_META = [
  { id: 'single', label: 'Single choice' },
  { id: 'multiple', label: 'Multiple choice' },
  { id: 'true_false', label: 'True / False' },
  { id: 'text', label: 'Type answer' },
  { id: 'number', label: 'Number' },
  { id: 'ordering', label: 'Put in order' },
  { id: 'matching', label: 'Match pairs' },
  { id: 'pin', label: 'Pin on image' },
]

export function computeDashboardStats({
  quizzes = [],
  questions = [],
  players = [],
  matches = [],
  totalMatches,
} = {}) {
  const liveQuizzes = quizzes.filter((q) => q.status === 'live' || q.status === 'lobby')
  const liveQuizIds = new Set(liveQuizzes.map((q) => q.id))

  // Per-quiz question counts, type breakdown, and MVP boss round count.
  const qCountByQuiz = new Map()
  const typeCounts = new Map()
  let mvpCount = 0
  for (const q of questions) {
    if (q.quiz_id) qCountByQuiz.set(q.quiz_id, (qCountByQuiz.get(q.quiz_id) ?? 0) + 1)
    if (q.type) typeCounts.set(q.type, (typeCounts.get(q.type) ?? 0) + 1)
    if (q.is_mvp) mvpCount += 1
  }

  const totalQuestions = questions.length
  const questionMix = {
    total: totalQuestions,
    mvpCount,
    types: QUESTION_TYPE_META.map((t) => {
      const count = typeCounts.get(t.id) ?? 0
      return {
        ...t,
        count,
        pct: totalQuestions ? Math.round((count / totalQuestions) * 100) : 0,
      }
    })
      .filter((t) => t.count > 0)
      .sort((a, b) => b.count - a.count),
  }

  // Per-quiz active player counts (used for live/lobby cards).
  const livePlayersByQuiz = new Map()
  let activeLivePlayers = 0
  for (const p of players) {
    if (!p.quiz_id) continue
    livePlayersByQuiz.set(p.quiz_id, (livePlayersByQuiz.get(p.quiz_id) ?? 0) + 1)
    if (liveQuizIds.has(p.quiz_id)) activeLivePlayers += 1
  }

  // Pre-game readiness: draft quizzes with 0 questions cannot open a lobby yet.
  const unfinishedDrafts = quizzes.filter(
    (q) => q.status === 'draft' && (qCountByQuiz.get(q.id) ?? 0) === 0,
  )

  // Hall of Champions (repeat Crown of the Chosen winners) & All-Time High Score.
  const champMap = new Map()
  let highScore = null
  let archivedAdventurers = 0

  // Job class picks & wins from archived match standings.
  const classMap = new Map(
    JOB_CLASSES.map((c) => [c.id, { ...c, picks: 0, wins: 0 }]),
  )
  let totalClassPicks = 0

  for (const m of matches) {
    const pCount = Number(m.player_count) || 0
    archivedAdventurers += pCount

    const winnerName = typeof m.winner_name === 'string' ? m.winner_name.trim() : ''
    const winnerScore = Number(m.winner_score) || 0
    if (winnerName) {
      const key = winnerName.toLowerCase()
      const existing = champMap.get(key)
      if (existing) {
        existing.wins += 1
        if (winnerScore > existing.bestScore) existing.bestScore = winnerScore
      } else {
        champMap.set(key, { name: winnerName, wins: 1, bestScore: winnerScore })
      }

      if (!highScore || winnerScore > highScore.score) {
        highScore = {
          name: winnerName,
          score: winnerScore,
          quizTitle: m.quiz_title || 'Untitled Quiz',
          playedAt: m.played_at || null,
        }
      }
    }

    const standings = Array.isArray(m.standings) ? m.standings : []
    standings.forEach((s, idx) => {
      if (!s || !s.job_class) return
      const entry = classMap.get(s.job_class)
      if (!entry) return
      entry.picks += 1
      totalClassPicks += 1
      if (s.rank === 1 || (s.rank == null && idx === 0)) {
        entry.wins += 1
      }
    })
  }

  const champions = [...champMap.values()]
    .sort((a, b) => b.wins - a.wins || b.bestScore - a.bestScore || a.name.localeCompare(b.name))
    .slice(0, 5)

  const classStats = [...classMap.values()]
    .map((c) => ({
      ...c,
      pickPct: totalClassPicks ? Math.round((c.picks / totalClassPicks) * 100) : 0,
      winRate: c.picks ? Math.round((c.wins / c.picks) * 100) : 0,
    }))
    .sort((a, b) => b.picks - a.picks || b.wins - a.wins)

  const matchCount = totalMatches ?? matches.length
  const totalAdventurers =
    matches.length > 0
      ? archivedAdventurers + activeLivePlayers
      : players.length
  const avgRoomSize = matches.length
    ? Math.round((archivedAdventurers / matches.length) * 10) / 10
    : 0

  return {
    liveQuizzes,
    qCountByQuiz,
    livePlayersByQuiz,
    unfinishedDrafts,
    champions,
    highScore,
    classStats,
    totalClassPicks,
    questionMix,
    lifetime: {
      quizCount: quizzes.length,
      liveCount: liveQuizzes.length,
      questionCount: totalQuestions,
      matchCount,
      totalAdventurers,
      avgRoomSize,
    },
  }
}

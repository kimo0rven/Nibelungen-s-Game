import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { friendlyError, supabase } from '../../lib/supabase'
import { buildSaveQuestions, parseImportedQuiz } from '../../lib/quizIO'
import { PODIUM_TITLES } from '../../lib/classes'
import { computeDashboardStats } from '../../lib/dashboardStats'
import ClassArt from '../../components/ClassArt'
import { StatusBadge } from './statusBadge'

export default function Dashboard() {
  const navigate = useNavigate()
  const [quizzes, setQuizzes] = useState(null)
  const [questions, setQuestions] = useState([])
  const [players, setPlayers] = useState([])
  const [matches, setMatches] = useState([])
  const [totalMatches, setTotalMatches] = useState(0)
  const [error, setError] = useState(null)
  const [importing, setImporting] = useState(false)
  const [copiedKey, setCopiedKey] = useState(null)
  const copyTimerRef = useRef(null)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const [{ data, error: qzErr }, hist] = await Promise.all([
        supabase.from('quizzes').select('*').order('created_at', { ascending: false }),
        supabase
          .from('match_history')
          .select('id, quiz_title, played_at, player_count, winner_name, winner_score, avg_score, standings', { count: 'exact' })
          .order('played_at', { ascending: false })
          .limit(200),
      ])
      if (cancelled) return
      if (qzErr) setError(friendlyError(qzErr))
      const list = data ?? []
      const ids = list.map((qz) => qz.id)
      setMatches(hist.data ?? [])
      setTotalMatches(hist.count ?? (hist.data?.length ?? 0))

      if (!ids.length) {
        setPlayers([])
        setQuestions([])
        setQuizzes(list)
        return
      }
      const [p, q] = await Promise.all([
        supabase.from('players').select('quiz_id').in('quiz_id', ids),
        supabase.from('questions').select('quiz_id, type, is_mvp').in('quiz_id', ids),
      ])
      if (cancelled) return
      setPlayers(p.data ?? [])
      setQuestions(q.data ?? [])
      setQuizzes(list)
    })()
    return () => {
      cancelled = true
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
    }
  }, [])

  const analytics = useMemo(
    () =>
      computeDashboardStats({
        quizzes: quizzes ?? [],
        questions,
        players,
        matches,
        totalMatches,
      }),
    [quizzes, questions, players, matches, totalMatches],
  )

  const copyLink = async (text, key) => {
    setError(null)
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text)
      } else {
        const ta = document.createElement('textarea')
        ta.value = text
        ta.style.position = 'fixed'
        ta.style.opacity = '0'
        document.body.appendChild(ta)
        ta.select()
        const ok = document.execCommand('copy')
        document.body.removeChild(ta)
        if (!ok) throw new Error('Copy failed')
      }
      setCopiedKey(key)
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
      copyTimerRef.current = setTimeout(() => setCopiedKey(null), 1600)
    } catch {
      setError(`Could not copy automatically. Link: ${text}`)
    }
  }

  const importQuiz = async (e) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    setError(null)
    setImporting(true)
    try {
      const imported = parseImportedQuiz(await f.text())
      const { data: newId, error: saveErr } = await supabase.rpc('save_quiz', {
        p_quiz_id: null,
        p_title: imported.title,
        p_description: imported.description,
        p_settings: imported.settings,
        p_questions: buildSaveQuestions(imported.questions),
      })
      if (saveErr) throw saveErr
      if (newId) navigate(`/admin/quizzes/${newId}/edit`)
      else navigate('/admin/quizzes')
    } catch (err) {
      setError(friendlyError(err))
    } finally {
      setImporting(false)
    }
  }

  if (!quizzes) return <p className="muted">Loading…</p>

  const {
    liveQuizzes,
    qCountByQuiz,
    livePlayersByQuiz,
    unfinishedDrafts,
    champions,
    highScore,
    classStats,
    totalClassPicks,
    questionMix,
    lifetime,
  } = analytics
  const origin = typeof window !== 'undefined' ? window.location.origin : ''

  return (
    <>
      <div className="row wrap dash-head">
        <h1>Dashboard</h1>
        <div className="actions dash-toolbar">
          <Link className="abtn primary" to="/admin/quizzes/new">+ New quiz</Link>
          <label className="abtn">
            {importing ? 'Importing…' : '⬆ Import JSON'}
            <input type="file" accept="application/json,.json" hidden disabled={importing} onChange={importQuiz} />
          </label>
          <Link className="abtn" to="/admin/history">📜 Match History</Link>
          <Link className="abtn" to="/admin/cards">🂠 Card Library</Link>
          <Link className="abtn" to="/admin/classes">⚔️ Job Classes</Link>
        </div>
      </div>

      {error && <p className="error-text">{error}</p>}

      <div className="stat-grid dash-stats">
        <Stat label="Quizzes" value={lifetime.quizCount} />
        <Stat label="Live / open now" value={lifetime.liveCount} accent />
        <Stat label="Questions" value={lifetime.questionCount} />
        <Stat label="Matches archived" value={lifetime.matchCount} />
        <Stat label="Total adventurers" value={lifetime.totalAdventurers} />
        <Stat label="Avg room size" value={lifetime.matchCount > 0 ? lifetime.avgRoomSize : '—'} />
      </div>

      {unfinishedDrafts.length > 0 && (
        <section>
          <div className="card dash-warn">
            <div className="dash-warn-head">
              <b>⚠ Pre-game readiness check</b>
              <span className="muted">
                {unfinishedDrafts.length} draft {unfinishedDrafts.length === 1 ? 'quiz has' : 'quizzes have'} 0 questions and can't open a lobby yet.
              </span>
            </div>
            <div className="dash-warn-list">
              {unfinishedDrafts.map((q) => (
                <div className="dash-warn-row" key={q.id}>
                  <span><b>{q.title}</b> <span className="muted">· 0 questions</span></span>
                  <Link className="abtn small primary" to={`/admin/quizzes/${q.id}/edit`}>Add questions</Link>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {liveQuizzes.length > 0 && (
        <section>
          <h2>Happening now</h2>
          {liveQuizzes.map((q) => {
            const pCount = livePlayersByQuiz.get(q.id) ?? 0
            const qTotal = qCountByQuiz.get(q.id) ?? 0
            const currentQ = Math.min(qTotal, (q.current_index ?? 0) + 1)
            const joinUrl = `${origin}/play/${q.join_code}`
            const watchUrl = `${origin}/watch/${q.join_code}`
            const allowSpectators = q.settings?.allow_spectators !== false
            return (
              <div className="card row wrap live-snap-card" key={q.id}>
                <div className="live-snap-info">
                  <div>
                    <b>{q.title}</b> <StatusBadge status={q.status} />
                  </div>
                  <div className="muted live-snap-meta">
                    <span>Code <code>{q.join_code}</code></span>
                    <span>· 👥 {pCount} {pCount === 1 ? 'player' : 'players'}</span>
                    {q.status === 'live' && qTotal > 0 && <span>· Q {currentQ}/{qTotal}</span>}
                    {q.status === 'lobby' && <span>· {qTotal} {qTotal === 1 ? 'question' : 'questions'} ready</span>}
                  </div>
                </div>
                <div className="actions">
                  <button
                    type="button"
                    className="abtn small"
                    onClick={() => copyLink(joinUrl, `join-${q.id}`)}
                  >
                    {copiedKey === `join-${q.id}` ? '✓ Join link copied' : 'Copy join link'}
                  </button>
                  {allowSpectators && (
                    <button
                      type="button"
                      className="abtn small"
                      onClick={() => copyLink(watchUrl, `watch-${q.id}`)}
                    >
                      {copiedKey === `watch-${q.id}` ? '✓ Big-screen copied' : 'Copy big-screen'}
                    </button>
                  )}
                  <Link className="abtn primary" to={`/admin/quizzes/${q.id}/host`}>Open host screen</Link>
                </div>
              </div>
            )
          })}
        </section>
      )}

      {(champions.length > 0 || highScore) && (
        <section>
          <div className="row">
            <h2>Hall of Champions</h2>
            <Link className="abtn small" to="/admin/history">Full history</Link>
          </div>
          <div className="card">
            {highScore && (
              <div className="high-score-banner">
                <span className="hs-trophy">🏆</span>
                <div>
                  <div className="hs-label">All-Time Single-Game High Score</div>
                  <div>
                    <b>{highScore.name}</b> — <span className="hs-pts">{highScore.score.toLocaleString()} pts</span>{' '}
                    <span className="muted">in {highScore.quizTitle}</span>
                  </div>
                </div>
              </div>
            )}
            {champions.length > 0 && (
              <ol className="champ-list">
                {champions.map((c, idx) => (
                  <li key={c.name.toLowerCase()}>
                    <span className="champ-rank">{['🥇', '🥈', '🥉'][idx] || `#${idx + 1}`}</span>
                    <span className="champ-name"><b>{c.name}</b></span>
                    <span className="champ-wins">
                      {c.wins}× {PODIUM_TITLES[0]}
                    </span>
                    <span className="muted champ-best">Best: {c.bestScore.toLocaleString()} pts</span>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </section>
      )}

      <section className="dash-grid-2">
        <div className="card">
          <div className="dash-card-head">
            <h2>Job Class Meta</h2>
            <div className="actions">
              {totalClassPicks > 0 && <span className="muted">{totalClassPicks} total picks</span>}
              <Link className="abtn small" to="/admin/classes">Class guide</Link>
            </div>
          </div>
          {totalClassPicks === 0 ? (
            <p className="muted">Play a match with Job Classes enabled to see which classes adventurers pick and win with most.</p>
          ) : (
            <div className="bar-list">
              {classStats.map((c) => (
                <div className="bar-row" key={c.id}>
                  <div className="bar-meta">
                    <span className="dash-cls-label"><ClassArt id={c.id} className="chip-class-art" /> <b>{c.name}</b></span>
                    <span className="muted">
                      {c.picks} {c.picks === 1 ? 'pick' : 'picks'} ({c.pickPct}%) · {c.wins} {c.wins === 1 ? 'win' : 'wins'}
                      {c.picks > 0 ? ` (${c.winRate}%)` : ''}
                    </span>
                  </div>
                  <div className="bar-track">
                    <div
                      className="bar-fill"
                      style={{ width: `${c.pickPct}%`, backgroundColor: c.color }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="card">
          <div className="dash-card-head">
            <h2>Quiz Content Mix</h2>
            {questionMix.mvpCount > 0 && (
              <span className="mvp-pill">👑 {questionMix.mvpCount} MVP {questionMix.mvpCount === 1 ? 'Boss' : 'Bosses'}</span>
            )}
          </div>
          {questionMix.total === 0 ? (
            <p className="muted">Add questions to your quizzes to see your question type mix and MVP Boss rounds.</p>
          ) : (
            <div className="bar-list">
              {questionMix.types.map((t) => (
                <div className="bar-row" key={t.id}>
                  <div className="bar-meta">
                    <span><b>{t.label}</b></span>
                    <span className="muted">{t.count} ({t.pct}%)</span>
                  </div>
                  <div className="bar-track">
                    <div className="bar-fill content-bar" style={{ width: `${t.pct}%` }} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      <section>
        <div className="row">
          <h2>Recent quizzes</h2>
          <Link className="abtn small" to="/admin/quizzes">View all ({quizzes.length})</Link>
        </div>
        {quizzes.length === 0 && <p className="muted">No quizzes yet — create your first one!</p>}
        {quizzes.slice(0, 5).map((q) => {
          const qCount = qCountByQuiz.get(q.id) ?? 0
          return (
            <div className="card row wrap" key={q.id}>
              <div>
                <b>{q.title}</b> <StatusBadge status={q.status} />
                {qCount === 0 ? (
                  <span className="badge-empty">⚠ 0 Qs</span>
                ) : (
                  <span className="muted dash-qcount"> · {qCount} {qCount === 1 ? 'Q' : 'Qs'}</span>
                )}
              </div>
              <div className="actions">
                <Link className="abtn" to={`/admin/quizzes/${q.id}/edit`}>Edit</Link>
                <Link className="abtn primary" to={`/admin/quizzes/${q.id}/host`}>Host</Link>
              </div>
            </div>
          )
        })}
      </section>

      {matches.length > 0 && (
        <section>
          <div className="row">
            <h2>Recent matches</h2>
            <Link className="abtn small" to="/admin/history">View all ({lifetime.matchCount})</Link>
          </div>
          {matches.slice(0, 5).map((m) => (
            <div className="card row wrap" key={m.id}>
              <div>
                <b>{m.quiz_title}</b>
                <div className="muted">
                  {m.player_count} {m.player_count === 1 ? 'player' : 'players'}
                  {m.winner_name ? ` · 🥇 ${m.winner_name} (${m.winner_score} pts)` : ''}
                </div>
              </div>
              <Link className="abtn small" to="/admin/history">Details</Link>
            </div>
          ))}
        </section>
      )}
    </>
  )
}

function Stat({ label, value, accent }) {
  return (
    <div className={`card stat ${accent ? 'accent' : ''}`}>
      <div className="stat-value">{value}</div>
      <div className="muted">{label}</div>
    </div>
  )
}

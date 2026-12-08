import { useEffect, useRef, useState } from 'react'
import { friendlyError, supabase } from '../../lib/supabase'
import { classOf, PODIUM_TITLES } from '../../lib/classes'
import { teamOf } from '../../lib/teams'

function formatDate(iso) {
  try {
    return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
  } catch {
    return iso
  }
}

export default function MatchHistory() {
  const [matches, setMatches] = useState(null)
  const [expanded, setExpanded] = useState(null)
  const [error, setError] = useState(null)
  const alive = useRef(true)

  const load = async () => {
    const { data, error: err } = await supabase
      .from('match_history')
      .select('*')
      .order('played_at', { ascending: false })
      .limit(50)
    if (!alive.current) return
    if (err) setError(friendlyError(err))
    else setMatches(data ?? [])
  }

  useEffect(() => {
    alive.current = true
    load()
    return () => {
      alive.current = false
    }
  }, [])

  const remove = async (m) => {
    if (!confirm(`Delete archived match "${m.quiz_title}"?`)) return
    setError(null)
    const { error: err } = await supabase.from('match_history').delete().eq('id', m.id)
    if (err) return setError(friendlyError(err))
    if (expanded === m.id) setExpanded(null)
    load()
  }

  const downloadCsv = (m) => {
    const esc = (v) => {
      const s = String(v ?? '')
      const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s
      return `"${safe.replace(/"/g, '""')}"`
    }
    const rows = [['Rank', 'Title', 'Player', 'Class', 'Score', 'Correct']]
    for (const s of m.standings ?? []) {
      rows.push([
        s.rank,
        PODIUM_TITLES[(s.rank ?? 99) - 1] ?? '',
        s.name,
        classOf(s.job_class)?.name ?? '',
        s.score,
        `${s.correct ?? 0}/${s.total ?? m.question_count}`,
      ])
    }
    const slug = String(m.quiz_title || 'match').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'match'
    const blob = new Blob([rows.map((r) => r.map(esc).join(',')).join('\n')], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${slug}-results.csv`
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  if (!matches) return <p className="muted">Loading…</p>

  return (
    <>
      <h1>Match History</h1>
      <p className="muted">Finished games are archived automatically so resetting or editing a quiz never erases past results.</p>
      {error && <p className="error-text">{error}</p>}
      {matches.length === 0 && <p className="muted">No completed matches archived yet.</p>}
      {matches.map((m) => {
        const open = expanded === m.id
        const aw = m.awards
        return (
          <div className="card history-card" key={m.id}>
            <div className="row wrap">
              <div>
                <b>{m.quiz_title}</b>
                <div className="muted">
                  {formatDate(m.played_at)} · {m.player_count} player{m.player_count === 1 ? '' : 's'} · {m.question_count} Qs · avg {m.avg_score} pts
                </div>
                {m.winner_name && (
                  <div className="history-winner">
                    🥇 <b>{m.winner_name}</b> <span className="muted">({PODIUM_TITLES[0]} · {m.winner_score} pts)</span>
                  </div>
                )}
              </div>
              <div className="actions">
                <button type="button" className="abtn" onClick={() => setExpanded(open ? null : m.id)}>
                  {open ? 'Hide details' : 'View standings'}
                </button>
                <button type="button" className="abtn" onClick={() => downloadCsv(m)}>⬇ CSV</button>
                <button type="button" className="abtn danger" onClick={() => remove(m)}>Delete</button>
              </div>
            </div>

            {open && (
              <div className="history-details">
                <table className="history-table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Player</th>
                      <th>Correct</th>
                      <th>Score</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(m.standings ?? []).map((s, i) => {
                      const cls = classOf(s.job_class)
                      const title = PODIUM_TITLES[i]
                      return (
                        <tr key={`${s.name}-${i}`}>
                          <td>{['🥇', '🥈', '🥉'][i] || `${s.rank}.`}</td>
                          <td>
                            {cls && <span title={cls.name}>{cls.icon} </span>}
                            <b>{s.name}</b>
                            {s.team != null && (
                              <span className="muted"> [{teamOf(s.team).name}]</span>
                            )}
                            {title && <span className="history-title"> · {title}</span>}
                          </td>
                          <td>{s.correct}/{s.total}</td>
                          <td><b>{s.score}</b></td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
                {aw && (aw.menace || aw.wanted || aw.iron_wall || aw.fastest) && (
                  <div className="history-awards muted">
                    {aw.menace && <span>🔥 Menace: <b>{aw.menace.name}</b> ({aw.menace.count})</span>}
                    {aw.wanted && <span>🎯 Most Wanted: <b>{aw.wanted.name}</b> ({aw.wanted.count})</span>}
                    {aw.iron_wall && <span>🛡 Iron Wall: <b>{aw.iron_wall.name}</b> ({aw.iron_wall.count})</span>}
                    {aw.fastest && <span>⚡ Fastest: <b>{aw.fastest.name}</b> ({aw.fastest.avg_s}s)</span>}
                  </div>
                )}
              </div>
            )}
          </div>
        )
      })}
    </>
  )
}

import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'

const list = (v) => (Array.isArray(v) ? v.join(', ') : v ?? '')

// Player-side recap shown after the quiz ends (data comes from the get_my_summary RPC).
export default function MySummary({ quizId }) {
  const [data, setData] = useState(undefined)

  useEffect(() => {
    let cancelled = false
    supabase.rpc('get_my_summary', { p_quiz: quizId }).then(({ data: d }) => {
      if (!cancelled) setData(d ?? null)
    })
    return () => {
      cancelled = true
    }
  }, [quizId])

  if (data === undefined) return <p className="blink">LOADING YOUR ADVENTURE…</p>
  if (!data) return null

  const rows = data.rows
  const ok = rows.filter((r) => r.is_correct).length
  const answered = rows.filter((r) => r.answered && !r.skipped)
  const avg = answered.length ? answered.reduce((s, r) => s + (r.elapsed_ms ?? 0), 0) / answered.length / 1000 : 0
  let run = 0
  let best = 0
  for (const r of rows) {
    if (r.is_correct) run += 1
    else if (!r.skipped && !(r.points > 0)) run = 0
    best = Math.max(best, run)
  }

  return (
    <section className="pixel-box summary">
      <h3>📜 Your Adventure</h3>
      <div className="sum-stats">
        <div><b>{ok}/{rows.length}</b><small>correct</small></div>
        <div><b>{rows.length ? Math.round((ok / rows.length) * 100) : 0}%</b><small>accuracy</small></div>
        <div><b>{best}</b><small>best streak</small></div>
        <div><b>{avg.toFixed(1)}s</b><small>avg answer time</small></div>
      </div>
      <ol className="report-list">
        {rows.map((r) => {
          const state = !r.answered ? 'none' : r.skipped ? 'skip' : r.is_correct ? 'ok' : r.points > 0 ? 'partial' : 'bad'
          return (
            <li key={r.idx} className={`report-row ${state}`}>
              <span className="report-mark">{{ ok: '✔', partial: '◐', bad: '✘', skip: '↷', none: '—' }[state]}</span>
              <span className="report-body">
                <b>Q{r.idx + 1}. {r.prompt}</b>
                <small>
                  {state === 'none' && 'No answer'}
                  {state === 'skip' && 'Skipped (Osiris)'}
                  {(state === 'ok' || state === 'partial' || state === 'bad') && `You: ${list(r.mine) || 'submitted'}`}
                  {(state === 'ok' || state === 'partial') && ` · +${r.points}`}
                </small>
                {state !== 'ok' && r.correct != null && <small>Answer: {list(r.correct)}</small>}
              </span>
            </li>
          )
        })}
      </ol>
    </section>
  )
}

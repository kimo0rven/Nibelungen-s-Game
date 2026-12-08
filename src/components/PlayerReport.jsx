import { useEffect } from 'react'

const CHOICE = ['single', 'multiple', 'true_false']

function describe(q, a) {
  const v = a.answer ?? {}
  if (a.skipped) return 'Skipped (Osiris)'
  if (CHOICE.includes(q.type)) {
    const byId = Object.fromEntries(q.options.map((o) => [o.id, o.text || '(image)']))
    return (v.selected ?? []).map((id) => byId[id] ?? '?').join(', ')
  }
  if (q.type === 'text') return v.text
  if (q.type === 'number') return String(v.number)
  if (q.type === 'ordering') {
    const byId = Object.fromEntries(q.options.map((o) => [o.id, o.text || '(item)']))
    return (v.order ?? []).map((id) => byId[id] ?? '?').join(' → ')
  }
  if (q.type === 'matching') {
    const rText = Object.fromEntries((q.extra ?? []).map((r) => [r.id, r.text]))
    return q.options.map((o) => `${o.text} → ${rText[v.pairs?.[o.id]] ?? '—'}`).join(', ')
  }
  if (q.type === 'pin') return 'Pin placed'
  return 'Submitted'
}

// Host-only breakdown of one player's results. The question in progress stays hidden until its reveal.
export default function PlayerReport({ player, questions, answers, quiz, onClose, onOverride = null }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const upTo = quiz.status === 'finished' ? Infinity : quiz.phase === 'reveal' ? quiz.current_index : quiz.current_index - 1
  const rows = [...questions].sort((a, b) => a.idx - b.idx).filter((q) => q.idx <= upTo)
  const mine = Object.fromEntries(answers.filter((a) => a.player_id === player.id).map((a) => [a.question_id, a]))
  const right = rows.filter((q) => mine[q.id]?.is_correct).length

  return (
    <div className="lib-overlay" onClick={onClose}>
      <div className="lib-modal report" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <button className="lib-close" onClick={onClose} aria-label="Close">✕</button>
        <h2>{player.name}</h2>
        <p className="muted">
          {right} / {rows.length} correct · {player.score} pts
          {player.violations > 0 && <span className="lb-flag"> · ⚠ {player.violations} anti-cheat flag{player.violations === 1 ? '' : 's'}</span>}
        </p>
        {rows.length === 0 && <p className="muted">No questions revealed yet.</p>}
        <ol className="report-list">
          {rows.map((q) => {
            const a = mine[q.id]
            const partial = Boolean(a && !a.skipped && !a.is_correct && (a.points ?? 0) > 0)
            const state = !a ? 'none' : a.skipped ? 'skip' : a.is_correct ? 'ok' : partial ? 'partial' : 'bad'
            return (
              <li key={q.id} className={`report-row ${state}`}>
                <span className="report-mark">{{ ok: '✔', partial: '◐', bad: '✘', skip: '↷', none: '—' }[state]}</span>
                <span className="report-body">
                  <b>Q{q.idx + 1}. {q.prompt}</b>
                  <small>
                    {a
                      ? `${describe(q, a)} · ${((a.elapsed_ms ?? 0) / 1000).toFixed(1)}s${
                          a.is_correct || partial ? ` · +${a.points}${a.bonus ? ` (+${a.bonus} streak)` : ''}` : ''
                        }`
                      : 'No answer'}
                  </small>
                </span>
                {onOverride && a && !a.skipped && (
                  <button
                    type="button"
                    className={`abtn small override-btn ${a.is_correct ? 'danger' : 'primary'}`}
                    onClick={() => onOverride(a, !a.is_correct)}
                  >
                    {a.is_correct ? 'Mark wrong' : '✔ Mark right'}
                  </button>
                )}
              </li>
            )
          })}
        </ol>
      </div>
    </div>
  )
}

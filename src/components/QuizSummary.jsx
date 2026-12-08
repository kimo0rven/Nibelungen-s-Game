import { sortPlayers } from '../lib/teams'

const pct = (n, d) => (d ? Math.round((n / d) * 100) : 0)

function QRow({ r }) {
  return (
    <li>
      <span>Q{r.q.idx + 1}. {r.q.prompt}</span>
      <b>{r.rate}%</b>
    </li>
  )
}

// Host-only end-of-quiz recap computed from the answers the host can already read.
export default function QuizSummary({ players, questions, answers }) {
  const qs = [...questions].sort((a, b) => a.idx - b.idx)
  const graded = answers.filter((a) => !a.skipped)

  const perQ = qs.map((q) => {
    const a = graded.filter((x) => x.question_id === q.id)
    const ok = a.filter((x) => x.is_correct)
    return {
      q,
      answered: a.length,
      rate: pct(ok.length, a.length),
      avg: a.length ? a.reduce((s, x) => s + x.elapsed_ms, 0) / a.length / 1000 : 0,
    }
  })
  const ranked = perQ.filter((r) => r.answered > 0).sort((a, b) => a.rate - b.rate)
  const hardest = ranked.slice(0, 3)
  const easiest = [...ranked].reverse().slice(0, 3)

  const perP = players.map((p) => {
    const allMine = answers.filter((a) => a.player_id === p.id)
    const mine = allMine.filter((a) => !a.skipped)
    const ok = mine.filter((a) => a.is_correct)
    const byQ = Object.fromEntries(allMine.map((a) => [a.question_id, a]))
    let run = 0
    let best = 0
    for (const q of qs) {
      const a = byQ[q.id]
      if (a?.is_correct) run += 1
      else if (!a?.skipped && !((a?.points ?? 0) > 0)) run = 0
      best = Math.max(best, run)
    }
    return {
      p,
      ok: ok.length,
      rate: pct(ok.length, qs.length),
      best,
      fast: ok.length ? ok.reduce((s, a) => s + a.elapsed_ms, 0) / ok.length / 1000 : null,
    }
  })

  const totalAnswers = graded.length
  const totalOk = graded.filter((a) => a.is_correct).length
  const avgScore = players.length ? Math.round(players.reduce((s, p) => s + p.score, 0) / players.length) : 0
  const streak = [...perP].sort((a, b) => b.best - a.best)[0]
  const fastest = perP.filter((x) => x.fast != null).sort((a, b) => a.fast - b.fast)[0]
  const sharp = [...perP].sort((a, b) => b.rate - a.rate)[0]

  const csv = () => {
    // Prefix leading formula characters to prevent spreadsheet formula injection.
    const esc = (v) => {
      const s = String(v ?? '')
      const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s
      return `"${safe.replace(/"/g, '""')}"`
    }
    const perPById = new Map(perP.map((x) => [x.p.id, x]))
    const rows = [['Rank', 'Player', 'Score', 'Correct', 'Accuracy %', 'Best streak']]
    sortPlayers(players).forEach((p, i) => {
      const x = perPById.get(p.id)
      rows.push([i + 1, p.name, p.score, `${x.ok}/${qs.length}`, x.rate, x.best])
    })
    const blob = new Blob([rows.map((r) => r.map(esc).join(',')).join('\n')], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'quiz-results.csv'
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  return (
    <section className="pixel-box summary">
      <h3>📜 Adventure Summary</h3>
      <div className="sum-stats">
        <div><b>{players.length}</b><small>players</small></div>
        <div><b>{qs.length}</b><small>questions</small></div>
        <div><b>{pct(totalOk, totalAnswers)}%</b><small>overall accuracy</small></div>
        <div><b>{avgScore}</b><small>avg score</small></div>
      </div>

      {players.length > 0 && (
        <ul className="sum-awards">
          {sharp && <li>🎯 <b>Sharpest:</b> {sharp.p.name} ({sharp.rate}% correct)</li>}
          {fastest && <li>⚡ <b>Fastest correct:</b> {fastest.p.name} (avg {fastest.fast.toFixed(1)}s)</li>}
          {streak && streak.best >= 2 && <li>🔥 <b>Longest streak:</b> {streak.p.name} ({streak.best} in a row)</li>}
        </ul>
      )}

      {ranked.length > 0 && (
        <div className="sum-cols">
          <div>
            <h4>Hardest questions</h4>
            <ol>{hardest.map((r) => <QRow key={r.q.id} r={r} />)}</ol>
          </div>
          <div>
            <h4>Easiest questions</h4>
            <ol>{easiest.map((r) => <QRow key={r.q.id} r={r} />)}</ol>
          </div>
        </div>
      )}

      <h4>All questions</h4>
      <ol className="sum-q">
        {perQ.map((r) => (
          <li key={r.q.id}>
            <span>Q{r.q.idx + 1}. {r.q.prompt}</span>
            <div className="sum-bar" title={`${r.rate}% correct`}><div style={{ width: `${r.rate}%` }} /></div>
            <small>{r.rate}% · {r.avg.toFixed(1)}s avg</small>
          </li>
        ))}
      </ol>

      <button className="btn ghost" onClick={csv}>⬇ DOWNLOAD RESULTS (CSV)</button>
    </section>
  )
}

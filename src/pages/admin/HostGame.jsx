import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router'
import { supabase, friendlyError } from '../../lib/supabase'
import { useLiveQuiz } from '../../lib/useLiveQuiz'
import { sfx, soundStore, startMusic, stopMusic } from '../../lib/sound'
import { teamOf } from '../../lib/teams'
import { classOf, JOB_CLASSES } from '../../lib/classes'
import ClassArt from '../../components/ClassArt'
import Leaderboard from '../../components/Leaderboard'
import QuestionBoard from '../../components/QuestionBoard'
import Timer from '../../components/Timer'
import MuteButton from '../../components/MuteButton'
import Podium from '../../components/Podium'
import PlayerReport from '../../components/PlayerReport'
import QuizSummary from '../../components/QuizSummary'
import QuizAwards from '../../components/QuizAwards'
import BattleLog from '../../components/BattleLog'
import MvpBanner from '../../components/MvpBanner'
import CardCast from '../../components/CardCast'
import { StatusBadge } from './statusBadge'

export default function HostGame() {
  const { id } = useParams()
  const { quiz, quizLoaded, players, questions, answers, offset, error } = useLiveQuiz(id, { isHost: true })
  const [answerKey, setAnswerKey] = useState(null)
  const [actionError, setActionError] = useState(null)
  const [copied, setCopied] = useState(false)
  const [cast, setCast] = useState(null)
  const [reportId, setReportId] = useState(null)
  const [timerExpiredFor, setTimerExpiredFor] = useState(null)
  const [flagAlert, setFlagAlert] = useState(null)
  const [battleLog, setBattleLog] = useState([])
  const [bans, setBans] = useState([])
  const [announceText, setAnnounceText] = useState('')
  const [announcing, setAnnouncing] = useState(false)
  const playersRef = useRef([])
  const revealTokenRef = useRef(0)
  const prevViolationsRef = useRef(null)
  useEffect(() => {
    playersRef.current = players
    const prev = prevViolationsRef.current
    if (prev === null) {
      if (players.length > 0) prevViolationsRef.current = new Map(players.map((p) => [p.id, p.violations ?? 0]))
      return
    }
    const flagged = []
    for (const p of players) {
      const oldCount = prev.get(p.id) ?? 0
      const newCount = p.violations ?? 0
      if (newCount > oldCount) flagged.push({ name: p.name, total: newCount })
    }
    prevViolationsRef.current = new Map(players.map((p) => [p.id, p.violations ?? 0]))
    if (flagged.length > 0) {
      const last = flagged.at(-1)
      setFlagAlert({
        key: Date.now(),
        text: `${last.name} triggered an anti-cheat flag (${last.total} total)`,
      })
      sfx.tick()
    }
  }, [players])

  useEffect(() => {
    if (!flagAlert) return
    const t = setTimeout(() => setFlagAlert(null), 6000)
    return () => clearTimeout(t)
  }, [flagAlert])
  const closeReport = useCallback(() => setReportId(null), [])
  const cardsOn = quiz?.settings?.cards !== false
  const classesOn = Boolean(quiz?.settings?.classes)

  const status = quiz?.status
  const phase = quiz?.phase
  const q = quiz && questions.find((x) => x.idx === quiz.current_index)
  const qid = q?.id
  const paused = Boolean(quiz?.paused_at)

  // Cancel any in-flight auto-reveal retry loop whenever the question, phase, pause state, or mount changes.
  useEffect(() => {
    const ref = revealTokenRef
    ref.current += 1
    return () => {
      ref.current += 1
    }
  }, [qid, phase, status, paused])

  const act = useCallback(
    async (action) => {
      setActionError(null)
      const { error: e } = await supabase.rpc('host_advance', { p_quiz: id, p_action: action })
      if (e) setActionError(friendlyError(e))
    },
    [id],
  )

  useEffect(() => {
    if (status === 'lobby' || status === 'live') startMusic()
    else stopMusic()
    return stopMusic
  }, [status])

  useEffect(() => {
    if (status === 'live') sfx.start()
    if (status === 'finished') sfx.fanfare()
  }, [status])

  useEffect(() => {
    if (phase !== 'reveal' || status !== 'live') return
    let cancelled = false
    supabase.rpc('get_reveal', { p_quiz: id }).then(({ data }) => {
      if (cancelled) return
      setAnswerKey(data)
      sfx.reveal()
    })
    return () => {
      cancelled = true
      setAnswerKey(null)
    }
  }, [phase, status, qid, id])

  // Show every card play to the room (the host can read all card_effects of their quiz).
  useEffect(() => {
    setBattleLog([])
  }, [qid, status])

  useEffect(() => {
    if ((!cardsOn && !classesOn) || status !== 'live') return
    const ch = supabase
      .channel(`host-fx-${id}`)
      .on('postgres_changes', { schema: 'public', event: 'INSERT', table: 'card_effects', filter: `quiz_id=eq.${id}` }, (p) => {
        const e = p.new
        const name = (pid) => playersRef.current.find((x) => x.id === pid)?.name ?? '???'
        const reflectedBy = e.data?.reflected_by ?? null
        const entry = {
          id: e.id,
          key: e.id,
          kind: e.kind,
          mode: 'public',
          from: name(e.source_player_id),
          target: reflectedBy ?? name(e.target_player_id),
          reflected_by: reflectedBy,
          blocked: e.blocked,
          blocked_by: e.data?.blocked_by ?? null,
          guardian: e.data?.guardian ?? null,
          label: e.data?.label ?? null,
          self: e.source_player_id === e.target_player_id && !reflectedBy,
        }
        if (!String(e.kind || '').startsWith('class_')) setCast(entry)
        setBattleLog((prev) => [...prev.filter((x) => x.id !== entry.id).slice(-7), entry])
        sfx.reveal()
      })
      .subscribe()
    return () => {
      supabase.removeChannel(ch)
    }
  }, [cardsOn, classesOn, status, id])

  const qAnswers = q ? answers.filter((a) => a.question_id === q.id) : []
  const allAnswered = status === 'live' && phase === 'question' && players.length > 0 && qAnswers.length >= players.length
  const autoRevealAll = Boolean(quiz?.settings?.auto_reveal_all)

  // Auto-reveal early once 100% of players have submitted if the setting is enabled.
  useEffect(() => {
    if (!autoRevealAll || !allAnswered || paused) return
    const t = setTimeout(() => act('reveal'), 1200)
    return () => clearTimeout(t)
  }, [autoRevealAll, allAnswered, paused, qid, act])

  // Answers and scores are revealed only once the timer has run out (the server enforces this too).
  const revealAfterTimer = useCallback(async () => {
    setTimerExpiredFor(qid)
    const token = revealTokenRef.current
    let lastErr = null
    for (let i = 0; i < 6; i++) {
      await new Promise((r) => setTimeout(r, i === 0 ? 1100 : 600))
      if (revealTokenRef.current !== token) return
      const { error: e } = await supabase.rpc('host_advance', { p_quiz: id, p_action: 'reveal' })
      if (revealTokenRef.current !== token) return
      if (!e) return
      lastErr = e
      if (e.message === 'paused' || e.message === 'forbidden') break
    }
    if (lastErr && revealTokenRef.current === token) {
      setActionError(`${friendlyError(lastErr)} Use "Reveal now" to retry.`)
    }
  }, [id, qid])

  const loadBans = useCallback(async () => {
    const { data } = await supabase.from('bans').select('*').eq('quiz_id', id)
    if (data) setBans(data)
  }, [id])

  useEffect(() => {
    if (status === 'lobby' || status === 'live') loadBans()
  }, [status, loadBans])

  const kick = async (p, ban) => {
    if (!confirm(`${ban ? 'Ban' : 'Remove'} ${p.name}?`)) return
    const { error: e } = await supabase.rpc('kick_player', { p_quiz: id, p_player: p.id, p_ban: ban })
    if (e) setActionError(friendlyError(e))
    else if (ban) loadBans()
  }

  const unban = async (b) => {
    setActionError(null)
    const { error: e } = await supabase.rpc('unban_player', { p_quiz: id, p_ban: b.id })
    if (e) setActionError(friendlyError(e))
    else loadBans()
  }

  const cycleTeam = async (p, teamCount) => {
    if (!teamCount) return
    setActionError(null)
    const nextTeam = ((p.team ?? -1) + 1) % teamCount
    const { error: e } = await supabase.rpc('set_player_team', { p_quiz: id, p_player: p.id, p_team: nextTeam })
    if (e) setActionError(friendlyError(e))
    else sfx.select()
  }

  const sendAnnouncement = async (msg) => {
    setAnnouncing(true)
    setActionError(null)
    const { error: e } = await supabase.rpc('broadcast_announcement', { p_quiz: id, p_message: msg })
    setAnnouncing(false)
    if (e) return setActionError(friendlyError(e))
    if (msg.trim()) {
      sfx.select()
      setAnnounceText('')
    }
  }

  const overrideAnswer = useCallback(
    async (answer, nextCorrect) => {
      setActionError(null)
      const { error: e } = await supabase.rpc('override_answer', {
        p_quiz: id,
        p_answer: answer.id,
        p_correct: nextCorrect,
      })
      if (e) setActionError(friendlyError(e))
      else sfx.select()
    },
    [id],
  )

  const autoAdvance = Boolean(quiz?.settings?.auto_advance)
  const revealSeconds = quiz?.settings?.reveal_seconds || 6
  useEffect(() => {
    if (!autoAdvance || status !== 'live' || phase !== 'reveal' || paused) return
    const t = setTimeout(() => act('next'), revealSeconds * 1000)
    return () => clearTimeout(t)
  }, [autoAdvance, status, phase, paused, revealSeconds, qid, act])

  // Host keyboard shortcuts: Space = Pause/Resume, Enter/ArrowRight = Reveal Early / Next, M = Mute.
  useEffect(() => {
    if (status !== 'live' || reportId) return
    const onKey = (e) => {
      const tag = e.target?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (e.code === 'Space') {
        if (phase === 'question' || (phase === 'reveal' && autoAdvance)) {
          e.preventDefault()
          act(paused ? 'resume' : 'pause')
        }
      } else if (e.key === 'ArrowRight' || e.key === 'Enter') {
        if (phase === 'reveal') {
          e.preventDefault()
          act('next')
        } else if (phase === 'question' && !paused && (allAnswered || timerExpiredFor === qid)) {
          e.preventDefault()
          act('reveal')
        }
      } else if (e.key.toLowerCase() === 'm') {
        e.preventDefault()
        soundStore.toggle()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [status, phase, paused, autoAdvance, allAnswered, timerExpiredFor, qid, reportId, act])

  if (error) return <p className="error-text">{error.message}</p>
  if (!quizLoaded) return <p className="muted">Loading…</p>
  if (!quiz)
    return (
      <div className="card">
        <p className="error-text">Quiz not found.</p>
        <Link className="abtn" to="/admin/quizzes">Back to quizzes</Link>
      </div>
    )

  const copyText = async (text, which) => {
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
      sfx.select()
      setCopied(which)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      setActionError(`Could not copy automatically. Link: ${text}`)
    }
  }

  const joinUrl = `${window.location.origin}/play/${quiz.join_code}`
  const copy = () => copyText(joinUrl, true)

  const watchUrl = `${window.location.origin}/watch/${quiz.join_code}`
  const copyWatch = () => copyText(watchUrl, 'watch')
  const teamCount = quiz.settings?.team_mode ? quiz.settings.team_count || 2 : 0
  const showStreaks = quiz.settings?.streaks !== false

  const lastQuestion = quiz.current_index + 1 >= quiz.question_count
  const isFinale = Boolean(quiz.settings?.finale_double && quiz.question_count > 1 && lastQuestion)

  return (
    <div className="host-screen game-page">
      {flagAlert && (
        <div key={flagAlert.key} className="cheat-warning pop-in" role="alert" onClick={() => setFlagAlert(null)}>
          ⚠ {flagAlert.text} <span className="muted">(tap to dismiss)</span>
        </div>
      )}
      <CardCast cast={cast} onDone={() => setCast(null)} />
      <header className="host-bar">
        <div>
          <b>{quiz.title}</b> <StatusBadge status={status} />
        </div>
        <div className="actions">
          <MuteButton />
          <Link className="abtn" to="/admin/quizzes">Exit</Link>
        </div>
      </header>
      {actionError && <p className="error-text">{actionError}</p>}

      {(status === 'lobby' || status === 'live') && (
        <form
          className="announce-bar"
          onSubmit={(e) => {
            e.preventDefault()
            if (announceText.trim()) sendAnnouncement(announceText)
          }}
        >
          <input
            className="input announce-input"
            maxLength={160}
            placeholder="📢 Broadcast an announcement to all players & big-screen…"
            value={announceText}
            onChange={(e) => setAnnounceText(e.target.value)}
          />
          <button className="btn small" disabled={announcing || !announceText.trim()}>SEND</button>
          {quiz.announcement?.text && (
            <button type="button" className="btn small ghost" onClick={() => sendAnnouncement('')}>
              CLEAR BANNER
            </button>
          )}
        </form>
      )}
      {quiz.announcement?.text && (status === 'lobby' || status === 'live') && (
        <div className="host-announcement">📢 LIVE BANNER: {quiz.announcement.text}</div>
      )}

      {(status === 'draft' || status === 'lobby') && (
        <div className="stage">
          <div className="stage-main">
            <div className="pixel-box lobby pop-in">
              {status === 'draft' ? (
                <>
                  <h2>Ready to host?</h2>
                  <p>Open the lobby so players can join with the code.</p>
                  <div className="actions center">
                    <button className="btn big" onClick={() => act('open')}>OPEN LOBBY</button>
                    <Link className="btn ghost" to={`/admin/quizzes/${id}/edit`}>EDIT QUIZ</Link>
                  </div>
                </>
              ) : (
                <>
                  <p>JOIN AT <b>{window.location.host}</b> WITH CODE</p>
                  <div className="join-code glitch">{quiz.join_code}</div>
                  <button className="btn" onClick={copy}>{copied === true ? 'COPIED!' : 'COPY LINK'}</button>
                  {quiz.settings?.allow_spectators !== false && (
                    <button className="btn ghost" onClick={copyWatch}>{copied === 'watch' ? 'COPIED!' : 'COPY BIG-SCREEN LINK'}</button>
                  )}
                  {classesOn && players.length > 0 && (() => {
                    const counts = JOB_CLASSES
                      .map((c) => ({ ...c, n: players.filter((p) => p.job_class === c.id).length }))
                      .filter((c) => c.n > 0)
                    return counts.length > 0 ? (
                      <div className="party-comp" title="Party class distribution">
                        {counts.map((c) => (
                          <span key={c.id} className="party-pill" style={{ borderColor: c.color, color: c.color }}>
                            <ClassArt id={c.id} className="party-art" /> {c.name} ×{c.n}
                          </span>
                        ))}
                      </div>
                    ) : null
                  })()}
                  <div className="chips">
                    {players.map((p) => {
                      const pc = classOf(p.job_class)
                      return (
                      <span key={p.id} className="chip pop-in">
                        {pc && <ClassArt id={pc.id} className="chip-class-art" />}
                        {p.name}
                        {teamCount > 0 && (
                          <button
                            type="button"
                            className="chip-team"
                            style={{ background: teamOf(p.team ?? 0).color }}
                            title="Click to switch team"
                            onClick={() => cycleTeam(p, teamCount)}
                          >
                            {teamOf(p.team ?? 0).name}
                          </button>
                        )}
                        <button className="chip-x" onClick={() => kick(p, false)} aria-label={`Remove ${p.name}`}>✕</button>
                        <button className="chip-x" onClick={() => kick(p, true)} aria-label={`Ban ${p.name}`}>🚫</button>
                      </span>
                      )
                    })}
                  </div>
                  {teamCount > 0 && players.length > 0 && (
                    <p className="muted tip-sm">Tip: Click any player’s team tag to move them to another team.</p>
                  )}
                  {bans.length > 0 && (
                    <div className="ban-box">
                      <b>🚫 Banned ({bans.length}):</b>
                      <div className="chips">
                        {bans.map((b) => (
                          <span key={b.id} className="chip ban-chip">
                            {b.name_lower}
                            <button type="button" className="chip-x" onClick={() => unban(b)} title="Unban player">Unban</button>
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                  <p className="blink">{players.length} PLAYER{players.length === 1 ? '' : 'S'} WAITING</p>
                  <div className="actions center">
                    <button className="btn big" disabled={players.length === 0} onClick={() => act('start')}>START ▶</button>
                    <button className="btn ghost" onClick={() => confirm('Close lobby and remove players?') && act('close')}>CLOSE LOBBY</button>
                  </div>
                </>
              )}
            </div>
          </div>
          {status === 'lobby' && <Leaderboard players={players} showFlags teamCount={teamCount} onKick={kick} />}
        </div>
      )}

      {status === 'live' && (
        <div className="stage">
          <div className="stage-main">
            {q ? (
              <>
                <div className="progress">
                  Q {quiz.current_index + 1} / {quiz.question_count} · {qAnswers.length}/{players.length} answered
                  {q.is_mvp && <span className="mvp-pill">👑 MVP BOSS</span>}
                  {isFinale && <span className="finale-badge">⚡ FINALE ×2 PTS</span>}
                </div>
                {q.is_mvp && <MvpBanner phase={phase} mvpResult={answerKey?.mvp} playerCount={players.length} answeredCount={qAnswers.length} />}
                {autoAdvance && phase === 'reveal' && !paused ? (
                  <div key={`reveal-${q.id}`} className="timer">
                    <div className="timer-bar"><div className="timer-fill countdown-fill" style={{ animationDuration: `${revealSeconds}s` }} /></div>
                    <span className="timer-num">▶</span>
                  </div>
                ) : (
                <Timer
                  key={`timer-${q.id}`}
                  startedAt={quiz.question_started_at}
                  limit={q.time_limit}
                  offset={offset}
                  running={phase === 'question'}
                  pausedAt={quiz.paused_at}
                  onExpire={revealAfterTimer}
                />
                )}
                <QuestionBoard key={`board-${q.id}`} question={q} phase={phase} answerKey={answerKey} myAnswer={null} onSubmit={null}>
                  {phase === 'reveal' && <Distribution q={q} answers={qAnswers} players={players} onOverride={overrideAnswer} />}
                </QuestionBoard>
                {paused && <p className="pause-banner blink">⏸ PAUSED</p>}
                <div className="actions center">
                  {phase === 'question' ? (
                    <>
                      <p className="blink">{allAnswered ? 'EVERYONE ANSWERED!' : 'ANSWER REVEALED WHEN THE TIMER ENDS…'}</p>
                      {(allAnswered || timerExpiredFor === q.id) && !paused && (
                        <button className="btn big" onClick={() => act('reveal')}>
                          {allAnswered ? '⚡ REVEAL EARLY' : 'REVEAL NOW'}
                        </button>
                      )}
                      <button className="btn ghost" onClick={() => act(paused ? 'resume' : 'pause')}>
                        {paused ? '▶ RESUME' : '⏸ PAUSE'}
                      </button>
                    </>
                  ) : (
                    <>
                      <button className="btn big" onClick={() => act('next')}>{lastQuestion ? 'FINISH' : 'NEXT ▶'}</button>
                      {autoAdvance && (
                        <button className="btn ghost" onClick={() => act(paused ? 'resume' : 'pause')}>
                          {paused ? '▶ RESUME AUTO-NEXT' : '⏸ PAUSE AUTO-NEXT'}
                        </button>
                      )}
                    </>
                  )}
                  <button className="btn ghost" onClick={() => confirm('End the quiz now?') && act('finish')}>END QUIZ</button>
                </div>
                <p className="muted shortcut-hint">Shortcuts: [Space] Pause/Resume · [→ / Enter] Reveal Early / Next · [M] Mute</p>
              </>
            ) : (
              <p className="blink">LOADING…</p>
            )}
          </div>
          <div className="side-col">
            <Leaderboard players={players} showFlags teamCount={teamCount} showStreaks={showStreaks} onKick={kick} onSelect={(p) => setReportId(p.id)} />
            {cardsOn && <BattleLog entries={battleLog} />}
            {bans.length > 0 && (
              <div className="pixel-box ban-panel">
                <div className="battle-log-head">🚫 BANNED ({bans.length})</div>
                <div className="chips">
                  {bans.map((b) => (
                    <span key={b.id} className="chip ban-chip">
                      {b.name_lower}
                      <button type="button" className="chip-x" onClick={() => unban(b)}>Unban</button>
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {status === 'finished' && (
        <div className="stage">
          <div className="stage-main">
            <h2 className="logo small glitch">ADVENTURE COMPLETE</h2>
            <Podium players={players} />
            <QuizAwards quizId={id} />
            <div className="actions center">
              <button className="btn big" onClick={() => act('reset')}>PLAY AGAIN (RESET)</button>
              <Link className="btn ghost" to="/admin/quizzes">BACK TO QUIZZES</Link>
            </div>
            <QuizSummary players={players} questions={questions} answers={answers} />
          </div>
          <Leaderboard players={players} showFlags teamCount={teamCount} showStreaks={showStreaks} onSelect={(p) => setReportId(p.id)} />
        </div>
      )}

      {reportId && players.find((p) => p.id === reportId) && (
        <PlayerReport
          player={players.find((p) => p.id === reportId)}
          questions={questions}
          answers={answers}
          quiz={quiz}
          onClose={closeReport}
          onOverride={overrideAnswer}
        />
      )}
    </div>
  )
}

function Distribution({ q, answers, players, onOverride }) {
  if (!['single', 'multiple', 'true_false'].includes(q.type)) {
    const ok = answers.filter((a) => a.is_correct).length
    const partial = answers.filter((a) => !a.is_correct && !a.skipped && (a.points ?? 0) > 0).length
    const byPlayer = Object.fromEntries((players ?? []).map((p) => [p.id, p.name]))
    const reviewable = (q.type === 'text' || q.type === 'number') ? answers.filter((a) => !a.skipped) : []
    return (
      <div className="dist-wrap">
        <p className="you-said">
          {ok} of {answers.length} answered correctly{partial > 0 ? ` · ${partial} partial` : ''}
        </p>
        {reviewable.length > 0 && onOverride && (
          <div className="override-list">
            {reviewable.map((a) => (
              <div key={a.id} className={`override-row ${a.is_correct ? 'ok' : 'bad'}`}>
                <span>
                  <b>{byPlayer[a.player_id] ?? 'Player'}:</b> {q.type === 'text' ? a.answer?.text : String(a.answer?.number ?? '')}
                </span>
                <button
                  type="button"
                  className={`abtn small ${a.is_correct ? 'danger' : 'primary'}`}
                  onClick={() => onOverride(a, !a.is_correct)}
                >
                  {a.is_correct ? 'Mark wrong' : '✔ Mark right'}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    )
  }
  const count = (o) => answers.filter((a) => a.answer.selected?.includes(o.id)).length
  const max = Math.max(1, ...q.options.map(count))
  return (
    <div className="dist">
      {q.options.map((o, i) => (
        <div key={o.id} className="dist-col">
          <span>{count(o)}</span>
          <div className={`dist-bar c${i % 6}`} style={{ '--h': `${(count(o) / max) * 80 + 4}px` }} />
        </div>
      ))}
    </div>
  )
}

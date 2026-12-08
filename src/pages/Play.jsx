import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router'
import { sortPlayers, teamOf } from '../lib/teams'
import { classOf, effectivePerk, effectiveUltimateDesc, enabledClassesFor, PODIUM_TITLES } from '../lib/classes'
import { CARDS, STATUS } from '../lib/cards'
import ClassArt from '../components/ClassArt'
import CardHand from '../components/CardHand'
import CardCast from '../components/CardCast'
import MvpBanner from '../components/MvpBanner'
import QuizAwards from '../components/QuizAwards'
import { friendlyError, supabase } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'
import { useLiveQuiz } from '../lib/useLiveQuiz'
import { sfx, startMusic, stopMusic } from '../lib/sound'
import Leaderboard from '../components/Leaderboard'
import QuestionBoard from '../components/QuestionBoard'
import Timer from '../components/Timer'
import MuteButton from '../components/MuteButton'
import HowToPlayModal from '../components/HowToPlayModal'
import MySummary from '../components/MySummary'
import Podium from '../components/Podium'
import { useAntiCheat } from '../lib/useAntiCheat'

export default function Play() {
  const { code } = useParams()
  const { ensurePlayer } = useAuth()
  const [info, setInfo] = useState(null)
  const [player, setPlayer] = useState(null)
  const [error, setError] = useState(null)
  const [ready, setReady] = useState(false)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [rejoin, setRejoin] = useState(false)
  const [pin, setPin] = useState('')
  const [jobClass, setJobClass] = useState('knight')
  const [showHelp, setShowHelp] = useState(false)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const user = await ensurePlayer()
        const { data: pub, error: e } = await supabase.rpc('get_quiz_public', { p_code: code })
        if (e) throw e
        if (!pub) throw new Error('quiz_not_found')
        const { data: mine } = await supabase
          .from('players')
          .select('*')
          .eq('quiz_id', pub.id)
          .eq('user_id', user.id)
          .maybeSingle()
        if (cancelled) return
        setInfo(pub)
        setPlayer(mine)
        const allowed = enabledClassesFor(pub)
        if (allowed.length) setJobClass(allowed[0].id)
      } catch (e) {
        if (!cancelled) setError(friendlyError(e))
      } finally {
        if (!cancelled) setReady(true)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [code, ensurePlayer])

  const join = async (e) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const call = () =>
      rejoin
        ? supabase.rpc('rejoin_quiz', { p_code: code, p_name: name, p_pin: pin })
        : supabase.rpc('join_quiz', { p_code: code, p_name: name, p_class: info?.classes ? jobClass : null })
    let { data, error: err } = await call()
    // "permission denied" means the request went out without a player session; start a fresh one and retry once.
    if (err && /permission denied/i.test(err.message)) {
      try {
        await supabase.auth.signOut({ scope: 'local' })
        await ensurePlayer()
        ;({ data, error: err } = await call())
      } catch (e2) {
        err = e2
      }
    }
    setBusy(false)
    if (err || data?.error) {
      sfx.wrong()
      return setError(friendlyError(err || new Error(data.error)))
    }
    sfx.join()
    setPlayer(data)
  }

  const handleKicked = useCallback(() => {
    setError('You were removed from the game.')
    setPlayer(null)
  }, [])

  if (!ready) return <div className="game-page center-page"><p className="blink">LOADING…</p></div>

  if (!info)
    return (
      <div className="game-page center-page">
        <div className="pixel-box">
          <p className="error-text">{error}</p>
          <Link className="btn" to="/">◀ BACK</Link>
        </div>
      </div>
    )

  if (!player) {
    const showClasses = !rejoin && info.classes
    const avail = showClasses ? enabledClassesFor(info) : []
    const cardsEnabled = info.cards !== false
    const selectedCls = avail.find((c) => c.id === jobClass) ?? avail[0] ?? null
    return (
      <div className="game-page center-page">
        <MuteButton className="corner" />
        <HowToPlayModal open={showHelp} onClose={() => setShowHelp(false)} cardsOn={cardsEnabled} />
        <form className={`pixel-box join-box pop-in ${showClasses ? 'join-wide' : ''}`} onSubmit={join}>
          <div className="join-head">
            <h2>{info.title}</h2>
            <button
              type="button"
              className="btn small ghost htp-inline-btn"
              onClick={() => {
                sfx.click()
                setShowHelp(true)
              }}
            >
              ? HOW TO PLAY
            </button>
          </div>

          <div className={showClasses ? 'join-name-row' : 'join-name-stack'}>
            <div className="join-field">
              <label htmlFor="name">CHOOSE YOUR NAME</label>
              <input
                id="name"
                className="input"
                autoFocus
                maxLength={20}
                autoComplete="off"
                placeholder="Player 1"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
            {rejoin && (
              <div className="join-field">
                <label htmlFor="pin">YOUR REJOIN PIN</label>
                <input
                  id="pin"
                  className="input"
                  maxLength={6}
                  autoComplete="off"
                  placeholder="ABC123"
                  value={pin}
                  onChange={(e) => setPin(e.target.value.toUpperCase())}
                />
              </div>
            )}
          </div>

          {showClasses && (
            <div className="class-picker">
              <div className="class-label">
                CHOOSE YOUR JOB CLASS{!cardsEnabled ? ' (TRIVIA MODE)' : ''}
              </div>
              <div className="class-grid join-class-grid">
                {avail.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className={`class-opt join-class-opt ${jobClass === c.id ? 'sel' : ''}`}
                    style={{ '--cc': c.color }}
                    onClick={() => {
                      sfx.select()
                      setJobClass(c.id)
                    }}
                  >
                    <ClassArt id={c.id} className="class-opt-art sm" />
                    <b>{c.name}</b>
                    <small>{effectivePerk(c, cardsEnabled)}</small>
                  </button>
                ))}
              </div>
              {selectedCls && (
                <div className="class-preview-strip" style={{ borderColor: selectedCls.color }}>
                  <ClassArt id={selectedCls.id} className="class-preview-art" />
                  <div className="class-preview-text">
                    <b style={{ color: selectedCls.color }}>{selectedCls.name}</b>
                    <span>{effectivePerk(selectedCls, cardsEnabled)}</span>
                    <small>★ 1× Ultimate ({selectedCls.ultimate}): {effectiveUltimateDesc(selectedCls, cardsEnabled)}</small>
                  </div>
                </div>
              )}
            </div>
          )}

          {error && <p className="error-text">{error}</p>}
          <div className="join-actions">
            <button className="btn big" disabled={busy || !name.trim() || (rejoin && pin.length < 6)}>
              {busy ? '…' : rejoin ? 'REJOIN ▶' : 'ENTER ▶'}
            </button>
            <button type="button" className="btn link" onClick={() => { setRejoin((r) => !r); setError(null) }}>
              {rejoin ? 'New player' : 'Lost connection? Rejoin with PIN'}
            </button>
          </div>
        </form>
      </div>
    )
  }

  return <PlayGame quizId={info.id} player={player} onKicked={handleKicked} />
}

function PlayGame({ quizId, player, onKicked }) {
  const { quiz, players, playersLoaded, questions, offset } = useLiveQuiz(quizId)
  const [answerRow, setMyAnswer] = useState(null)
  const [answerKey, setAnswerKey] = useState(null)
  const [expiredFor, setExpiredFor] = useState(null)
  const [submitError, setSubmitError] = useState(null)
  const [cards, setCards] = useState(null)
  const [cardNote, setCardNote] = useState(null)
  const [cast, setCast] = useState(null)
  const [now, setNow] = useState(() => Date.now())
  const seenFx = useRef(new Set())
  const [pinShown, setPinShown] = useState(null)
  const [dismissedAnnounce, setDismissedAnnounce] = useState(null)
  const [switchingClass, setSwitchingClass] = useState(false)
  const [castingSkill, setCastingSkill] = useState(false)
  const [showHelp, setShowHelp] = useState(false)

  const q = quiz && questions.find((x) => x.idx === quiz.current_index)
  const qid = q?.id
  const phase = quiz?.phase
  const status = quiz?.status
  const me = players.find((p) => p.id === player.id)
  const paused = Boolean(quiz?.paused_at)
  const { warning, dismiss } = useAntiCheat(quizId, status === 'live' && phase === 'question' && !paused)
  const myAnswer = answerRow?.question_id === qid ? answerRow : null
  const teamCount = quiz?.settings?.team_mode ? quiz.settings.team_count || 2 : 0
  const showStreaks = quiz?.settings?.streaks !== false
  const cardsOn = quiz?.settings?.cards !== false
  const classesOn = Boolean(quiz?.settings?.classes)
  const visualsOn = quiz?.settings?.visual_effects !== false

  useEffect(() => {
    if (playersLoaded && !me) onKicked()
  }, [playersLoaded, me, onKicked])

  useEffect(() => {
    if (status === 'lobby' || status === 'live') startMusic()
    else stopMusic()
    return stopMusic
  }, [status])

  useEffect(() => {
    if (status === 'live') sfx.start()
    if (status === 'finished') sfx.fanfare()
  }, [status])

  // Load my answer for the current question (also restores state after a refresh / at reveal).
  useEffect(() => {
    if (!qid) return
    let cancelled = false
    supabase
      .rpc('get_my_answer', { p_question: qid })
      .then(({ data }) => {
        if (!cancelled) setMyAnswer(data)
      })
    return () => {
      cancelled = true
      setSubmitError(null)
    }
  }, [qid])

  const loadCards = useCallback(async () => {
    if (!qid || (!cardsOn && !classesOn)) return
    const { data } = await supabase.rpc('get_my_cards', { p_question: qid })
    setCards(data)
  }, [qid, cardsOn, classesOn])

  useEffect(() => {
    setCards(null)
    setCardNote(null)
    loadCards()
  }, [loadCards, phase])

  // Effects are pushed over realtime (RLS lets a target read only effects aimed at them); the poll is a safety net.
  useEffect(() => {
    if ((!cardsOn && !classesOn) || status !== 'live') return
    const ch = supabase
      .channel(`fx-${quizId}`)
      .on('postgres_changes', { schema: 'public', event: '*', table: 'card_effects', filter: `quiz_id=eq.${quizId}` }, loadCards)
      .subscribe()
    const poll = setInterval(loadCards, 4000)
    return () => {
      clearInterval(poll)
      supabase.removeChannel(ch)
    }
  }, [cardsOn, classesOn, status, quizId, loadCards])

  useEffect(() => {
    if ((!cardsOn && !classesOn) || phase !== 'question') return
    const id = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(id)
  }, [cardsOn, classesOn, phase, qid])

  useEffect(() => {
    for (const e of cards?.effects ?? []) {
      if (e.from && !seenFx.current.has(e.id)) {
        seenFx.current.add(e.id)
        // Only animate fresh effects, not ones replayed after a refresh.
        if (Date.now() + offset - new Date(e.since).getTime() < 5000) {
          setCast({ key: e.id, kind: e.kind, mode: e.blocked ? 'blocked' : 'hit', from: e.from })
          if (e.blocked) sfx.reveal()
          else sfx.wrong()
        }
      }
    }
  }, [cards, offset])

  useEffect(() => {
    if (phase !== 'reveal' || status !== 'live' || !qid) return
    let cancelled = false
    Promise.all([
      supabase.rpc('get_reveal', { p_quiz: quizId }),
      supabase.rpc('get_my_answer', { p_question: qid }),
    ]).then(([key, mine]) => {
      if (cancelled) return
      setAnswerKey(key.data)
      setMyAnswer(mine.data)
      sfx.reveal()
      if (!mine.data?.skipped) {
        setTimeout(() => {
          if (mine.data?.is_correct) sfx.correct()
          else if ((mine.data?.points ?? 0) > 0) sfx.select()
          else sfx.wrong()
        }, 350)
      }
    })
    return () => {
      cancelled = true
      setAnswerKey(null)
    }
  }, [phase, status, qid, quizId])

  const thaw = async () => {
    sfx.click()
    await supabase.rpc('thaw_freeze', { p_quiz: quizId })
    loadCards()
  }

  const playCard = async (kind, target) => {
    setSubmitError(null)
    const { data, error } = await supabase.rpc('play_card', { p_quiz: quizId, p_kind: kind, p_target: target ?? null })
    if (error) return setSubmitError(friendlyError(error))
    sfx.reveal()
    setCast({
      key: `${Date.now()}-${Math.random()}`,
      kind,
      mode: data.reflected ? 'hit' : data.blocked ? 'blocked' : 'play',
      reflected_by: data.reflected_by ?? null,
      target: data.self ? null : data.target,
    })
    if (kind === 'osiris') {
      const { data: mine } = await supabase.rpc('get_my_answer', { p_question: qid })
      setMyAnswer(mine)
    }
    if (kind === 'angeling') setExpiredFor(null)
    setCardNote(
      data.self
        ? `${CARDS[kind].name} activated!`
        : data.reflected
          ? `🪞 Reflected! ${data.reflected_by}'s Maya bounced ${CARDS[kind].name} back onto you!`
          : data.blocked
            ? data.blocked_by === 'devotion'
              ? `🛡️ Blocked! ${data.guardian}'s Crusader Devotion protected ${data.target}!`
              : data.blocked_by === 'kyrie'
                ? `✝️ Blocked! ${data.target}'s Priest Kyrie Eleison absorbed ${CARDS[kind].name}!`
                : data.blocked_by === 'guard'
                  ? `🛡️ Blocked! ${data.target}'s Crusader Guard absorbed ${CARDS[kind].name}!`
                  : `Blocked! ${data.target} was protected by an immunity card.`
            : data.stolen
              ? `🪲 Stole ${CARDS[data.stolen]?.name ?? data.stolen} from ${data.target}!`
              : `${CARDS[kind].name} hit ${data.target}!`,
    )
    loadCards()
  }

  const mulligan = async (dropA, dropB) => {
    setSubmitError(null)
    const { data, error } = await supabase.rpc('mulligan_cards', { p_quiz: quizId, p_drop_a: dropA, p_drop_b: dropB })
    if (error) return setSubmitError(friendlyError(error))
    sfx.reveal()
    setCardNote(`💰 Merchant Swap! Drew ${CARDS[data.gained]?.name ?? data.gained}!`)
    loadCards()
  }

  const switchLobbyClass = async (nextClass) => {
    if (switchingClass || nextClass === (me?.job_class ?? player.job_class)) return
    setSubmitError(null)
    setSwitchingClass(true)
    const { error } = await supabase.rpc('set_my_class', { p_quiz: quizId, p_class: nextClass })
    setSwitchingClass(false)
    if (error) setSubmitError(friendlyError(error))
    else sfx.select()
  }

  const activateUltimate = async () => {
    if (castingSkill) return
    setSubmitError(null)
    setCastingSkill(true)
    const { data, error } = await supabase.rpc('use_class_skill', { p_quiz: quizId })
    setCastingSkill(false)
    if (error) return setSubmitError(friendlyError(error))
    sfx.reveal()
    setCardNote(
      data?.gained
        ? `${data.label} — Drew ${CARDS[data.gained]?.name ?? data.gained}!`
        : `${data?.label || 'Class Ultimate'} activated!`,
    )
    if (data?.status === 'class_sanctuary') setExpiredFor(null)
    loadCards()
  }

  const submit = async (answer) => {
    setSubmitError(null)
    const { error } = await supabase.rpc('submit_answer', { p_quiz: quizId, p_answer: answer })
    if (error) {
      setSubmitError(friendlyError(error))
      return false
    }
    setMyAnswer({ answer, question_id: qid })
    return true
  }

  const showPin = async () => {
    if (pinShown) return setPinShown(null)
    const { data } = await supabase.rpc('get_my_pin', { p_quiz: quizId })
    setPinShown(data)
  }

  if (!quiz) return <div className="game-page center-page"><p className="blink">LOADING…</p></div>

  const guard = warning && (
    <div className="cheat-warning pop-in" role="alert" onClick={dismiss}>
      ⚠ {warning} <span className="muted">(tap to dismiss)</span>
    </div>
  )

  const ann = quiz.announcement?.text && quiz.announcement.at !== dismissedAnnounce ? quiz.announcement : null
  const announcementBanner = ann && (
    <div key={ann.at} className="announce-banner pop-in" role="status" onClick={() => setDismissedAnnounce(ann.at)}>
      📢 HOST: {ann.text} <span className="muted">(tap to dismiss)</span>
    </div>
  )

  const myClass = classOf(me?.job_class ?? player.job_class)
  const header = (
    <header className="hud">
      <span className="hud-name">
        {myClass ? (
          <span className="hud-class-badge" title={`${myClass.name}: ${effectivePerk(myClass, cardsOn)}`} style={{ color: myClass.color }}>
            <ClassArt id={myClass.id} className="hud-class-art" />
          </span>
        ) : (
          '✦ '
        )}
        {player.name}
        {me?.class_shield && (
          <span title={myClass?.id === 'crusader' ? 'Crusader Shield active' : cardsOn ? 'Priest Kyrie Eleison shield active' : 'Priest Safety Wall streak save ready'}> 🛡</span>
        )}
        {teamCount > 0 && me?.team != null && (
          <span className="team-tag" style={{ color: teamOf(me.team).color }}> [{teamOf(me.team).name}]</span>
        )}
      </span>
      {showStreaks && (me?.streak ?? 0) >= 2 && <span className="streak">🔥{me.streak}</span>}
      <span>SCORE <b className="pop" key={me?.score}>{me?.score ?? 0}</b></span>
      <button type="button" className="mute-btn" onClick={() => { sfx.click(); setShowHelp(true) }} title="How to Play" aria-label="How to Play">
        ?
      </button>
      <button type="button" className="mute-btn" onClick={showPin} title="Rejoin PIN" aria-label="Show rejoin PIN">
        {pinShown ? pinShown : '🔑'}
      </button>
      <MuteButton />
      <HowToPlayModal open={showHelp} onClose={() => setShowHelp(false)} cardsOn={cardsOn} />
    </header>
  )

  if (status === 'draft')
    return (
      <div className="game-page center-page">
        <div className="pixel-box"><h2>Lobby closed</h2><p>The host closed this quiz. Hang tight!</p></div>
      </div>
    )

  if (status === 'lobby') {
    const lobbyClasses = classesOn ? enabledClassesFor(quiz.settings) : []
    return (
      <div className="game-page">
        {announcementBanner}
        {header}
        <div className="center-page">
          <div className="pixel-box lobby pop-in">
            <h2>{quiz.title}</h2>
            <p className="blink">THE HOST OPENS THE PORTAL…</p>
            <p>You're in as <b>{player.name}</b>{myClass ? <> · <span style={{ color: myClass.color }}>{myClass.name}</span></> : ''}</p>
            {classesOn && lobbyClasses.length > 1 && (
              <div className="lobby-class-switch">
                <div className="class-label">SWITCH CLASS WHILE WAITING</div>
                <div className="class-grid compact">
                  {lobbyClasses.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      disabled={switchingClass}
                      className={`class-opt ${myClass?.id === c.id ? 'sel' : ''}`}
                      style={{ '--cc': c.color }}
                      onClick={() => switchLobbyClass(c.id)}
                    >
                      <ClassArt id={c.id} className="class-opt-art sm" />
                      <b>{c.name}</b>
                      <small>{effectivePerk(c, cardsOn)}</small>
                    </button>
                  ))}
                </div>
                {submitError && <p className="error-text">{submitError}</p>}
              </div>
            )}
            <div className="chips">
              {players.map((p, i) => {
                const pc = classOf(p.job_class)
                return (
                  <span key={p.id} className="chip pop-in" style={{ animationDelay: `${Math.min(i, 20) * 40}ms` }}>
                    {pc && <ClassArt id={pc.id} className="chip-class-art" />}
                    {p.name}
                  </span>
                )
              })}
            </div>
          </div>
        </div>
      </div>
    )
  }

  if (status === 'finished') {
    const place = sortPlayers(players).findIndex((p) => p.id === player.id) + 1
    const chosenTitle = PODIUM_TITLES[place - 1]
    return (
      <div className="game-page">
        {header}
        <div className="stage">
          <div className="stage-main">
            <h2 className="logo small glitch">ADVENTURE COMPLETE</h2>
            <Podium players={players} />
            <p className="center-text">
              You placed <b>#{place}</b>
              {chosenTitle ? <> · <b className="chosen-inline">{chosenTitle}</b></> : ''} with {me?.score ?? 0} pts
            </p>
            <QuizAwards quizId={quizId} />
            <Link className="btn" to="/">NEW ADVENTURE</Link>
            <MySummary quizId={quizId} />
          </div>
          <Leaderboard players={players} meId={player.id} teamCount={teamCount} showStreaks={showStreaks} />
        </div>
      </div>
    )
  }

  const expired = expiredFor === qid
  const clock = now + offset
  const activeFx = (cards?.effects ?? []).filter((e) => !e.blocked && (!e.until || new Date(e.until).getTime() > clock))
  const fxOf = (st) => activeFx.find((e) => e.status === st)
  const recentBlocks = (cards?.effects ?? []).filter((e) => e.blocked && clock - new Date(e.since).getTime() < 6000)
  const lockFx = fxOf('silence') || fxOf('freeze')
  const lockMsg = lockFx ? `${STATUS[lockFx.status].icon} ${STATUS[lockFx.status].label} — you cannot answer!` : null
  const hot = fxOf('burn')?.data?.hot ?? []
  const slowFx = fxOf('slow')
  const slowLimit = slowFx?.data?.limit != null ? Number(slowFx.data.limit) : slowFx ? q?.time_limit * 0.7 : null
  const isFinale = Boolean(quiz.settings?.finale_double && quiz.question_count > 1 && quiz.current_index + 1 === quiz.question_count)
  const jumble = visualsOn ? { prompt: Boolean(fxOf('stun')), options: Boolean(fxOf('confusion')) } : {}
  const blinded = visualsOn && Boolean(fxOf('darkness')) && phase === 'question' && !myAnswer
  const blurred = visualsOn && Boolean(fxOf('blur'))
  return (
    <div className="game-page no-select">
      {guard}
      {announcementBanner}
      {header}
      <CardCast cast={cast} onDone={() => setCast(null)} />
      {blinded && <div className="blackout" role="status">🌑 BLINDED BY DARKNESS…</div>}
      <div className="stage">
        <div className="stage-main">
          {q ? (
            <>
              <div className="progress">
                Q {quiz.current_index + 1} / {quiz.question_count}
                {q.is_mvp && <span className="mvp-pill">👑 MVP BOSS</span>}
                {isFinale && <span className="finale-badge">⚡ FINALE ×2 PTS</span>}
              </div>
              {q.is_mvp && <MvpBanner phase={phase} mvpResult={answerKey?.mvp} playerCount={players.length} />}
              <Timer
                key={`timer-${qid}`}
                startedAt={quiz.question_started_at}
                limit={slowLimit ?? q.time_limit}
                offset={offset}
                running={phase === 'question'}
                pausedAt={quiz.paused_at}
                onExpire={() => setExpiredFor(qid)}
              />
              <QuestionBoard
                key={`board-${qid}`}
                question={q}
                phase={phase}
                answerKey={answerKey}
                myAnswer={myAnswer}
                onSubmit={expired || paused ? null : submit}
                hidden={fxOf('fifty')?.data?.hidden ?? []}
                hot={hot}
                lockMsg={phase === 'question' ? lockMsg : null}
                jumble={jumble}
                blur={blurred}
              >
                {phase === 'question' && fxOf('freeze') && !myAnswer && (
                  <button type="button" className="btn big thaw" onClick={thaw}>❄ TAP TAP TAP TO THAW!</button>
                )}
                {phase === 'question' && (activeFx.length > 0 || recentBlocks.length > 0) && (
                  <div className="fx-chips">
                    {activeFx.map((e) => (
                      <span key={e.id} className="fx-chip">
                        {STATUS[e.status]?.icon} {STATUS[e.status]?.label}
                        {e.from ? ` · ${e.from}` : ''}
                      </span>
                    ))}
                    {recentBlocks.map((e) => (
                      <span key={e.id} className="fx-chip good">
                        {e.data?.blocked_by === 'devotion'
                          ? `🛡 ${e.data.guardian}'s Devotion blocked ${STATUS[e.status]?.label?.toLowerCase()} from ${e.from}`
                          : e.data?.blocked_by === 'kyrie'
                            ? `✝️ Kyrie Eleison blocked ${STATUS[e.status]?.label?.toLowerCase()} from ${e.from}`
                            : e.data?.blocked_by === 'guard'
                              ? `🛡 Guard blocked ${STATUS[e.status]?.label?.toLowerCase()} from ${e.from}`
                              : `🛡 Blocked ${STATUS[e.status]?.label?.toLowerCase()} from ${e.from}`}
                      </span>
                    ))}
                  </div>
                )}
                {paused && phase === 'question' && <p className="pause-banner blink">⏸ GAME PAUSED</p>}
                {classesOn && myClass && phase === 'question' && !(myClass.id === 'merchant' && cardsOn) && (() => {
                  const used = Boolean(me?.skill_used || me?.mulligan_used)
                  const needsBeforeAnswer =
                    ['knight', 'hunter', 'bard'].includes(myClass.id) ||
                    (!cardsOn && ['wizard', 'priest', 'assassin', 'merchant', 'crusader'].includes(myClass.id))
                  const disabled = used || paused || expired || castingSkill || (needsBeforeAnswer && Boolean(myAnswer))
                  return (
                    <div className="ult-bar">
                      <button
                        type="button"
                        className={`btn small ult-btn ${used ? 'used' : ''}`}
                        style={{ '--cc': myClass.color }}
                        disabled={disabled}
                        onClick={activateUltimate}
                      >
                        <ClassArt id={myClass.id} className="ult-art" />
                        <span>
                          {used
                            ? `${myClass.ultimate.toUpperCase()} USED ✓`
                            : `${myClass.ultimate.toUpperCase()} — ${effectiveUltimateDesc(myClass, cardsOn)}`}
                        </span>
                      </button>
                    </div>
                  )
                })()}
                {cardsOn && cards && (
                  <CardHand
                    hand={cards.hand}
                    played={cards.played}
                    disabled={phase !== 'question' || paused || expired}
                    answered={Boolean(myAnswer)}
                    optionCount={q.options?.length ?? 0}
                    visualsOn={visualsOn}
                    questionType={q.type}
                    players={players}
                    me={me}
                    teamMode={Boolean(quiz.settings?.team_mode)}
                    onPlay={playCard}
                    onMulligan={mulligan}
                  />
                )}
                {cardNote && <p className="muted pop-in">{cardNote}</p>}
                {phase === 'question' && myAnswer && (
                  <p className="blink">
                    {myAnswer.skipped
                      ? 'SKIPPED — WAITING…'
                      : ['single', 'multiple', 'true_false'].includes(q.type)
                        ? 'ANSWER SAVED — YOU CAN CHANGE IT UNTIL TIME’S UP'
                        : 'ANSWER LOCKED — WAITING…'}
                  </p>
                )}
                {phase === 'question' && !myAnswer && expired && <p className="error-text">TIME'S UP!</p>}
                {submitError && <p className="error-text">{submitError}</p>}
                {phase === 'reveal' && (() => {
                  const partial = Boolean(myAnswer && !myAnswer.skipped && !myAnswer.is_correct && (myAnswer.points ?? 0) > 0)
                  const gambleLost = Boolean(myAnswer && !myAnswer.skipped && !myAnswer.is_correct && (myAnswer.points ?? 0) < 0)
                  const cls = myAnswer?.is_correct ? 'good' : partial ? 'partial' : 'bad'
                  return (
                    <div className={`result pop-in ${cls}`}>
                      <div>
                        {myAnswer?.skipped
                          ? '↷ SKIPPED'
                          : myAnswer
                            ? myAnswer.is_correct
                              ? `✔ CORRECT! +${myAnswer.points}${myAnswer.bonus ? ` (+${myAnswer.bonus} bonus)` : ''}`
                              : partial
                                ? `◐ PARTIAL! +${myAnswer.points}`
                                : gambleLost
                                  ? `✘ WRONG · ${myAnswer.points} (${myAnswer.class_proc?.includes('Berserk') ? 'Berserk Backfire' : 'Bloody Knight All-In'})`
                                  : '✘ WRONG'
                            : '… NO ANSWER'}
                      </div>
                      {myAnswer?.class_proc && (
                        <div className="class-proc-flash pop-in">✦ {myAnswer.class_proc}</div>
                      )}
                    </div>
                  )
                })()}
              </QuestionBoard>
            </>
          ) : (
            <p className="blink">LOADING QUESTION…</p>
          )}
        </div>
        {quiz.settings?.show_leaderboard !== false && (
          <Leaderboard players={players} meId={player.id} teamCount={teamCount} showStreaks={showStreaks} />
        )}
      </div>
    </div>
  )
}

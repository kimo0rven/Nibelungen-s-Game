import { useEffect, useRef, useState } from 'react'
import { CARDS } from '../lib/cards'
import CardArt from './CardArt'

// The player's hand. Hostile cards open a target picker; self cards play instantly; passive cards trigger automatically.
export default function CardHand({
  hand,
  played,
  disabled,
  answered = false,
  optionCount = 0,
  visualsOn,
  questionType,
  players,
  me,
  teamMode,
  onPlay,
  onMulligan,
}) {
  const [picking, setPicking] = useState(null)
  const [hovered, setHovered] = useState(null)
  const [inspected, setInspected] = useState(null)
  const [swapping, setSwapping] = useState(false)
  const [swapPicks, setSwapPicks] = useState([])
  const handRef = useRef(null)

  const owned = Object.entries(hand ?? {}).filter(([k, n]) => n > 0 && CARDS[k])
  const totalCards = owned.reduce((s, [, n]) => s + n, 0)
  const targets = players
    .filter((p) => p.id !== me?.id && !(teamMode && me?.team != null && p.team === me.team))
    .sort((a, b) => b.score - a.score)
  const choiceQ = ['single', 'multiple', 'true_false'].includes(questionType)
  const activePicking = disabled || played ? null : picking
  const canMulligan = Boolean(onMulligan && me?.job_class === 'merchant' && !me?.mulligan_used && !me?.skill_used && totalCards >= 2 && !disabled)
  const activeSwapping = canMulligan && swapping

  useEffect(() => {
    if (!inspected) return
    const onDown = (e) => {
      if (handRef.current && !handRef.current.contains(e.target)) setInspected(null)
    }
    const onKey = (e) => {
      if (e.key === 'Escape') setInspected(null)
    }
    document.addEventListener('pointerdown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [inspected])

  if (!owned.length && !played) return <p className="muted hand-empty">No cards — you draw more every 3 questions.</p>

  const why = (id, c) => {
    if (played) return 'Already played a card this question'
    if (disabled) return 'Not available right now'
    if (c.type === 'passive') return 'Triggers automatically'
    if (c.type === 'self' && answered) return 'Must be played before answering'
    if (c.visual && !visualsOn) return 'Visual effects are disabled'
    if (c.singleOnly && (questionType !== 'single' || optionCount < 3)) return 'Needs a single-answer question with 3+ options'
    if (c.choiceOnly && !choiceQ) return 'Only works on choice questions'
    return null
  }

  const tipCandidate = inspected ?? hovered
  const tipId = tipCandidate && owned.some(([k]) => k === tipCandidate) ? tipCandidate : null
  const tipCard = tipId ? CARDS[tipId] : null
  const tipBlocked = tipCard ? why(tipId, tipCard) : null

  const toggleSwapPick = (id, count) => {
    setSwapPicks((prev) => {
      const used = prev.filter((x) => x === id).length
      if (prev.length < 2 && used < count) return [...prev, id]
      const i = prev.lastIndexOf(id)
      if (i !== -1) return prev.filter((_, j) => j !== i)
      return prev
    })
  }

  return (
    <div ref={handRef} className="hand">
      {tipCard && (
        <div className={`card-tip pixel-box ${tipCard.type}`} role="tooltip">
          <div className="card-tip-head">
            <span>{tipCard.icon} {tipCard.name}</span>
            <small>{tipCard.type === 'passive' ? 'AUTO PASSIVE' : tipCard.type === 'self' ? 'SELF' : 'ATTACK'}</small>
          </div>
          <p className="card-tip-blurb">{tipCard.blurb}</p>
          {tipBlocked && (
            <p className={`card-tip-note ${tipCard.type === 'passive' ? 'muted' : 'error-text'}`}>
              {tipBlocked}
            </p>
          )}
        </div>
      )}
      <div className="hand-row">
        {owned.map(([id, n]) => {
          const c = CARDS[id]
          const blocked = why(id, c)
          const isDisabled = !activeSwapping && Boolean(blocked) && c.type !== 'passive'
          const swapCount = activeSwapping ? swapPicks.filter((x) => x === id).length : 0
          return (
            <div
              key={id}
              className="card-slot"
              onMouseEnter={() => setHovered(id)}
              onMouseLeave={() => setHovered((cur) => (cur === id ? null : cur))}
              onClick={() => {
                // Tapping a disabled card on touchscreens toggles its description tooltip.
                if (isDisabled) setInspected((cur) => (cur === id ? null : id))
              }}
            >
              <button
                type="button"
                className={`card-btn ${c.type} ${activePicking === id || swapCount > 0 ? 'sel' : ''}`}
                disabled={isDisabled}
                aria-label={`${c.name}: ${c.blurb}${blocked ? ` (${blocked})` : ''}`}
                onFocus={() => setHovered(id)}
                onBlur={() => setHovered((cur) => (cur === id ? null : cur))}
                onClick={() => {
                  if (activeSwapping) return toggleSwapPick(id, n)
                  if (c.type === 'passive') return setInspected((cur) => (cur === id ? null : id))
                  if (c.type === 'hostile') return setPicking(activePicking === id ? null : id)
                  onPlay(id, null)
                }}
              >
                <CardArt id={id} />
                <span className="card-name">{c.name}</span>
                <b>×{n}{swapCount > 0 ? ` (-${swapCount})` : ''}</b>
                <small>{c.type === 'passive' ? 'AUTO' : c.type === 'self' ? 'SELF' : 'ATTACK'}</small>
              </button>
              <button
                type="button"
                className={`card-info-btn ${inspected === id ? 'active' : ''}`}
                aria-label={`Info for ${c.name}`}
                onClick={(e) => {
                  e.stopPropagation()
                  setInspected((cur) => (cur === id ? null : id))
                }}
              >
                ?
              </button>
            </div>
          )
        })}
      </div>
      {canMulligan && (
        <div className="mulligan-bar">
          {!activeSwapping ? (
            <button
              type="button"
              className="btn small ghost"
              onClick={() => {
                setSwapping(true)
                setSwapPicks([])
                setPicking(null)
              }}
            >
              💰 MERCHANT SWAP (2→1)
            </button>
          ) : (
            <div className="target-pick pixel-box">
              <p>💰 Pick 2 cards to trade for 1 fresh random card ({swapPicks.length}/2 selected)</p>
              <div className="actions center">
                <button
                  type="button"
                  className="btn small"
                  disabled={swapPicks.length !== 2}
                  onClick={async () => {
                    await onMulligan(swapPicks[0], swapPicks[1])
                    setSwapping(false)
                    setSwapPicks([])
                  }}
                >
                  SWAP NOW
                </button>
                <button
                  type="button"
                  className="btn small ghost"
                  onClick={() => {
                    setSwapping(false)
                    setSwapPicks([])
                  }}
                >
                  CANCEL
                </button>
              </div>
            </div>
          )}
        </div>
      )}
      {activePicking && (
        <div className="target-pick pixel-box">
          <p>{CARDS[activePicking].icon} {CARDS[activePicking].name} — {CARDS[activePicking].blurb}</p>
          {targets.length === 0 && <p className="muted">No valid targets.</p>}
          <div className="chips">
            {targets.map((p) => (
              <button
                key={p.id}
                type="button"
                className="chip target"
                disabled={disabled}
                onClick={() => {
                  onPlay(activePicking, p.id)
                  setPicking(null)
                }}
              >
                {p.name} <small>{p.score}</small>
              </button>
            ))}
          </div>
        </div>
      )}
      {played && (
        <p className="muted">
          Played {CARDS[played.kind]?.name}
          {played.target ? ` on ${played.target}` : ''}
          {played.blocked ? ' — blocked!' : ''}
        </p>
      )}
    </div>
  )
}

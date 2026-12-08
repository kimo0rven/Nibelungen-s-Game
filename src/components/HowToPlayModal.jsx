import { useEffect, useState } from 'react'
import { effectivePerk, effectiveUltimateDesc, JOB_CLASSES } from '../lib/classes'
import ClassArt from './ClassArt'

const TABS = [
  { id: 'basics', label: '⚡ Basics' },
  { id: 'cards', label: '🂠 Cards' },
  { id: 'classes', label: '⚔️ Classes' },
]

export default function HowToPlayModal({ open, onClose, cardsOn = true }) {
  const [tab, setTab] = useState('basics')

  useEffect(() => {
    if (!open) return
    const onKey = (e) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null

  return (
    <div className="lib-overlay htp-overlay" onClick={onClose}>
      <div
        className="pixel-box htp-modal pop-in"
        role="dialog"
        aria-modal="true"
        aria-label="How to Play"
        onClick={(e) => e.stopPropagation()}
      >
        <button type="button" className="lib-close" onClick={onClose} aria-label="Close">✕</button>
        <h2 className="htp-title">📖 HOW TO PLAY</h2>

        <div className="htp-tabs" role="tablist">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              className={`htp-tab ${tab === t.id ? 'active' : ''}`}
              onClick={() => setTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="htp-body">
          {tab === 'basics' && (
            <ul className="htp-list">
              <li>
                <b>1. Answer Fast for Max Points</b>
                <p>You get a <b>2-second reading grace period</b> (4s for Bards) at 100% speed score before points gradually scale down over the timer.</p>
              </li>
              <li>
                <b>2. Build Hot Streaks 🔥</b>
                <p>Consecutive correct answers add <b>+10% bonus points per streak</b> (up to +50%, or +60% for Knights). Partial credit on multi-select, ordering, and matching keeps your streak paused instead of resetting it.</p>
              </li>
              <li>
                <b>3. MVP Boss Rounds 👑</b>
                <p>On MVP rounds, everyone teams up to deal 50%+ damage to the Boss. Defeat it and the whole room draws +1 card while the fastest hero wins <b>+300 bonus pts</b>! (Hunters deal 2× Boss damage.)</p>
              </li>
              <li>
                <b>4. Ragnarok Finale &amp; Rejoin PIN 🔑</b>
                <p>If enabled, the final question scores <b>×2 points</b>. Tap the 🔑 button in your top bar anytime to see your Rejoin PIN if you lose connection.</p>
              </li>
            </ul>
          )}

          {tab === 'cards' && (
            <ul className="htp-list">
              <li>
                <b>Starting Hand &amp; Draws</b>
                <p>Everyone starts with <b>3 Monster Cards</b> (4 if joining late, +1 for Wizards). Every 3 questions everyone draws 1 card — players in the bottom half draw 2! Max 6 cards in hand.</p>
              </li>
              <li>
                <b>3 Card Types</b>
                <p>
                  <span className="htp-tag hostile">Hostile</span> Attack a rival (Silence, Freeze, Burn, Poison, Steal Card, Siphon Points).<br />
                  <span className="htp-tag self">Self</span> Play <b>before answering</b> to buff points, reflect attacks, or skip.<br />
                  <span className="htp-tag passive">Passive</span> Stay in hand and auto-block matching attacks!
                </p>
              </li>
              <li>
                <b>Pro Tips</b>
                <p>Tap <b>?</b> on any card in your hand to inspect it. If hit by <b>Hatii Freeze</b>, tap the thaw button 6 times rapidly to break free early! You can play 1 card per question plus your 1× Class Ultimate.</p>
              </li>
              <li>
                <b>Shield Priority Order</b>
                <p>Maya Reflect → Angeling Immunity → Priest/Crusader Class Shield → Crusader Team Devotion → Passive Shield Cards (Marduk, Giearth, Hard Explosion, Tao Gunka).</p>
              </li>
            </ul>
          )}

          {tab === 'classes' && (
            <div className="htp-class-list">
              <p className="muted htp-note">
                Pick your RO Job Class when joining (and switch freely in the lobby). Every class has a passive perk plus a <b>once-per-match Active Ultimate</b>!
                {!cardsOn && ' Showing Trivia Mode (Cards OFF) perks.'}
              </p>
              {JOB_CLASSES.map((c) => (
                <div key={c.id} className="htp-class-row" style={{ borderLeftColor: c.color }}>
                  <ClassArt id={c.id} className="htp-class-art" />
                  <div className="htp-class-info">
                    <b style={{ color: c.color }}>{c.name}</b>
                    <div>{effectivePerk(c, cardsOn)}</div>
                    <small className="muted">★ {c.ultimate}: {effectiveUltimateDesc(c, cardsOn)}</small>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <button type="button" className="btn htp-close-btn" onClick={onClose}>GOT IT!</button>
      </div>
    </div>
  )
}

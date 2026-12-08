import { useEffect, useState } from 'react'
import { CARDS } from '../../lib/cards'
import CardArt from '../../components/CardArt'

// Mirrors the server rules in supabase/schema.sql (play_card / random_card / deal_hand / submit_answer).
const DETAILS = {
  metaller: { tag: '4s silence', effect: 'Silence', duration: '4 seconds', counter: 'Marduk, Tao Gunka, Angeling, Maya', odds: 'Hostile (40% pool, equal share)', rules: 'Target cannot submit or update an answer while silenced. Pauses when the host pauses.' },
  hatii: { tag: '7s freeze', effect: 'Freeze', duration: '7 seconds (6 taps thaw early)', counter: 'Marduk, Tao Gunka, Angeling, Maya', odds: 'Hostile (40% pool, equal share)', rules: 'Target is locked out for 7s. Tapping the thaw button 6 times breaks free early. Pauses when the host pauses.' },
  dragonoid: { tag: '5s burn (2 opts)', effect: 'Burn', duration: '5 seconds', counter: 'Marduk, Tao Gunka, Angeling, Maya', odds: 'Hostile (40% pool; omitted if no choice Qs)', rules: 'Two random choices become “too hot to touch” for 5s. Choice questions only (already-checked multi-select boxes can still be unchecked).' },
  savage: { tag: '4s jumble Q', effect: 'Stun', duration: '4 seconds', counter: 'Giearth, Tao Gunka, Angeling, Maya', odds: 'Hostile (40% pool; omitted if visuals off)', rules: 'Question text is jumbled for 4s. Only dealt and playable when Visual Effects are enabled.' },
  requiem: { tag: '4s jumble opts', effect: 'Confusion', duration: '4 seconds', counter: 'Giearth, Tao Gunka, Angeling, Maya', odds: 'Hostile (40% pool; omitted if visuals off or no choice Qs)', rules: 'Choice labels are jumbled for 4s. Choice questions only; only dealt when Visual Effects are enabled.' },
  familiar: { tag: '3s blackout', effect: 'Darkness', duration: '3 seconds', counter: 'Giearth, Tao Gunka, Angeling, Maya', odds: 'Hostile (40% pool; omitted if visuals off)', rules: 'Target’s screen goes completely black for 3s. Only dealt and playable when Visual Effects are enabled.' },
  plankton: { tag: '4s blur', effect: 'Blur', duration: '4 seconds', counter: 'Giearth, Tao Gunka, Angeling, Maya', odds: 'Hostile (40% pool; omitted if visuals off)', rules: 'Question and choices are blurred for 4s. Only dealt and playable when Visual Effects are enabled.' },
  kraken: { tag: '−35% pts', effect: 'Critical Wound', duration: 'This question', counter: 'Hard Explosion, Tao Gunka, Angeling, Maya', odds: 'Hostile (40% pool, equal share)', rules: 'Target scores ×0.65 (−35%) points. Also applies immediately if cast after the target picked a choice answer.' },
  boa: { tag: '−50% drain (6s)', effect: 'Poison', duration: '6 seconds drain', counter: 'Hard Explosion, Tao Gunka, Angeling, Maya', odds: 'Hostile (40% pool, equal share)', rules: 'Points drain linearly down to −50% over 6 seconds from cast time. Drain pauses while the game is paused.' },
  skeleton: { tag: '−30% time (≥4s)', effect: 'Slow', duration: 'This question', counter: 'Hard Explosion, Tao Gunka, Angeling, Maya', odds: 'Hostile (40% pool, equal share)', rules: 'Cuts target’s time limit to 70%, always leaving at least 4 seconds to react so late casts cannot instant-kill.' },
  gtb: { tag: 'Steal 1 card', effect: 'Card Snatch', duration: 'Instant', counter: 'Hard Explosion, Tao Gunka, Angeling, Maya', odds: 'Hostile (40% pool, equal share)', rules: 'Steals 1 random card straight from the target’s hand and adds it to yours (requires target to hold at least 1 card).' },
  dracula: { tag: 'Steal 25% pts', effect: 'Point Siphon', duration: 'This question', counter: 'Hard Explosion, Tao Gunka, Angeling, Maya', odds: 'Hostile (40% pool, equal share)', rules: 'At reveal, transfers 25% of the points the target earned on this question directly to your score!' },
  atroce: { tag: '+50% pts', effect: 'Boost', duration: 'This question', counter: '—', odds: 'Self (45% pool · 2× weight)', rules: 'Scores ×1.5 base points (additive with streak bonus). Works with partial credit. Must be played before answering.' },
  phreeoni: { tag: '×2 pts', rare: true, effect: 'Double', duration: 'This question', counter: '—', odds: 'Self (45% pool · rare 1× weight)', rules: 'Scores ×2 base points (additive with streak bonus — max 2.5× on a 5-streak). Must be played before answering.' },
  ghostring: { tag: 'Safe +20% pts', effect: 'Untargetable + Boost', duration: 'This question', counter: '—', odds: 'Self (45% pool · 2× weight)', rules: 'Hostile cards cannot be aimed at you this question, and you score +20% base points (additive with streaks). Play before answering.' },
  angeling: { tag: 'Immune + cleanse', rare: true, effect: 'Immunity', duration: 'This question', counter: '—', odds: 'Self (45% pool · rare 1× weight)', rules: 'Blocks every attack aimed at you (wasting the attacker’s card without spending a passive shield) and cleanses effects already on you. Play before answering.' },
  osiris: { tag: 'Skip (keep streak)', effect: 'Skip', duration: 'This question', counter: '—', odds: 'Self (45% pool · 2× weight)', rules: 'Skips the question for 0 points while keeping your current streak intact. Must be played before answering.' },
  doppel: { tag: '50/50', effect: '50/50', duration: 'This question', counter: '—', odds: 'Self (45% pool · 2× weight; omitted if no 3+ single Qs)', rules: 'Removes 1 wrong option (on 3-option Qs) or 2 wrong options (on 4+ option Qs). Single-choice questions with 3+ options only.' },
  maya: { tag: 'Reflect attack', rare: true, effect: 'Magic Reflect', duration: 'Next attack this Q', counter: '—', odds: 'Self (45% pool · rare 1× weight)', rules: 'Bounces the next hostile card aimed at you straight back onto the attacker! Works on every attack including Freeze, Poison, GTB, and Dracula. Play before answering.' },
  bloodyknight: { tag: '×2.5 or −300', rare: true, effect: 'All-In Gamble', duration: 'This question', counter: '—', odds: 'Self (45% pool · rare 1× weight)', rules: 'Score ×2.5 base points if 100% correct — or lose 300 points if you miss! Partial credit avoids the penalty. Play before answering.' },
  timekeeper: { tag: '100% speed lock', effect: 'Endure', duration: 'This question', counter: '—', odds: 'Self (45% pool · 2× weight)', rules: 'Freezes your speed multiplier at 100% for the whole question so you can take the full timer to think calmly. Play before answering.' },
  yoyo: { tag: 'Wrong → 25% + safe', effect: 'Lucky Dodge', duration: 'This question', counter: '—', odds: 'Self (45% pool · 2× weight)', rules: 'Safety net: if you answer wrong, your streak is protected and you still earn 25% consolation points! Play before answering.' },
  maarduk: { tag: 'Blocks lockouts', effect: 'Lockout immunity', duration: 'One block', counter: '—', odds: 'Passive (15% pool · 2× weight)', rules: 'Held in hand; auto-blocks Silence, Freeze or Burn once. The attacker’s card is still spent.' },
  giearth: { tag: 'Blocks mind fx', effect: 'Mind immunity', duration: 'One block', counter: '—', odds: 'Passive (15% pool · 2× weight; omitted if visuals off)', rules: 'Held in hand; auto-blocks Stun, Confusion, Darkness or Blur once. Automatically skipped when Visual Effects are off.' },
  hardexp: { tag: 'Blocks debuffs/steal', effect: 'Body & Steal immunity', duration: 'One block', counter: '—', odds: 'Passive (15% pool · 2× weight)', rules: 'Held in hand; auto-blocks Critical Wound, Poison, Slow, Golden Thief Bug, or Dracula once. The attacker’s card is still spent.' },
  taogunka: { tag: 'Blocks ANY attack', rare: true, effect: 'Universal Shield', duration: 'One block', counter: '—', odds: 'Passive (15% pool · rare 1× weight)', rules: 'Held in hand; auto-blocks ANY 1 hostile card from any family (only triggers if you have no specific family shield).' },
}

const GROUPS = [
  { type: 'hostile', title: 'Hostile cards', note: '40% of draws · target any rival (not teammates)' },
  { type: 'self', title: 'Self cards', note: '45% of draws · play before answering' },
  { type: 'passive', title: 'Passive immunities', note: '15% of draws · auto-block one matching attack' },
]

export default function CardLibrary() {
  const [sel, setSel] = useState(null)

  useEffect(() => {
    if (!sel) return
    const onKey = (e) => e.key === 'Escape' && setSel(null)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [sel])

  const c = sel && CARDS[sel]
  const d = sel && DETAILS[sel]

  return (
    <div>
      <h1>Card Library</h1>
      <p className="muted">Hover a card for a quick preview, or click to see full rules and drop rates.</p>

      <div className="card lib-rules">
        <div className="lib-rule-grid">
          <div>
            <b>Hand & Draws</b>
            <p className="muted">Start with 3 cards (4 if joining late). Every 3 questions everyone draws 1 card — bottom half draws 2. Max 6 cards in hand.</p>
          </div>
          <div>
            <b>Targeting & Limits</b>
            <p className="muted">1 card played per player per question; max 1 hostile hit per target. Choice questions stay targetable until time runs out; locked-in types (text, number, order, match, pin) block attacks once submitted.</p>
          </div>
          <div>
            <b>Smart Pool & Pause</b>
            <p className="muted">Unusable cards are automatically filtered out per quiz (e.g. visuals off, no choice Qs, no 3+ single Qs). Pausing the game also pauses card timers and Poison drain.</p>
          </div>
          <div>
            <b>Scoring & Streaks</b>
            <p className="muted">2s reading grace period before speed decay. Card multipliers stack additively with streaks (+10% per streak, max +50%). Partial credit keeps streaks paused. Optional Finale doubles the last question.</p>
          </div>
        </div>
      </div>

      {GROUPS.map((g) => (
        <section key={g.type}>
          <div className="lib-head-row">
            <h2 className="lib-heading">{g.title}</h2>
            <span className="muted lib-note">{g.note}</span>
          </div>
          <div className="lib-grid">
            {Object.entries(CARDS)
              .filter(([, v]) => v.type === g.type)
              .map(([id, v]) => {
                const info = DETAILS[id]
                return (
                  <button key={id} className={`lib-card ${g.type}`} onClick={() => setSel(id)}>
                    {info.rare && <span className="lib-rare">RARE</span>}
                    <CardArt id={id} />
                    <span>{v.name}</span>
                    <small className="lib-tag">{info.tag}</small>
                    <span className="lib-tip" role="tooltip">{v.blurb}</span>
                  </button>
                )
              })}
          </div>
        </section>
      ))}

      {c && (
        <div className="lib-overlay" onClick={() => setSel(null)}>
          <div className={`lib-modal ${c.type}`} role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <button className="lib-close" onClick={() => setSel(null)} aria-label="Close">✕</button>
            <CardArt id={sel} className="lib-big" />
            <h2>{c.name}</h2>
            <p className="lib-type">{c.type}{d.rare ? ' · rare' : ''}</p>
            <p>{c.blurb}</p>
            <dl>
              <dt>Effect</dt><dd>{d.effect}</dd>
              <dt>Duration</dt><dd>{d.duration}</dd>
              <dt>Countered by</dt><dd>{d.counter}</dd>
              <dt>Drop rate</dt><dd>{d.odds}</dd>
              <dt>Rules</dt><dd>{d.rules}</dd>
            </dl>
            <p className="muted lib-id">id: {sel}</p>
          </div>
        </div>
      )}
    </div>
  )
}

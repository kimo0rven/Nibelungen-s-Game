import { CARDS } from '../lib/cards'

// Live ticker showing recent card plays on Host and Big-Screen so rapid attacks don't disappear behind each other.
export default function BattleLog({ entries }) {
  if (!entries?.length) return null
  const recent = entries.slice(-5).reverse()
  return (
    <div className="battle-log pixel-box" aria-live="polite">
      <div className="battle-log-head">⚡ BATTLE LOG</div>
      <ul>
        {recent.map((e) => {
          const c = CARDS[e.kind]
          if (!c) return null
          return (
            <li key={e.id} className={e.blocked ? 'blocked' : e.self ? 'self' : 'hit'}>
              <span className="bl-icon">{e.blocked ? '🛡' : c.icon}</span>
              <span>
                {e.self
                  ? `${e.from} played ${c.name}`
                  : e.blocked
                    ? `${e.target} blocked ${c.name} from ${e.from}!`
                    : `${e.from} cast ${c.name} on ${e.target}!`}
              </span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

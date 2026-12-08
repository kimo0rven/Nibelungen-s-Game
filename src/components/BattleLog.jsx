import { CARDS } from '../lib/cards'
import { classOf } from '../lib/classes'

// Live ticker showing recent card plays & class ultimates on Host and Big-Screen.
export default function BattleLog({ entries }) {
  if (!entries?.length) return null
  const recent = entries.slice(-5).reverse()
  return (
    <div className="battle-log pixel-box" aria-live="polite">
      <div className="battle-log-head">⚡ BATTLE LOG</div>
      <ul>
        {recent.map((e) => {
          if (String(e.kind || '').startsWith('class_')) {
            const cls = classOf(e.kind.slice(6))
            const icon = cls?.icon ?? '✨'
            const label = e.label || cls?.ultimate || 'Class Ultimate'
            return (
              <li key={e.id} className="self">
                <span className="bl-icon">{icon}</span>
                <span>{e.from} unleashed {label}!</span>
              </li>
            )
          }
          const c = CARDS[e.kind]
          if (!c) return null
          return (
            <li key={e.id} className={e.blocked ? 'blocked' : e.self ? 'self' : 'hit'}>
              <span className="bl-icon">{e.reflected_by ? '🪞' : e.blocked ? '🛡' : c.icon}</span>
              <span>
                {e.reflected_by
                  ? `${e.reflected_by} reflected ${c.name} back onto ${e.from}!`
                  : e.self
                    ? `${e.from} played ${c.name}`
                    : e.blocked
                      ? e.blocked_by === 'devotion' && e.guardian
                        ? `${e.guardian}'s Devotion shielded ${e.target} from ${e.from}'s ${c.name}!`
                        : e.blocked_by === 'kyrie'
                          ? `${e.target}'s Kyrie Eleison blocked ${c.name} from ${e.from}!`
                          : e.blocked_by === 'guard'
                            ? `${e.target}'s Guard blocked ${c.name} from ${e.from}!`
                            : `${e.target} blocked ${c.name} from ${e.from}!`
                      : `${e.from} cast ${c.name} on ${e.target}!`}
              </span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

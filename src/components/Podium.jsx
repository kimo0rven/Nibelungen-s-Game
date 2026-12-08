import { sortPlayers } from '../lib/teams'
import { classOf, PODIUM_TITLES } from '../lib/classes'
import ClassArt from './ClassArt'

export default function Podium({ players }) {
  const top = sortPlayers(players).slice(0, 3)
  const order = [
    { p: top[1], rank: 1, height: 120, medal: '🥈' },
    { p: top[0], rank: 0, height: 170, medal: '🥇' },
    { p: top[2], rank: 2, height: 90, medal: '🥉' },
  ]
  return (
    <div className="podium">
      {order.map(({ p, rank, height, medal }, i) =>
        p ? (
          <div key={p.id} className={`podium-col rank-${rank + 1}`}>
            <div className="podium-title">{PODIUM_TITLES[rank]}</div>
            <div className="podium-name">
              {classOf(p.job_class) && <ClassArt id={p.job_class} className="podium-class-art" />}
              {p.name}
            </div>
            <div className="podium-score">{p.score}</div>
            <div className="podium-block" style={{ '--h': `${height}px`, animationDelay: `${i * 250}ms` }}>
              {medal}
            </div>
          </div>
        ) : (
          <div key={i} className="podium-col" />
        ),
      )}
    </div>
  )
}

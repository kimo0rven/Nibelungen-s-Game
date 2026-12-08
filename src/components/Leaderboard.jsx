import { sfx } from '../lib/sound'
import { useEffect, useRef } from 'react'
import { sortPlayers, teamOf, teamStandings } from '../lib/teams'
import { classOf } from '../lib/classes'
import ClassArt from './ClassArt'

const ROW = 52
const MEDALS = ['🥇', '🥈', '🥉']

// Rows are absolutely positioned by rank so they slide when the order changes.
export default function Leaderboard({ players, meId, showFlags = false, teamCount = 0, showStreaks = false, onKick, onSelect }) {
  const sorted = sortPlayers(players)
  const rank = new Map(sorted.map((p, i) => [p.id, i]))
  const meScore = players.find((p) => p.id === meId)?.score
  const prevScore = useRef(meScore)
  useEffect(() => {
    if (prevScore.current != null && meScore != null && meScore > prevScore.current) sfx.select()
    prevScore.current = meScore
  }, [meScore])
  const teams = teamCount ? teamStandings(players, teamCount) : []

  return (
    <aside className="leaderboard pixel-box">
      <h3>⚔ Adventurer Ranks</h3>
      {teams.length > 0 && (
        <ul className="team-board">
          {teams.map((t) => (
            <li key={t.index} style={{ borderColor: t.color }}>
              <span style={{ color: t.color }}>{t.name}</span>
              <small>{t.members}p</small>
              <b>{t.score}</b>
            </li>
          ))}
        </ul>
      )}
      {sorted.length === 0 && <p className="muted">Waiting for players…</p>}
      <div className="lb-scroll">
        <ol className="lb-list" style={{ height: sorted.length * ROW }}>
          {players.map((p) => {
            const r = rank.get(p.id)
            return (
              <li
                key={p.id}
                className={`lb-row ${p.id === meId ? 'me' : ''}`}
                style={{ transform: `translateY(${r * ROW}px)` }}
              >
                <span className="lb-rank">{MEDALS[r] || `${r + 1}.`}</span>
                {teamCount > 0 && p.team != null && <span className="lb-team" style={{ background: teamOf(p.team).color }} title={teamOf(p.team).name} />}
                {classOf(p.job_class) && (
                  <span className="lb-class" title={`${classOf(p.job_class).name}: ${classOf(p.job_class).perk}`}>
                    <ClassArt id={p.job_class} className="lb-class-art" />
                  </span>
                )}
                {onSelect ? (
                  <button type="button" className="lb-name lb-name-btn" title="View answers" onClick={() => onSelect(p)}>{p.name}</button>
                ) : (
                  <span className="lb-name">{p.name}</span>
                )}
                {showStreaks && p.streak >= 2 && <span className="lb-streak" title={`${p.streak} correct in a row`}>🔥{p.streak}</span>}
                {showFlags && p.violations > 0 && (
                  <span className="lb-flag" title={`${p.violations} anti-cheat flags`}>⚠{p.violations}</span>
                )}
                <span className="lb-score" key={p.score}>
                  {p.score}
                </span>
                {onKick && (
                  <span className="lb-kick">
                    <button type="button" title="Kick" onClick={() => onKick(p, false)}>✕</button>
                    <button type="button" title="Ban" onClick={() => onKick(p, true)}>🚫</button>
                  </span>
                )}
              </li>
            )
          })}
        </ol>
      </div>
    </aside>
  )
}

import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'

// Fun end-of-game Ragnarok titles shown on finished screens (Player, Host, and Big-Screen).
export default function QuizAwards({ quizId, initialAwards = undefined }) {
  const [awards, setAwards] = useState(initialAwards)

  useEffect(() => {
    if (initialAwards !== undefined) {
      setAwards(initialAwards)
      return
    }
    if (!quizId) return
    let cancelled = false
    supabase.rpc('get_quiz_awards', { p_quiz: quizId }).then(({ data }) => {
      if (!cancelled) setAwards(data ?? null)
    })
    return () => {
      cancelled = true
    }
  }, [quizId, initialAwards])

  if (!awards) return null
  const items = [
    awards.menace && { icon: '🔥', title: 'Menace of Midgard', who: awards.menace.name, detail: `${awards.menace.count} attack${awards.menace.count === 1 ? '' : 's'} cast` },
    awards.wanted && { icon: '🎯', title: 'Most Wanted', who: awards.wanted.name, detail: `targeted ${awards.wanted.count} time${awards.wanted.count === 1 ? '' : 's'}` },
    awards.iron_wall && { icon: '🛡', title: 'Iron Wall', who: awards.iron_wall.name, detail: `blocked ${awards.iron_wall.count} attack${awards.iron_wall.count === 1 ? '' : 's'}` },
    awards.fastest && { icon: '⚡', title: 'Lightning Reflexes', who: awards.fastest.name, detail: `${awards.fastest.avg_s}s avg correct` },
  ].filter(Boolean)

  if (!items.length) return null

  return (
    <section className="pixel-box awards-box pop-in">
      <h3>🏆 Hall of Midgard Titles</h3>
      <div className="awards-grid">
        {items.map((a) => (
          <div key={a.title} className="award-tile">
            <span className="award-icon">{a.icon}</span>
            <b>{a.title}</b>
            <span className="award-who">{a.who}</span>
            <small>{a.detail}</small>
          </div>
        ))}
      </div>
    </section>
  )
}

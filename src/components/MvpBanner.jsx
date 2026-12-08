// Dramatic MVP Boss Round banner + HP bar during question & reveal.
export default function MvpBanner({ phase, mvpResult, playerCount, answeredCount = null }) {
  if (phase === 'reveal' && mvpResult) {
    const pct = Math.max(0, Math.min(100, ((mvpResult.hp - mvpResult.damage) / Math.max(1, mvpResult.hp)) * 100))
    return (
      <div className={`mvp-banner pixel-box pop-in ${mvpResult.defeated ? 'defeated' : 'escaped'}`}>
        <div className="mvp-head">
          <span>{mvpResult.defeated ? '👑 MVP DEFEATED!' : '💀 THE MVP ESCAPED!'}</span>
          <small>{mvpResult.damage}/{mvpResult.hp} DMG</small>
        </div>
        <div className="mvp-bar"><div style={{ width: `${pct}%` }} /></div>
        <p className="mvp-sub">
          {mvpResult.defeated
            ? `${mvpResult.winner ? `MVP: ${mvpResult.winner} (+${mvpResult.bonus} pts) · ` : ''}Everyone draws +1 bonus card!`
            : 'Deal at least 50% room damage next time to claim the MVP reward.'}
        </p>
      </div>
    )
  }

  const hp = Math.max(1, Math.ceil((playerCount || 1) * 0.5))
  return (
    <div className="mvp-banner pixel-box pop-in">
      <div className="mvp-head">
        <span>👑 MVP BOSS APPEARED!</span>
        <small>HP {hp}{answeredCount != null ? ` · ${answeredCount}/${playerCount} struck` : ''}</small>
      </div>
      <div className="mvp-bar"><div style={{ width: '100%' }} /></div>
      <p className="mvp-sub">Answer right to deal damage! Defeat the MVP together for +1 card for all &amp; +300 pts to the fastest hero.</p>
    </div>
  )
}

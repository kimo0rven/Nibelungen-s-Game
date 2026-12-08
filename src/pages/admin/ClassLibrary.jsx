import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router'
import { CLASS_DETAILS, JOB_CLASSES, PODIUM_TITLES } from '../../lib/classes'
import { computeDashboardStats } from '../../lib/dashboardStats'
import { supabase } from '../../lib/supabase'
import ClassArt from '../../components/ClassArt'

export default function ClassLibrary() {
  const [sel, setSel] = useState(null)
  const [matches, setMatches] = useState([])
  const [modePreview, setModePreview] = useState('cards')

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const { data } = await supabase
        .from('match_history')
        .select('id, player_count, winner_name, winner_score, standings')
        .order('played_at', { ascending: false })
        .limit(200)
      if (!cancelled && data) setMatches(data)
    })()
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!sel) return
    const onKey = (e) => e.key === 'Escape' && setSel(null)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [sel])

  const { statsById, totalClassPicks } = useMemo(() => {
    const agg = computeDashboardStats({ matches })
    return {
      statsById: Object.fromEntries(agg.classStats.map((s) => [s.id, s])),
      totalClassPicks: agg.totalClassPicks,
    }
  }, [matches])

  const selectedClass = sel ? JOB_CLASSES.find((c) => c.id === sel) : null
  const selectedDetails = sel ? CLASS_DETAILS[sel] : null
  const selectedStats = sel ? statsById[sel] : null
  const cardsOn = modePreview === 'cards'

  return (
    <div>
      <div className="row wrap dash-head">
        <div>
          <h1>Job Classes</h1>
          <p className="muted" style={{ margin: '4px 0 0' }}>
            8 classic Ragnarok Online job classes — each with a passive perk, a once-per-match Active Ultimate, and built-in Trivia Mode fallbacks.
          </p>
        </div>
        <div className="actions">
          <Link className="abtn" to="/admin/cards">🂠 Card Library</Link>
          <Link className="abtn primary" to="/admin/quizzes/new">+ New quiz</Link>
        </div>
      </div>

      <div className="card lib-rules">
        <div className="lib-rule-grid">
          <div>
            <b>Lobby Switching &amp; Party Comp</b>
            <p className="muted">Players choose a class when joining and can freely switch while waiting in the lobby. Hosts see a live Party Composition bar before starting.</p>
          </div>
          <div>
            <b>Once-Per-Match Ultimates</b>
            <p className="muted">Every class gets a 1-time active skill button during live questions — usable alongside Monster Cards without wasting your card play!</p>
          </div>
          <div>
            <b>Shield Priority Order</b>
            <p className="muted">Maya Reflect → Angeling Immunity → Priest Kyrie / Crusader Guard → Crusader Team Devotion → Passive Shield Cards (Marduk, Giearth, Hard Explosion, Tao Gunka).</p>
          </div>
          <div>
            <b>Per-Quiz Control &amp; Non-Card Balance</b>
            <p className="muted">Toggle individual classes per quiz in Quiz Editor. When Monster Cards are OFF, card-focused classes automatically switch to balanced Trivia Mode perks (or can be hidden).</p>
          </div>
        </div>
      </div>

      <section>
        <div className="row wrap lib-head-row" style={{ justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: 10 }}>
            <h2 className="lib-heading">All {JOB_CLASSES.length} Job Classes</h2>
            <span className="muted lib-note">
              {totalClassPicks > 0 ? `Live stats from ${matches.length} archived ${matches.length === 1 ? 'match' : 'matches'} (${totalClassPicks} picks)` : 'Click a class card for full details'}
            </span>
          </div>
          <div className="actions">
            <button
              type="button"
              className={`abtn small ${cardsOn ? 'primary' : ''}`}
              onClick={() => setModePreview('cards')}
            >
              Cards ON Perks
            </button>
            <button
              type="button"
              className={`abtn small ${!cardsOn ? 'primary' : ''}`}
              onClick={() => setModePreview('nocards')}
            >
              Cards OFF (Trivia Fallbacks)
            </button>
          </div>
        </div>

        <div className="class-lib-grid">
          {JOB_CLASSES.map((c) => {
            const d = CLASS_DETAILS[c.id]
            const st = statsById[c.id]
            return (
              <button
                key={c.id}
                type="button"
                className="class-lib-card"
                style={{ '--cls-color': c.color }}
                onClick={() => setSel(c.id)}
              >
                <div className="class-lib-top">
                  <ClassArt id={c.id} className="class-lib-art" />
                  <span className="class-lib-role">{d.role}</span>
                </div>
                <h3>{c.name}</h3>
                <div className="class-lib-skill">{d.skillName}</div>
                <p className="class-lib-perk">{cardsOn ? c.perk : c.noCardPerk}</p>
                <div className="class-lib-ult">
                  <b>★ {c.ultimate}:</b> {cardsOn ? c.ultimateDesc : c.noCardUltimateDesc}
                </div>
                <div className="class-lib-foot">
                  {totalClassPicks > 0 && st ? (
                    <>
                      <span>{st.picks} {st.picks === 1 ? 'pick' : 'picks'} ({st.pickPct}%)</span>
                      <span>· {st.wins} {st.wins === 1 ? 'win' : 'wins'}{st.picks > 0 ? ` (${st.winRate}%)` : ''}</span>
                    </>
                  ) : (
                    <span>Click for rules &amp; synergies →</span>
                  )}
                </div>
              </button>
            )
          })}
        </div>
      </section>

      <section>
        <h2>Quick Class Comparison</h2>
        <div className="card class-table-wrap">
          <table className="history-table class-compare-table">
            <thead>
              <tr>
                <th>Class</th>
                <th>Playstyle</th>
                <th>{cardsOn ? 'Passive Perk' : 'Trivia Fallback Perk'}</th>
                <th>1× Ultimate</th>
                {totalClassPicks > 0 && <th>Pick / Win Rate</th>}
              </tr>
            </thead>
            <tbody>
              {JOB_CLASSES.map((c) => {
                const d = CLASS_DETAILS[c.id]
                const st = statsById[c.id]
                return (
                  <tr key={c.id} className="class-row-click" onClick={() => setSel(c.id)}>
                    <td>
                      <span className="class-tbl-name" style={{ color: c.color }}>
                        <ClassArt id={c.id} className="chip-class-art" /> <b>{c.name}</b>
                      </span>
                    </td>
                    <td>{d.role}</td>
                    <td>{cardsOn ? c.perk : c.noCardPerk}</td>
                    <td className="muted"><b>{c.ultimate}:</b> {cardsOn ? c.ultimateDesc : c.noCardUltimateDesc}</td>
                    {totalClassPicks > 0 && st && (
                      <td>
                        <b>{st.pickPct}%</b> pick · <span className="muted">{st.winRate}% win</span>
                      </td>
                    )}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </section>

      {selectedClass && selectedDetails && (
        <div className="lib-overlay" onClick={() => setSel(null)}>
          <div
            className="lib-modal class-modal"
            style={{ borderColor: selectedClass.color }}
            role="dialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
          >
            <button className="lib-close" onClick={() => setSel(null)} aria-label="Close">✕</button>
            <ClassArt id={selectedClass.id} className="class-modal-art" />
            <h2 style={{ color: selectedClass.color }}>{selectedClass.name}</h2>
            <p className="lib-type">{selectedDetails.role} · {selectedDetails.skillName}</p>
            <p>{selectedClass.perk}</p>

            <dl>
              <dt>Trigger</dt><dd>{selectedDetails.trigger}</dd>
              <dt>Passive Rules</dt><dd>{selectedDetails.mechanics}</dd>
              <dt>★ 1× Ultimate</dt><dd><b>{selectedClass.ultimate}:</b> {selectedDetails.ultimateRules}</dd>
              <dt>Cards OFF Mode</dt><dd>{selectedDetails.noCardFallback}</dd>
              <dt>Card Synergies</dt><dd>{selectedDetails.synergies}</dd>
              <dt>Best For</dt><dd>{selectedDetails.bestFor}</dd>
              {totalClassPicks > 0 && selectedStats && (
                <>
                  <dt>Match Meta</dt>
                  <dd>
                    {selectedStats.picks} {selectedStats.picks === 1 ? 'pick' : 'picks'} ({selectedStats.pickPct}% share) ·{' '}
                    {selectedStats.wins}× {PODIUM_TITLES[0]} ({selectedStats.winRate}% win rate)
                  </dd>
                </>
              )}
            </dl>
            <p className="muted lib-id">id: {selectedClass.id}</p>
          </div>
        </div>
      )}
    </div>
  )
}

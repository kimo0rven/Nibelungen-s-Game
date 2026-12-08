import { useEffect, useRef, useState } from 'react'
import { useBlocker, useNavigate, useParams } from 'react-router'
import { supabase, friendlyError } from '../../lib/supabase'
import { useAuth } from '../../context/AuthContext'
import { collectImageUrls, extractStoragePath, optimizeImage } from '../../lib/optimizeImage'
import { buildSaveQuestions, dbQuestionsToEditor, downloadQuizJson, parseImportedQuiz, rid } from '../../lib/quizIO'
import { ALL_CLASS_IDS, CLASSIC_CLASS_IDS, JOB_CLASSES, TRIVIA_CLASS_IDS } from '../../lib/classes'
import ClassArt from '../../components/ClassArt'
import QuestionBoard from '../../components/QuestionBoard'

const TYPES = {
  single: 'Multiple choice (one answer)',
  multiple: 'Multiple choice (several answers)',
  true_false: 'True / False',
  text: 'Type the answer',
  number: 'Number',
  ordering: 'Put in order',
  matching: 'Match pairs',
  pin: 'Pin on image',
}
const CHOICE = ['single', 'multiple', 'true_false']
const LISTY = ['ordering', 'matching']

const DEFAULT_TIME = {
  true_false: 15,
  single: 20,
  multiple: 25,
  text: 25,
  number: 25,
  pin: 25,
  ordering: 30,
  matching: 30,
}

const DEFAULT_SETTINGS = {
  allow_late_join: true,
  show_leaderboard: true,
  streaks: true,
  finale_double: false,
  classes: true,
  enabled_classes: ALL_CLASS_IDS,
  hide_card_classes: false,
  cards: true,
  visual_effects: true,
  allow_spectators: true,
  team_mode: false,
  team_count: 2,
  auto_reveal_all: false,
  auto_advance: false,
  reveal_seconds: 6,
}

const blankOption = () => ({ id: rid(), text: '', image_url: '' })
const tfOptions = () => [
  { id: 'true', text: 'True', image_url: '' },
  { id: 'false', text: 'False', image_url: '' },
]

function newQuestion(type = 'single') {
  const options = type === 'true_false' ? tfOptions() : [blankOption(), blankOption(), blankOption(), blankOption()]
  const listy = LISTY.includes(type)
  return {
    id: crypto.randomUUID(),
    type,
    prompt: '',
    image_url: '',
    is_mvp: false,
    options: CHOICE.includes(type) ? options : listy ? options.slice(0, 3) : [],
    rights: type === 'matching' ? ['', '', ''] : [],
    pin: { x: 0.5, y: 0.5, radius: 0.1, aspect: 1 },
    correct: CHOICE.includes(type) ? [options[0].id] : [],
    accepted: [''],
    case_sensitive: false,
    value: 0,
    tolerance: 0,
    time_limit: DEFAULT_TIME[type] ?? 20,
    points: 1000,
  }
}

function validate(title, questions) {
  if (!title.trim()) return 'Give your quiz a title.'
  if (!questions.length) return 'Add at least one question.'
  for (const [i, q] of questions.entries()) {
    const n = `Question ${i + 1}`
    if (!q.prompt.trim()) return `${n}: add the question text.`
    const tl = Number(q.time_limit)
    if (!Number.isInteger(tl) || tl < 5 || tl > 300) return `${n}: time limit must be a whole number between 5 and 300 seconds.`
    const pts = Number(q.points)
    if (!Number.isInteger(pts) || pts < 0 || pts > 10000) return `${n}: points must be a whole number between 0 and 10,000.`
    if (['single', 'multiple', 'true_false'].includes(q.type)) {
      const filled = q.options.filter((o) => o.text.trim() || o.image_url)
      if (filled.length < 2) return `${n}: needs at least 2 answer options.`
      if (q.options.some((o) => !o.text.trim() && !o.image_url)) return `${n}: fill in or remove empty options.`
      if (!q.correct.length) return `${n}: mark a correct answer.`
    }
    if (LISTY.includes(q.type)) {
      if (q.options.length < 2) return `${n}: needs at least 2 items.`
      if (q.options.some((o) => !o.text.trim())) return `${n}: fill in or remove empty items.`
      if (q.type === 'matching' && q.rights.some((r) => !r.trim())) return `${n}: fill in every match.`
    }
    if (q.type === 'pin' && !q.image_url) return `${n}: upload the image players will pin.`
    if (q.type === 'text' && !q.accepted.some((a) => a.trim())) return `${n}: add an accepted answer.`
    if (q.type === 'number') {
      if (q.value === '' || !Number.isFinite(Number(q.value))) return `${n}: enter a valid number.`
      const tol = Number(q.tolerance || 0)
      if (!Number.isFinite(tol) || tol < 0) return `${n}: tolerance must be 0 or greater.`
    }
  }
  return null
}

export default function QuizEditor() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { user } = useAuth()
  const [loading, setLoading] = useState(Boolean(id))
  const [status, setStatus] = useState('draft')
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [settings, setSettings] = useState(DEFAULT_SETTINGS)
  const [questions, setQuestions] = useState([newQuestion()])
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [previewQ, setPreviewQ] = useState(null)
  const [previewReveal, setPreviewReveal] = useState(false)
  const [collapsed, setCollapsed] = useState(() => new Set())
  const [dragIdx, setDragIdx] = useState(null)
  const [overIdx, setOverIdx] = useState(null)
  const [bankOpen, setBankOpen] = useState(false)
  const initialUrlsRef = useRef(new Set())
  const uploadedUrlsRef = useRef(new Set())
  const allowLeaveRef = useRef(false)

  useEffect(() => {
    if (!id) {
      setStatus('draft')
      setTitle('')
      setDescription('')
      setSettings(DEFAULT_SETTINGS)
      setQuestions([newQuestion()])
      setError(null)
      setDirty(false)
      setLoading(false)
      initialUrlsRef.current = new Set()
      uploadedUrlsRef.current = new Set()
      return
    }
    let cancelled = false
    setLoading(true)
    ;(async () => {
      const [{ data: quiz }, { data: qs }] = await Promise.all([
        supabase.from('quizzes').select('*').eq('id', id).maybeSingle(),
        supabase.from('questions').select('*, question_keys(key)').eq('quiz_id', id).order('idx'),
      ])
      if (cancelled) return
      if (!quiz) return navigate('/admin/quizzes', { replace: true })
      setStatus(quiz.status)
      setTitle(quiz.title)
      setDescription(quiz.description)
      setSettings({ ...DEFAULT_SETTINGS, ...quiz.settings })
      const loaded = qs?.length ? dbQuestionsToEditor(qs) : [newQuestion()]
      setQuestions(loaded)
      initialUrlsRef.current = collectImageUrls(loaded)
      uploadedUrlsRef.current = new Set()
      setDirty(false)
      setLoading(false)
    })()
    return () => {
      cancelled = true
    }
  }, [id, navigate])

  const locked = status === 'lobby' || status === 'live'

  const blocker = useBlocker(({ currentLocation, nextLocation }) => {
    if (allowLeaveRef.current || !dirty || locked) return false
    return currentLocation.pathname !== nextLocation.pathname
  })

  useEffect(() => {
    if (blocker.state !== 'blocked') return
    if (confirm('You have unsaved changes. Leave without saving?')) blocker.proceed()
    else blocker.reset()
  }, [blocker])

  useEffect(() => {
    if (!dirty || locked) return
    const onBeforeUnload = (e) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [dirty, locked])

  const markDirty = () => setDirty(true)
  const patch = (qid, changes) => {
    markDirty()
    setQuestions((qs) => qs.map((q) => (q.id === qid ? { ...q, ...changes } : q)))
  }
  const move = (i, d) => {
    markDirty()
    setQuestions((qs) => {
      const j = i + d
      if (j < 0 || j >= qs.length) return qs
      const c = [...qs]
      ;[c[i], c[j]] = [c[j], c[i]]
      return c
    })
  }
  const reorder = (from, to) => {
    if (from == null || to == null || from === to) return
    markDirty()
    setQuestions((qs) => {
      const c = [...qs]
      const [moved] = c.splice(from, 1)
      c.splice(to, 0, moved)
      return c
    })
  }
  const toggleCollapse = (qid) =>
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(qid)) next.delete(qid)
      else next.add(qid)
      return next
    })
  const allCollapsed = questions.length > 0 && questions.every((q) => collapsed.has(q.id))
  const toggleAllCollapsed = () => setCollapsed(allCollapsed ? new Set() : new Set(questions.map((q) => q.id)))

  const upload = async (original, compact) => {
    const file = await optimizeImage(original, { maxSize: compact ? 640 : 1280 })
    const ext = file.name.includes('.') ? file.name.split('.').pop().toLowerCase() : (file.type.split('/')[1] || 'webp')
    const path = `${user.id}/${crypto.randomUUID()}.${ext}`
    const { error: err } = await supabase.storage
      .from('quiz-images')
      .upload(path, file, { cacheControl: '31536000', contentType: file.type })
    if (err) throw err
    const url = supabase.storage.from('quiz-images').getPublicUrl(path).data.publicUrl
    uploadedUrlsRef.current.add(url)
    markDirty()
    return url
  }

  const save = async () => {
    const problem = validate(title, questions)
    if (problem) return setError(problem)
    setSaving(true)
    setError(null)
    try {
      const payloadQuestions = buildSaveQuestions(questions)
      const { error: saveErr } = await supabase.rpc('save_quiz', {
        p_quiz_id: id ?? null,
        p_title: title.trim(),
        p_description: description.trim(),
        p_settings: settings,
        p_questions: payloadQuestions,
      })
      if (saveErr) throw saveErr
      // Remove any replaced or discarded images uploaded by this host.
      const kept = collectImageUrls(payloadQuestions)
      const candidates = new Set([...initialUrlsRef.current, ...uploadedUrlsRef.current])
      const orphans = [...candidates].filter((u) => !kept.has(u)).map((u) => extractStoragePath(u, user?.id)).filter(Boolean)
      if (orphans.length) supabase.storage.from('quiz-images').remove(orphans).catch(() => {})
      allowLeaveRef.current = true
      setDirty(false)
      navigate('/admin/quizzes')
    } catch (e) {
      setError(friendlyError(e))
    } finally {
      setSaving(false)
    }
  }

  const exportJson = () => {
    downloadQuizJson({ title: title.trim() || 'Untitled Quiz', description: description.trim(), settings, questions })
  }

  const importJson = async (e) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    setError(null)
    try {
      const imported = parseImportedQuiz(await f.text())
      setTitle(imported.title)
      setDescription(imported.description)
      setSettings({ ...DEFAULT_SETTINGS, ...imported.settings })
      setQuestions(imported.questions)
      markDirty()
    } catch (err) {
      setError(friendlyError(err))
    }
  }

  if (loading) return <p className="muted">Loading…</p>

  const previewBuilt = previewQ ? buildSaveQuestions([previewQ])[0] : null

  return (
    <>
      <div className="row wrap">
        <h1>{id ? 'Edit quiz' : 'Create quiz'}</h1>
        <div className="actions">
          <button type="button" className="abtn" onClick={exportJson}>⬇ Export JSON</button>
          {!locked && (
            <>
              <label className="abtn">
                ⬆ Import JSON
                <input type="file" accept="application/json,.json" hidden onChange={importJson} />
              </label>
              <button type="button" className="abtn" onClick={() => setBankOpen(true)}>📚 Copy from quiz</button>
            </>
          )}
          <button type="button" className="abtn" onClick={toggleAllCollapsed}>
            {allCollapsed ? '▾ Expand all' : '▸ Collapse all'}
          </button>
          <button className="abtn primary" onClick={save} disabled={saving || locked}>
            {saving ? 'Saving…' : 'Save quiz'}
          </button>
        </div>
      </div>
      {locked && <p className="error-text">This quiz is open or live. Close the lobby from the host screen before editing.</p>}
      {status === 'finished' && <p className="muted">Saving will clear previous results and return the quiz to draft.</p>}
      {error && <p className="error-text">{error}</p>}

      <fieldset disabled={locked} className="plain">
        <div className="card form">
          <label>Title<input value={title} maxLength={80} onChange={(e) => { markDirty(); setTitle(e.target.value) }} placeholder="Friday trivia night" /></label>
          <label>Description<textarea value={description} onChange={(e) => { markDirty(); setDescription(e.target.value) }} rows={2} /></label>
          <label className="check">
            <input type="checkbox" checked={settings.allow_late_join} onChange={(e) => { markDirty(); setSettings({ ...settings, allow_late_join: e.target.checked }) }} />
            Allow players to join after the quiz has started
          </label>
          <label className="check">
            <input type="checkbox" checked={settings.show_leaderboard} onChange={(e) => { markDirty(); setSettings({ ...settings, show_leaderboard: e.target.checked }) }} />
            Show live leaderboard to players
          </label>
          <label className="check">
            <input type="checkbox" checked={settings.streaks} onChange={(e) => { markDirty(); setSettings({ ...settings, streaks: e.target.checked }) }} />
            Streak bonuses (+10% per correct answer in a row, up to +50%)
          </label>
          <label className="check">
            <input type="checkbox" checked={settings.finale_double} onChange={(e) => { markDirty(); setSettings({ ...settings, finale_double: e.target.checked }) }} />
            Ragnarok Finale (final question scores ×2 points)
          </label>
          <label className="check">
            <input type="checkbox" checked={settings.classes} onChange={(e) => { markDirty(); setSettings({ ...settings, classes: e.target.checked }) }} />
            RO Job Classes (8 classic classes with passive perks &amp; 1× Ultimates)
          </label>
          {settings.classes && (() => {
            const activeIds = Array.isArray(settings.enabled_classes) && settings.enabled_classes.length
              ? settings.enabled_classes
              : ALL_CLASS_IDS
            const toggleClass = (cid) => {
              const has = activeIds.includes(cid)
              if (has && activeIds.length <= 1) return
              const next = has ? activeIds.filter((x) => x !== cid) : [...activeIds, cid]
              markDirty()
              setSettings({ ...settings, enabled_classes: next })
            }
            return (
              <div className="class-settings-box">
                <div className="row wrap">
                  <span className="muted" style={{ fontSize: 12 }}>Allowed Job Classes ({activeIds.length}/8):</span>
                  <div className="actions">
                    <button type="button" className="abtn small" onClick={() => { markDirty(); setSettings({ ...settings, enabled_classes: ALL_CLASS_IDS }) }}>All 8</button>
                    <button type="button" className="abtn small" onClick={() => { markDirty(); setSettings({ ...settings, enabled_classes: CLASSIC_CLASS_IDS }) }}>Classic 5</button>
                    <button type="button" className="abtn small" onClick={() => { markDirty(); setSettings({ ...settings, enabled_classes: TRIVIA_CLASS_IDS }) }}>Trivia Only</button>
                  </div>
                </div>
                <div className="class-toggle-grid">
                  {JOB_CLASSES.map((c) => {
                    const on = activeIds.includes(c.id)
                    return (
                      <button
                        key={c.id}
                        type="button"
                        className={`class-toggle-chip ${on ? 'on' : ''}`}
                        style={{ '--cc': c.color }}
                        onClick={() => toggleClass(c.id)}
                      >
                        <ClassArt id={c.id} className="chip-class-art" />
                        <span>{c.name}</span>
                      </button>
                    )
                  })}
                </div>
                {!settings.cards && (
                  <label className="check" style={{ marginTop: 8 }}>
                    <input
                      type="checkbox"
                      checked={Boolean(settings.hide_card_classes)}
                      onChange={(e) => { markDirty(); setSettings({ ...settings, hide_card_classes: e.target.checked }) }}
                    />
                    Hide card-focused classes when Cards are OFF (leave unchecked to use their automatic Trivia fallback perks!)
                  </label>
                )}
              </div>
            )
          })()}
          <label className="check">
            <input type="checkbox" checked={settings.cards} onChange={(e) => { markDirty(); setSettings({ ...settings, cards: e.target.checked }) }} />
            Ragnarok cards (players attack, buff and block each other)
          </label>
          {settings.cards && (
            <label className="check">
              <input type="checkbox" checked={settings.visual_effects} onChange={(e) => { markDirty(); setSettings({ ...settings, visual_effects: e.target.checked }) }} />
              Allow visual card effects (blur, blackout, jumbled text)
            </label>
          )}
          <label className="check">
            <input type="checkbox" checked={settings.allow_spectators} onChange={(e) => { markDirty(); setSettings({ ...settings, allow_spectators: e.target.checked }) }} />
            Allow big-screen (spectator) view
          </label>
          <label className="check">
            <input type="checkbox" checked={settings.team_mode} onChange={(e) => { markDirty(); setSettings({ ...settings, team_mode: e.target.checked }) }} />
            Team mode (players are auto-balanced into teams)
          </label>
          {settings.team_mode && (
            <label>Number of teams
              <select value={settings.team_count} onChange={(e) => { markDirty(); setSettings({ ...settings, team_count: Number(e.target.value) }) }}>
                {[2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </label>
          )}
          <label className="check">
            <input type="checkbox" checked={settings.auto_reveal_all} onChange={(e) => { markDirty(); setSettings({ ...settings, auto_reveal_all: e.target.checked }) }} />
            Auto-reveal early once every player has answered
          </label>
          <label className="check">
            <input type="checkbox" checked={settings.auto_advance} onChange={(e) => { markDirty(); setSettings({ ...settings, auto_advance: e.target.checked }) }} />
            Auto-advance to the next question after the reveal
          </label>
          {settings.auto_advance && (
            <label>Reveal duration (sec)
              <input type="number" min={2} max={30} value={settings.reveal_seconds} onChange={(e) => { markDirty(); setSettings({ ...settings, reveal_seconds: Math.min(30, Math.max(2, Number(e.target.value) || 6)) }) }} />
            </label>
          )}
        </div>

        {questions.map((q, i) => (
          <QuestionCard
            key={q.id}
            q={q}
            index={i}
            total={questions.length}
            collapsed={collapsed.has(q.id)}
            onToggleCollapse={() => toggleCollapse(q.id)}
            dragging={dragIdx === i}
            dragOver={overIdx === i && dragIdx !== null && dragIdx !== i}
            onDragStart={() => setDragIdx(i)}
            onDragOver={(e) => {
              e.preventDefault()
              if (overIdx !== i) setOverIdx(i)
            }}
            onDrop={(e) => {
              e.preventDefault()
              reorder(dragIdx, i)
              setDragIdx(null)
              setOverIdx(null)
            }}
            onDragEnd={() => {
              setDragIdx(null)
              setOverIdx(null)
            }}
            patch={(c) => patch(q.id, c)}
            move={(d) => move(i, d)}
            upload={upload}
            onError={setError}
            onPreview={() => { setPreviewReveal(false); setPreviewQ(q) }}
            remove={() => { markDirty(); setQuestions((qs) => qs.filter((x) => x.id !== q.id)) }}
            duplicate={() => {
              markDirty()
              setQuestions((qs) => {
                const idMap = Object.fromEntries(q.options.map((o) => [o.id, rid()]))
                const copy = {
                  ...q,
                  id: crypto.randomUUID(),
                  options: q.options.map((o) => ({ ...o, id: q.type === 'true_false' ? o.id : idMap[o.id] })),
                  correct: q.type === 'true_false' ? q.correct : q.correct.map((c) => idMap[c]),
                }
                const c = [...qs]
                c.splice(i + 1, 0, copy)
                return c
              })
            }}
          />
        ))}

        <div className="add-bar">
          <span className="muted">Add question:</span>
          {Object.entries(TYPES).map(([t, label]) => (
            <button key={t} type="button" className="abtn" onClick={() => { markDirty(); setQuestions((qs) => [...qs, newQuestion(t)]) }}>
              + {label}
            </button>
          ))}
        </div>
      </fieldset>

      {bankOpen && (
        <QuestionBankModal
          currentQuizId={id}
          onClose={() => setBankOpen(false)}
          onAdd={(picked) => {
            markDirty()
            setQuestions((qs) => [
              ...qs,
              ...picked.map((q) => {
                const idMap = Object.fromEntries((q.options ?? []).map((o) => [o.id, q.type === 'true_false' ? o.id : rid()]))
                return {
                  ...q,
                  id: crypto.randomUUID(),
                  options: (q.options ?? []).map((o) => ({ ...o, id: idMap[o.id] ?? o.id })),
                  correct: q.type === 'true_false' ? q.correct : (q.correct ?? []).map((c) => idMap[c] ?? c),
                }
              }),
            ])
            setBankOpen(false)
          }}
        />
      )}

      {previewBuilt && (
        <div className="lib-overlay" onClick={() => setPreviewQ(null)}>
          <div className="lib-modal preview-modal game-page" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <button className="lib-close" onClick={() => setPreviewQ(null)} aria-label="Close">✕</button>
            <div className="preview-bar">
              <span>{previewBuilt.is_mvp ? '👑 MVP BOSS · ' : ''}PREVIEW ({previewReveal ? 'REVEAL' : 'QUESTION'})</span>
              <button type="button" className="btn small ghost" onClick={() => setPreviewReveal((r) => !r)}>
                {previewReveal ? 'Show Question' : 'Show Answer'}
              </button>
            </div>
            <QuestionBoard
              key={`${previewBuilt.id}-${previewReveal}`}
              question={previewBuilt}
              phase={previewReveal ? 'reveal' : 'question'}
              answerKey={previewReveal ? previewBuilt.key : null}
              myAnswer={null}
              onSubmit={null}
            />
          </div>
        </div>
      )}
    </>
  )
}

function ImageField({ value, onChange, upload, onError, compact }) {
  const [busy, setBusy] = useState(false)
  return (
    <div className="image-field">
      {value && <img src={value} alt="" className={compact ? 'thumb sm' : 'thumb'} />}
      <label className="abtn small">
        {busy ? 'Optimizing…' : value ? 'Replace image' : compact ? '🖼' : '🖼 Add image'}
        <input
          type="file"
          accept="image/*"
          hidden
          onChange={async (e) => {
            const f = e.target.files[0]
            if (!f) return
            if (f.size > 15 * 1024 * 1024) return onError('Images must be under 15 MB.')
            setBusy(true)
            try {
              onChange(await upload(f, compact))
            } catch (err) {
              onError(friendlyError(err))
            }
            setBusy(false)
            e.target.value = ''
          }}
        />
      </label>
      {value && (
        <button type="button" className="abtn small danger" onClick={() => onChange('')}>
          ✕
        </button>
      )}
    </div>
  )
}

function QuestionCard({
  q,
  index,
  total,
  collapsed,
  onToggleCollapse,
  dragging,
  dragOver,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
  patch,
  move,
  remove,
  duplicate,
  upload,
  onError,
  onPreview,
}) {
  const choice = CHOICE.includes(q.type)

  const changeType = (type) => {
    const fresh = newQuestion(type)
    const reusable = q.options.length >= 2 && q.type !== 'true_false'
    const timePatch = Number(q.time_limit) === (DEFAULT_TIME[q.type] ?? 20) ? { time_limit: DEFAULT_TIME[type] ?? 20 } : {}
    if (type === 'single' || type === 'multiple') {
      const opts = reusable ? q.options.slice(0, 6) : fresh.options
      const valid = q.correct.filter((c) => opts.some((o) => o.id === c))
      const correct = valid.length ? valid : [opts[0]?.id]
      patch({
        ...timePatch,
        type,
        options: opts,
        correct: reusable ? (type === 'single' ? correct.slice(0, 1) : correct) : fresh.correct,
      })
    } else if (LISTY.includes(type)) {
      const options = reusable ? q.options : fresh.options
      patch({ ...timePatch, type, options, rights: type === 'matching' ? options.map((_, i) => q.rights[i] ?? '') : [], correct: [] })
    } else patch({ ...timePatch, type, options: fresh.options, correct: fresh.correct, rights: [] })
  }

  const setOption = (oid, changes) => patch({ options: q.options.map((o) => (o.id === oid ? { ...o, ...changes } : o)) })
  const toggleCorrect = (oid) => {
    if (q.type === 'multiple') patch({ correct: q.correct.includes(oid) ? q.correct.filter((c) => c !== oid) : [...q.correct, oid] })
    else patch({ correct: [oid] })
  }

  return (
    <div
      className={`card question-card ${dragging ? 'dragging' : ''} ${dragOver ? 'drag-over' : ''}`}
      onDragOver={onDragOver}
      onDrop={onDrop}
    >
      <div className="row wrap">
        <div className="q-head-left">
          <span
            className="drag-handle"
            draggable
            onDragStart={onDragStart}
            onDragEnd={onDragEnd}
            title="Drag to reorder"
            aria-label="Drag to reorder question"
          >
            ⋮⋮
          </span>
          <button type="button" className="abtn small" onClick={onToggleCollapse} aria-expanded={!collapsed}>
            {collapsed ? '▸' : '▾'}
          </button>
          <b>Question {index + 1}</b>
          {q.is_mvp && <span className="badge mvp-badge">👑 MVP</span>}
          {collapsed && (
            <span className="muted q-collapsed-summary">
              {TYPES[q.type]} · {q.prompt.trim() || '(no question text yet)'} · {q.time_limit}s · {q.points} pts
            </span>
          )}
        </div>
        <div className="actions">
          <button type="button" className="abtn small" onClick={onPreview}>Preview</button>
          <button type="button" className="abtn small" onClick={() => move(-1)} disabled={index === 0}>↑</button>
          <button type="button" className="abtn small" onClick={() => move(1)} disabled={index === total - 1}>↓</button>
          <button type="button" className="abtn small" onClick={duplicate}>Duplicate</button>
          <button type="button" className="abtn small danger" onClick={remove} disabled={total === 1}>Delete</button>
        </div>
      </div>

      {!collapsed && (
        <>

      <label className="check">
        <input type="checkbox" checked={Boolean(q.is_mvp)} onChange={(e) => patch({ is_mvp: e.target.checked })} />
        👑 MVP Boss Round (room teams up for 50%+ damage → +1 card for all &amp; +300 pts to fastest hero)
      </label>

      <div className="grid-2">
        <label>Type
          <select value={q.type} onChange={(e) => changeType(e.target.value)}>
            {Object.entries(TYPES).map(([t, l]) => <option key={t} value={t}>{l}</option>)}
          </select>
        </label>
        <div className="grid-2">
          <label>Time (sec)<input type="number" min={5} max={300} value={q.time_limit} onChange={(e) => patch({ time_limit: e.target.value })} /></label>
          <label>Max points<input type="number" min={0} max={10000} step={100} value={q.points} onChange={(e) => patch({ points: e.target.value })} /></label>
        </div>
      </div>

      <label>Question<textarea rows={2} value={q.prompt} onChange={(e) => patch({ prompt: e.target.value })} placeholder="What is the capital of France?" /></label>
      <ImageField value={q.image_url} onChange={(v) => patch({ image_url: v })} upload={upload} onError={onError} />

      {choice && (
        <div className="options-edit">
          <div className="muted">{q.type === 'multiple' ? 'Tick every correct answer' : 'Select the correct answer'}</div>
          {q.options.map((o, i) => (
            <div className="option-row" key={o.id}>
              <input
                type={q.type === 'multiple' ? 'checkbox' : 'radio'}
                name={`correct-${q.id}`}
                checked={q.correct.includes(o.id)}
                onChange={() => toggleCorrect(o.id)}
                aria-label={`Option ${i + 1} is correct`}
              />
              <input
                className="grow"
                value={o.text}
                readOnly={q.type === 'true_false'}
                placeholder={`Option ${i + 1}`}
                onChange={(e) => setOption(o.id, { text: e.target.value })}
              />
              {q.type !== 'true_false' && (
                <>
                  <ImageField compact value={o.image_url} onChange={(v) => setOption(o.id, { image_url: v })} upload={upload} onError={onError} />
                  <button
                    type="button"
                    className="abtn small danger"
                    disabled={q.options.length <= 2}
                    onClick={() => patch({ options: q.options.filter((x) => x.id !== o.id), correct: q.correct.filter((c) => c !== o.id) })}
                  >✕</button>
                </>
              )}
            </div>
          ))}
          {q.type !== 'true_false' && q.options.length < 6 && (
            <button type="button" className="abtn small" onClick={() => patch({ options: [...q.options, blankOption()] })}>+ Add option</button>
          )}
        </div>
      )}

      {LISTY.includes(q.type) && (
        <div className="options-edit">
          <div className="muted">
            {q.type === 'ordering'
              ? 'Enter the items in the CORRECT order — players will see them shuffled.'
              : 'Each row is a correct pair. Players will see the right-hand side shuffled.'}
          </div>
          {q.options.map((o, i) => (
            <div className="option-row" key={o.id}>
              <span className="muted">{i + 1}.</span>
              <input className="grow" value={o.text} placeholder={q.type === 'ordering' ? `Step ${i + 1}` : `Item ${i + 1}`} onChange={(e) => setOption(o.id, { text: e.target.value })} />
              {q.type === 'matching' && (
                <>
                  <span>→</span>
                  <input className="grow" value={q.rights[i] ?? ''} placeholder={`Match ${i + 1}`} onChange={(e) => patch({ rights: q.rights.map((r, j) => (j === i ? e.target.value : r)) })} />
                </>
              )}
              <button
                type="button"
                className="abtn small danger"
                disabled={q.options.length <= 2}
                onClick={() => patch({ options: q.options.filter((x) => x.id !== o.id), rights: q.rights.filter((_, j) => j !== i) })}
              >✕</button>
            </div>
          ))}
          {q.options.length < 8 && (
            <button type="button" className="abtn small" onClick={() => patch({ options: [...q.options, blankOption()], rights: q.type === 'matching' ? [...q.rights, ''] : [] })}>+ Add {q.type === 'ordering' ? 'item' : 'pair'}</button>
          )}
        </div>
      )}

      {q.type === 'pin' && (
        <div className="options-edit">
          {!q.image_url ? (
            <p className="muted">Upload the image above, then click it to set the target.</p>
          ) : (
            <>
              <p className="muted">Click the image to place the target. Players within the circle are correct.</p>
              <div
                className="pin-wrap live"
                onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect()
                  patch({ pin: { ...q.pin, x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) } })
                }}
              >
                <img
                  src={q.image_url}
                  alt=""
                  draggable={false}
                  onLoad={(e) => {
                    const aspect = e.currentTarget.naturalWidth / e.currentTarget.naturalHeight
                    if (Number.isFinite(aspect) && aspect > 0 && aspect !== q.pin.aspect) patch({ pin: { ...q.pin, aspect } })
                  }}
                />
                <span className="pin-target" style={{ left: `${q.pin.x * 100}%`, top: `${q.pin.y * 100}%`, width: `${q.pin.radius * 200}%` }} />
              </div>
              <label>Tolerance radius ({Math.round(q.pin.radius * 100)}% of image width)
                <input type="range" min={0.02} max={0.4} step={0.01} value={q.pin.radius} onChange={(e) => patch({ pin: { ...q.pin, radius: Number(e.target.value) } })} />
              </label>
            </>
          )}
        </div>
      )}

      {q.type === 'text' && (
        <div className="options-edit">
          <div className="muted">Accepted answers (any of these is correct)</div>
          {q.accepted.map((a, i) => (
            <div className="option-row" key={i}>
              <input className="grow" value={a} placeholder="Paris" onChange={(e) => patch({ accepted: q.accepted.map((x, j) => (j === i ? e.target.value : x)) })} />
              <button type="button" className="abtn small danger" disabled={q.accepted.length === 1} onClick={() => patch({ accepted: q.accepted.filter((_, j) => j !== i) })}>✕</button>
            </div>
          ))}
          <button type="button" className="abtn small" onClick={() => patch({ accepted: [...q.accepted, ''] })}>+ Add accepted answer</button>
          <label className="check"><input type="checkbox" checked={q.case_sensitive} onChange={(e) => patch({ case_sensitive: e.target.checked })} /> Case sensitive</label>
        </div>
      )}

      {q.type === 'number' && (
        <div className="grid-2">
          <label>Correct number<input type="number" step="any" value={q.value} onChange={(e) => patch({ value: e.target.value })} /></label>
          <label>Tolerance (±)<input type="number" step="any" min={0} value={q.tolerance} onChange={(e) => patch({ tolerance: e.target.value })} /></label>
        </div>
      )}
        </>
      )}
    </div>
  )
}

function QuestionBankModal({ currentQuizId, onClose, onAdd }) {
  const [quizzes, setQuizzes] = useState(null)
  const [sourceId, setSourceId] = useState('')
  const [sourceQs, setSourceQs] = useState([])
  const [selected, setSelected] = useState(() => new Set())
  const [loadingQs, setLoadingQs] = useState(false)

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  useEffect(() => {
    let cancelled = false
    supabase
      .from('quizzes')
      .select('id, title, question_count')
      .order('created_at', { ascending: false })
      .then(({ data }) => {
        if (cancelled) return
        const list = (data ?? []).filter((x) => x.id !== currentQuizId)
        setQuizzes(list)
        if (list[0]) setSourceId(list[0].id)
      })
    return () => {
      cancelled = true
    }
  }, [currentQuizId])

  useEffect(() => {
    if (!sourceId) {
      setSourceQs([])
      setSelected(new Set())
      return
    }
    let cancelled = false
    setLoadingQs(true)
    supabase
      .from('questions')
      .select('*, question_keys(key)')
      .eq('quiz_id', sourceId)
      .order('idx')
      .then(({ data }) => {
        if (cancelled) return
        setSourceQs(dbQuestionsToEditor(data))
        setSelected(new Set())
        setLoadingQs(false)
      })
    return () => {
      cancelled = true
    }
  }, [sourceId])

  const toggle = (qid) =>
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(qid)) next.delete(qid)
      else next.add(qid)
      return next
    })

  return (
    <div className="lib-overlay" onClick={onClose}>
      <div className="lib-modal bank-modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <button className="lib-close" onClick={onClose} aria-label="Close">✕</button>
        <h2>📚 Copy questions from another quiz</h2>
        {!quizzes ? (
          <p className="muted">Loading quizzes…</p>
        ) : quizzes.length === 0 ? (
          <p className="muted">You don’t have any other quizzes to copy from yet.</p>
        ) : (
          <>
            <label>
              Source quiz
              <select value={sourceId} onChange={(e) => setSourceId(e.target.value)}>
                {quizzes.map((qz) => (
                  <option key={qz.id} value={qz.id}>
                    {qz.title} ({qz.question_count} Qs)
                  </option>
                ))}
              </select>
            </label>
            {loadingQs ? (
              <p className="muted">Loading questions…</p>
            ) : sourceQs.length === 0 ? (
              <p className="muted">That quiz has no questions.</p>
            ) : (
              <>
                <div className="row" style={{ marginTop: 10 }}>
                  <span className="muted">{selected.size} of {sourceQs.length} selected</span>
                  <button
                    type="button"
                    className="abtn small"
                    onClick={() => setSelected(selected.size === sourceQs.length ? new Set() : new Set(sourceQs.map((q) => q.id)))}
                  >
                    {selected.size === sourceQs.length ? 'Clear all' : 'Select all'}
                  </button>
                </div>
                <ul className="bank-list">
                  {sourceQs.map((q, i) => (
                    <li key={q.id}>
                      <label className="check">
                        <input type="checkbox" checked={selected.has(q.id)} onChange={() => toggle(q.id)} />
                        <span>
                          <b>Q{i + 1}.</b> {q.prompt || '(untitled)'} <small className="muted">({TYPES[q.type]})</small>
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
                <div className="actions" style={{ justifyContent: 'flex-end', marginTop: 14 }}>
                  <button type="button" className="abtn" onClick={onClose}>Cancel</button>
                  <button
                    type="button"
                    className="abtn primary"
                    disabled={selected.size === 0}
                    onClick={() => onAdd(sourceQs.filter((q) => selected.has(q.id)))}
                  >
                    Add selected ({selected.size})
                  </button>
                </div>
              </>
            )}
          </>
        )}
      </div>
    </div>
  )
}

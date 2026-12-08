import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { friendlyError, supabase } from '../../lib/supabase'
import { useAuth } from '../../context/AuthContext'
import { collectImageUrls, extractStoragePath } from '../../lib/optimizeImage'
import { buildSaveQuestions, dbQuestionsToEditor, downloadQuizJson, parseImportedQuiz } from '../../lib/quizIO'
import { StatusBadge } from './statusBadge'

export default function QuizList() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const [quizzes, setQuizzes] = useState(null)
  const [error, setError] = useState(null)
  const [busyId, setBusyId] = useState(null)
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const alive = useRef(true)

  const load = async () => {
    const { data, error: err } = await supabase.from('quizzes').select('*').order('created_at', { ascending: false })
    if (!alive.current) return
    if (err) setError(friendlyError(err))
    else setQuizzes(data ?? [])
  }
  useEffect(() => {
    alive.current = true
    load()
    return () => {
      alive.current = false
    }
  }, [])

  const remove = async (q) => {
    if (!confirm(`Delete "${q.title}" and all its questions and results?`)) return
    setError(null)
    const { data: qs } = await supabase.from('questions').select('image_url, options').eq('quiz_id', q.id)
    const { error: err } = await supabase.from('quizzes').delete().eq('id', q.id)
    if (err) return setError(friendlyError(err))
    const paths = [...collectImageUrls(qs)].map((u) => extractStoragePath(u, user?.id)).filter(Boolean)
    if (paths.length) supabase.storage.from('quiz-images').remove(paths).catch(() => {})
    load()
  }

  const duplicate = async (q) => {
    setError(null)
    setBusyId(q.id)
    try {
      const { data: qs, error: qErr } = await supabase.from('questions').select('*, question_keys(key)').eq('quiz_id', q.id).order('idx')
      if (qErr) throw qErr
      if (!qs?.length) throw new Error('no_questions')
      const editorQs = dbQuestionsToEditor(qs).map((item) => ({ ...item, id: crypto.randomUUID() }))
      const { error: saveErr } = await supabase.rpc('save_quiz', {
        p_quiz_id: null,
        p_title: `${q.title} (Copy)`.slice(0, 80),
        p_description: q.description ?? '',
        p_settings: q.settings ?? {},
        p_questions: buildSaveQuestions(editorQs),
      })
      if (saveErr) throw saveErr
      await load()
    } catch (err) {
      setError(friendlyError(err))
    } finally {
      setBusyId(null)
    }
  }

  const exportQuiz = async (q) => {
    setError(null)
    try {
      const { data: qs, error: qErr } = await supabase.from('questions').select('*, question_keys(key)').eq('quiz_id', q.id).order('idx')
      if (qErr) throw qErr
      downloadQuizJson({
        title: q.title,
        description: q.description ?? '',
        settings: q.settings ?? {},
        questions: dbQuestionsToEditor(qs),
      })
    } catch (err) {
      setError(friendlyError(err))
    }
  }

  const importQuiz = async (e) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    setError(null)
    setBusyId('import')
    try {
      const imported = parseImportedQuiz(await f.text())
      const { data: newId, error: saveErr } = await supabase.rpc('save_quiz', {
        p_quiz_id: null,
        p_title: imported.title,
        p_description: imported.description,
        p_settings: imported.settings,
        p_questions: buildSaveQuestions(imported.questions),
      })
      if (saveErr) throw saveErr
      if (newId) navigate(`/admin/quizzes/${newId}/edit`)
      else await load()
    } catch (err) {
      setError(friendlyError(err))
    } finally {
      setBusyId(null)
    }
  }

  if (!quizzes) return <p className="muted">Loading…</p>
  const term = query.trim().toLowerCase()
  const filtered = quizzes.filter((q) => {
    if (statusFilter !== 'all' && q.status !== statusFilter) return false
    if (!term) return true
    return (
      q.title.toLowerCase().includes(term) ||
      q.join_code.toLowerCase().includes(term) ||
      (q.description ?? '').toLowerCase().includes(term)
    )
  })
  const counts = {
    all: quizzes.length,
    draft: quizzes.filter((q) => q.status === 'draft').length,
    lobby: quizzes.filter((q) => q.status === 'lobby').length,
    live: quizzes.filter((q) => q.status === 'live').length,
    finished: quizzes.filter((q) => q.status === 'finished').length,
  }

  return (
    <>
      <div className="row wrap">
        <h1>My Quizzes</h1>
        <div className="actions">
          <label className="abtn">
            {busyId === 'import' ? 'Importing…' : '⬆ Import JSON'}
            <input type="file" accept="application/json,.json" hidden disabled={busyId === 'import'} onChange={importQuiz} />
          </label>
          <Link className="abtn primary" to="/admin/quizzes/new">+ New quiz</Link>
        </div>
      </div>
      {error && <p className="error-text">{error}</p>}
      {quizzes.length > 0 && (
        <div className="filter-bar">
          <input
            type="search"
            className="filter-search"
            placeholder="Search by title, code, or description…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <div className="filter-pills">
            {['all', 'draft', 'lobby', 'live', 'finished'].map((st) => (
              <button
                key={st}
                type="button"
                className={`abtn small ${statusFilter === st ? 'primary' : ''}`}
                onClick={() => setStatusFilter(st)}
              >
                {st[0].toUpperCase() + st.slice(1)} ({counts[st]})
              </button>
            ))}
          </div>
        </div>
      )}
      {quizzes.length === 0 && <p className="muted">Nothing here yet.</p>}
      {quizzes.length > 0 && filtered.length === 0 && <p className="muted">No quizzes match your filter.</p>}
      {filtered.map((q) => (
        <div className="card row wrap" key={q.id}>
          <div>
            <b>{q.title}</b> <StatusBadge status={q.status} />
            <div className="muted">Code <code>{q.join_code}</code> · {q.description || 'No description'}</div>
          </div>
          <div className="actions">
            <Link className="abtn" to={`/admin/quizzes/${q.id}/edit`}>Edit</Link>
            <button className="abtn" disabled={busyId === q.id} onClick={() => duplicate(q)}>
              {busyId === q.id ? '…' : 'Duplicate'}
            </button>
            <button className="abtn" onClick={() => exportQuiz(q)}>Export</button>
            <Link className="abtn primary" to={`/admin/quizzes/${q.id}/host`}>Host</Link>
            <button className="abtn danger" onClick={() => remove(q)}>Delete</button>
          </div>
        </div>
      ))}
    </>
  )
}

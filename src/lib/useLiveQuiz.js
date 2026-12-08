import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'

// Shared realtime state for a quiz. Hosts also get answers + answer keys; players get the
// questions the server lets them see (RLS reveals only up to the current question).
export function useLiveQuiz(quizId, { isHost = false } = {}) {
  const [quiz, setQuiz] = useState(null)
  const [quizLoaded, setQuizLoaded] = useState(false)
  const [players, setPlayers] = useState([])
  const [playersLoaded, setPlayersLoaded] = useState(false)
  const [questions, setQuestions] = useState([])
  const [answers, setAnswers] = useState([])
  const [offset, setOffset] = useState(0)
  const [error, setError] = useState(null)
  const debounce = useRef({})
  const alive = useRef(true)
  const currentQidRef = useRef(null)

  const loadQuiz = useCallback(async () => {
    const { data, error: e } = await supabase.from('quizzes').select('*').eq('id', quizId).maybeSingle()
    if (!alive.current) return
    if (e) setError(e)
    else setQuiz(data)
    setQuizLoaded(true)
  }, [quizId])

  const loadPlayers = useCallback(async () => {
    const { data } = await supabase.from('players').select('*').eq('quiz_id', quizId)
    if (!alive.current) return
    if (data) {
      setPlayers(data)
      setPlayersLoaded(true)
    }
  }, [quizId])

  const loadAnswers = useCallback(async (questionId = null) => {
    let query = supabase.from('answers').select('*').eq('quiz_id', quizId)
    if (questionId) query = query.eq('question_id', questionId)
    const { data } = await query
    if (!alive.current || !data) return
    if (questionId) {
      setAnswers((prev) => [...prev.filter((a) => a.question_id !== questionId), ...data])
    } else {
      setAnswers(data)
    }
  }, [quizId])

  const loadQuestions = useCallback(async () => {
    const { data } = await supabase.from('questions').select('*').eq('quiz_id', quizId).order('idx')
    if (!alive.current) return
    if (data) setQuestions(data)
  }, [quizId])

  const currentQid = quiz?.status === 'live' ? questions.find((x) => x.idx === quiz.current_index)?.id ?? null : null
  useEffect(() => {
    currentQidRef.current = currentQid
  }, [currentQid])

  useEffect(() => {
    alive.current = true
    setQuizLoaded(false)
    setPlayersLoaded(false)
    const later = (name, fn) => {
      clearTimeout(debounce.current[name])
      debounce.current[name] = setTimeout(fn, 150)
    }
    const timers = debounce.current

    const t0 = Date.now()
    supabase.rpc('server_time').then(({ data }) => {
      if (alive.current && data) setOffset(new Date(data).getTime() - (t0 + Date.now()) / 2)
    })
    loadQuiz()
    loadPlayers()
    if (isHost) {
      loadAnswers()
      loadQuestions()
    }

    const filter = { schema: 'public', event: '*' }
    let channel = supabase
      .channel(`quiz-${quizId}`)
      .on('postgres_changes', { ...filter, table: 'quizzes', filter: `id=eq.${quizId}` }, (p) => {
        if (p.eventType === 'DELETE') setQuiz(null)
        else if (p.new?.id) setQuiz(p.new)
      })
      .on('postgres_changes', { ...filter, table: 'players', filter: `quiz_id=eq.${quizId}` }, () =>
        later('players', loadPlayers),
      )
    if (isHost) {
      channel = channel.on('postgres_changes', { ...filter, table: 'answers', filter: `quiz_id=eq.${quizId}` }, (p) => {
        if (p.eventType === 'INSERT' || p.eventType === 'UPDATE') {
          if (p.new?.id) {
            setAnswers((prev) => {
              const i = prev.findIndex((a) => a.id === p.new.id)
              if (i === -1) return [...prev, p.new]
              const next = [...prev]
              next[i] = p.new
              return next
            })
            return
          }
        } else if (p.eventType === 'DELETE' && p.old?.id) {
          setAnswers((prev) => prev.filter((a) => a.id !== p.old.id))
          return
        }
        later('answers', () => loadAnswers(currentQidRef.current))
      })
    }
    channel.subscribe()

    // Safety net in case a realtime message is dropped.
    const poll = setInterval(() => {
      loadQuiz()
      loadPlayers()
      if (isHost) loadAnswers(currentQidRef.current)
    }, 6000)

    return () => {
      alive.current = false
      clearInterval(poll)
      Object.values(timers).forEach(clearTimeout)
      supabase.removeChannel(channel)
    }
  }, [quizId, isHost, loadQuiz, loadPlayers, loadAnswers, loadQuestions])

  // Players: refetch visible questions whenever the quiz moves forward.
  const idx = quiz?.current_index
  const status = quiz?.status
  const phase = quiz?.phase
  useEffect(() => {
    if (!isHost && status && status !== 'lobby' && status !== 'draft') loadQuestions()
  }, [isHost, idx, status, loadQuestions])

  // Host: refresh answers when resetting to lobby, revealing (to pick up streak bonuses), or finishing.
  useEffect(() => {
    if (!isHost || !status) return
    if (status === 'finished' || status === 'lobby') loadAnswers()
    else if (status === 'live' && phase === 'reveal' && currentQid) loadAnswers(currentQid)
  }, [isHost, status, phase, currentQid, loadAnswers])

  return { quiz, quizLoaded, setQuiz, players, playersLoaded, questions, answers, offset, error, reloadQuestions: loadQuestions, reloadQuiz: loadQuiz }
}

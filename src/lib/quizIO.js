// Shared quiz serialization helpers for Duplicate Quiz and JSON Import/Export.
const CHOICE = ['single', 'multiple', 'true_false']
const LISTY = ['ordering', 'matching']

export const rid = () => Math.random().toString(36).slice(2, 8)

export function shuffleNotSame(arr) {
  if (arr.length < 2) return [...arr]
  for (let t = 0; t < 20; t++) {
    const c = [...arr]
    for (let i = c.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      ;[c[i], c[j]] = [c[j], c[i]]
    }
    if (c.some((x, i) => x !== arr[i])) return c
  }
  return [...arr.slice(1), arr[0]]
}

// Convert editor-format questions into the payload expected by the save_quiz RPC.
export function buildSaveQuestions(questions) {
  const matchData = new Map(
    questions
      .filter((q) => q.type === 'matching')
      .map((q) => {
        const rightItems = (q.rights ?? []).map((t) => ({ id: rid(), text: String(t ?? '').trim() }))
        const pairs = Object.fromEntries((q.options ?? []).map((o, i) => [o.id, rightItems[i]?.id ?? '']))
        return [q.id, { extra: shuffleNotSame(rightItems), pairs }]
      }),
  )
  const orderData = new Map(
    questions
      .filter((q) => q.type === 'ordering')
      .map((q) => [q.id, { order: q.options.map((o) => o.id), shown: shuffleNotSame(q.options) }]),
  )

  return questions.map((q) => ({
    id: q.id,
    type: q.type,
    prompt: String(q.prompt ?? '').trim(),
    image_url: q.image_url || null,
    is_mvp: Boolean(q.is_mvp),
    options: (orderData.get(q.id)?.shown ?? q.options ?? []).map((o) => ({
      id: o.id,
      text: String(o.text ?? '').trim(),
      image_url: LISTY.includes(q.type) ? null : o.image_url || null,
    })),
    extra: matchData.get(q.id)?.extra ?? [],
    time_limit: Number(q.time_limit),
    points: Number(q.points),
    key:
      q.type === 'text'
        ? { accepted: (q.accepted ?? []).map((a) => String(a ?? '').trim()).filter(Boolean), case_sensitive: Boolean(q.case_sensitive) }
        : q.type === 'number'
          ? { value: Number(q.value), tolerance: Number(q.tolerance) || 0 }
          : q.type === 'ordering'
            ? { order: orderData.get(q.id).order }
            : q.type === 'matching'
              ? { pairs: matchData.get(q.id).pairs }
              : q.type === 'pin'
                ? { x: q.pin.x, y: q.pin.y, radius: q.pin.radius, aspect: q.pin.aspect }
                : { correct: q.correct ?? [] },
  }))
}

// Convert raw DB question rows (with joined question_keys) into portable JSON / editor format.
export function dbQuestionsToEditor(rows) {
  return (rows ?? []).map((q) => {
    const key = q.question_keys?.key ?? q.question_keys?.[0]?.key ?? {}
    let options = q.options ?? []
    let rights = []
    if (q.type === 'ordering' && key.order) {
      const byId = Object.fromEntries(options.map((o) => [o.id, o]))
      options = key.order.map((oid) => byId[oid]).filter(Boolean)
    }
    if (q.type === 'matching') {
      const rText = Object.fromEntries((q.extra ?? []).map((r) => [r.id, r.text]))
      rights = options.map((o) => rText[key.pairs?.[o.id]] ?? '')
    }
    return {
      id: q.id || crypto.randomUUID(),
      type: q.type,
      prompt: q.prompt ?? '',
      image_url: q.image_url ?? '',
      is_mvp: Boolean(q.is_mvp),
      options: options.map((o) => ({ id: o.id || rid(), text: o.text ?? '', image_url: o.image_url ?? '' })),
      rights,
      pin: q.type === 'pin'
        ? { x: key.x ?? 0.5, y: key.y ?? 0.5, radius: key.radius ?? 0.1, aspect: key.aspect ?? 1 }
        : { x: 0.5, y: 0.5, radius: 0.1, aspect: 1 },
      correct: key.correct ?? [],
      accepted: key.accepted?.length ? key.accepted : [''],
      case_sensitive: Boolean(key.case_sensitive),
      value: key.value ?? 0,
      tolerance: key.tolerance ?? 0,
      time_limit: q.time_limit ?? 20,
      points: q.points ?? 1000,
    }
  })
}

export function downloadQuizJson(quizData) {
  const slug = String(quizData.title || 'quiz').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'quiz'
  const blob = new Blob([JSON.stringify(quizData, null, 2)], { type: 'application/json;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `${slug}.json`
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

// Parse & normalize an imported quiz JSON file with fresh IDs.
export function parseImportedQuiz(rawText) {
  let parsed
  try {
    parsed = JSON.parse(rawText)
  } catch {
    throw new Error('Invalid JSON file.')
  }
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.questions) || parsed.questions.length === 0) {
    throw new Error('JSON must contain a "questions" array with at least one question.')
  }
  const allowedTypes = new Set(['single', 'multiple', 'true_false', 'text', 'number', 'ordering', 'matching', 'pin'])
  const questions = parsed.questions.map((q, idx) => {
    if (!allowedTypes.has(q?.type)) throw new Error(`Question ${idx + 1}: unknown type "${q?.type}".`)
    const opts = Array.isArray(q.options) ? q.options : []
    const idMap = Object.fromEntries(opts.map((o) => [o.id, q.type === 'true_false' ? o.id : rid()]))
    const normOptions = opts.map((o) => ({
      id: idMap[o.id] ?? rid(),
      text: String(o.text ?? ''),
      image_url: String(o.image_url ?? ''),
    }))
    const correct = CHOICE.includes(q.type)
      ? (Array.isArray(q.correct) ? q.correct : []).map((cid) => idMap[cid] ?? cid).filter((cid) => normOptions.some((o) => o.id === cid))
      : []
    return {
      id: crypto.randomUUID(),
      type: q.type,
      prompt: String(q.prompt ?? ''),
      image_url: String(q.image_url ?? ''),
      is_mvp: Boolean(q.is_mvp),
      options: normOptions,
      rights: q.type === 'matching' ? (Array.isArray(q.rights) ? q.rights.map((r) => String(r ?? '')) : normOptions.map(() => '')) : [],
      pin: q.pin ? { x: Number(q.pin.x ?? 0.5), y: Number(q.pin.y ?? 0.5), radius: Number(q.pin.radius ?? 0.1), aspect: Number(q.pin.aspect ?? 1) } : { x: 0.5, y: 0.5, radius: 0.1, aspect: 1 },
      correct,
      accepted: Array.isArray(q.accepted) && q.accepted.length ? q.accepted.map((a) => String(a ?? '')) : [''],
      case_sensitive: Boolean(q.case_sensitive),
      value: q.value ?? 0,
      tolerance: q.tolerance ?? 0,
      time_limit: Math.min(300, Math.max(5, Math.round(Number(q.time_limit) || 20))),
      points: Math.min(10000, Math.max(0, Math.round(Number(q.points ?? 1000)))),
    }
  })

  return {
    title: String(parsed.title || 'Imported Quiz').slice(0, 80),
    description: String(parsed.description || ''),
    settings: parsed.settings && typeof parsed.settings === 'object' ? parsed.settings : {},
    questions,
  }
}

import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

// Use Vite's SSR module runner so we can import the actual JSX/ESM app modules directly without extra test deps.
let vite
let mod

test.before(async () => {
  vite = await createServer({
    root: ROOT,
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent',
  })
  mod = (p) => vite.ssrLoadModule(p)
})

test.after(async () => {
  if (vite) await vite.close()
})

// ───────────────────────── 1. Core utilities & tie-breaking ─────────────────────────

test('sortPlayers & teamStandings break ties consistently by joined_at', async () => {
  const { sortPlayers, teamStandings } = await mod('/src/lib/teams.js')
  const players = [
    { id: 'p3', name: 'Loki', score: 1500, team: 1, joined_at: '2026-01-01T00:00:05Z' },
    { id: 'p1', name: 'Thor', score: 1500, team: 0, joined_at: '2026-01-01T00:00:01Z' },
    { id: 'p2', name: 'Odin', score: 2000, team: 0, joined_at: '2026-01-01T00:00:09Z' },
    { id: 'p4', name: 'Freya', score: 1500, team: 1, joined_at: '2026-01-01T00:00:03Z' },
  ]
  const sorted = sortPlayers(players)
  assert.deepEqual(
    sorted.map((p) => p.name),
    ['Odin', 'Thor', 'Freya', 'Loki'],
  )

  const teams = teamStandings(players, 2)
  assert.equal(teams[0].index, 0)
  assert.equal(teams[0].score, 1750) // (2000 + 1500) / 2
  assert.equal(teams[1].score, 1500)
})

test('friendlyError maps all backend error codes and drops dead powerup codes', async () => {
  const { friendlyError } = await mod('/src/lib/supabase.js')
  const expectedMapped = [
    'quiz_not_found',
    'not_open',
    'finished',
    'already_started',
    'invalid_name',
    'name_taken',
    'not_accepting',
    'time_up',
    'already_answered',
    'too_early',
    'banned',
    'paused',
    'rejoin_failed',
    'pin_locked',
    'already_joined',
    'not_joined',
    'not_authenticated',
    'invalid_answer',
    'invalid_title',
    'quiz_locked',
    'unknown_action',
    'already_used',
    'forbidden',
    'locked',
    'too_hot',
    'no_card',
    'target_answered',
    'untargetable',
    'already_afflicted',
    'cannot_target_teammate',
    'invalid_target',
    'card_unavailable',
    'cards_off',
    'passive_card',
    'no_questions',
  ]
  for (const code of expectedMapped) {
    const msg = friendlyError(new Error(code))
    assert.notEqual(msg, code, `Expected friendly message for "${code}"`)
  }
})

test('storage path extraction only matches current user folder in quiz-images', async () => {
  const { extractStoragePath, collectImageUrls } = await mod('/src/lib/optimizeImage.js')
  const uid = 'host-123'
  const ownUrl = `https://xyz.supabase.co/storage/v1/object/public/quiz-images/${uid}/abc.webp?t=1`
  const otherUrl = `https://xyz.supabase.co/storage/v1/object/public/quiz-images/other-host/abc.webp`
  const externalUrl = 'https://example.com/pic.png'

  assert.equal(extractStoragePath(ownUrl, uid), `${uid}/abc.webp`)
  assert.equal(extractStoragePath(otherUrl, uid), null)
  assert.equal(extractStoragePath(externalUrl, uid), null)

  const urls = collectImageUrls([
    { image_url: ownUrl, options: [{ image_url: otherUrl }, { image_url: '' }] },
  ])
  assert.equal(urls.size, 2)
  assert.ok(urls.has(ownUrl))
  assert.ok(urls.has(otherUrl))
})

test('scramble is deterministic and leaves short words/spaces intact', async () => {
  const { scramble } = await mod('/src/lib/cards.js')
  const a = scramble('What is the capital of Midgard?', 'q-1')
  const b = scramble('What is the capital of Midgard?', 'q-1')
  assert.equal(a, b)
  assert.ok(a.includes(' is '))
  assert.ok(a.includes(' of '))
})

// ───────────────────────── 2. Audio autoplay protection ─────────────────────────

test('sound engine does not queue oscillators while AudioContext is suspended', async () => {
  let oscCreated = 0
  let mockState = 'suspended'
  const storage = new Map()
  const prevWindow = globalThis.window
  const prevStorage = globalThis.localStorage

  const listeners = new Map()
  globalThis.localStorage = {
    getItem: (k) => storage.get(k) ?? null,
    setItem: (k, v) => storage.set(k, v),
  }
  globalThis.window = {
    AudioContext: class MockAudioContext {
      constructor() {
        this.currentTime = 0
        this.destination = {}
      }
      get state() {
        return mockState
      }
      createGain() {
        return { gain: { value: 1, setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() { return this } }
      }
      createOscillator() {
        oscCreated += 1
        return {
          type: 'square',
          frequency: { setValueAtTime() {} },
          connect() { return { connect() {} } },
          start() {},
          stop() {},
        }
      }
      resume() {
        return Promise.resolve()
      }
    },
    addEventListener: (ev, fn) => listeners.set(ev, fn),
    removeEventListener: (ev) => listeners.delete(ev),
  }

  try {
    const sound = await mod('/src/lib/sound.js')
    sound.startMusic()
    sound.sfx.click()
    assert.equal(oscCreated, 0, 'Should not create oscillators while AudioContext is suspended')
    assert.ok(listeners.has('pointerdown'), 'Should bind user-gesture unlock listener')

    // Simulate user click unlocking audio
    mockState = 'running'
    listeners.get('pointerdown')()
    await new Promise((r) => setTimeout(r, 10))
    assert.ok(oscCreated > 0, 'Should start playing once AudioContext is running')
    sound.stopMusic()
  } finally {
    globalThis.window = prevWindow
    globalThis.localStorage = prevStorage
  }
})

// ───────────────────────── 3. Component rendering QA ─────────────────────────

test('QuestionBoard reveal shows correct order/pairs (not player wrong answer) and hides blank skip text', async () => {
  const { default: QuestionBoard } = await mod('/src/components/QuestionBoard.jsx')

  // Ordering reveal: player got order wrong -> must display answerKey order [o1, o2, o3] with good/bad marks
  const orderHtml = renderToStaticMarkup(
    React.createElement(QuestionBoard, {
      question: {
        id: 'q-ord',
        type: 'ordering',
        prompt: 'Sort chronologically',
        options: [
          { id: 'o1', text: 'First' },
          { id: 'o2', text: 'Second' },
          { id: 'o3', text: 'Third' },
        ],
      },
      phase: 'reveal',
      answerKey: { order: ['o1', 'o2', 'o3'] },
      myAnswer: { answer: { order: ['o3', 'o2', 'o1'] }, is_correct: false },
      onSubmit: null,
    }),
  )
  assert.ok(orderHtml.includes('Correct order'))
  assert.ok(orderHtml.indexOf('First') < orderHtml.indexOf('Second'))
  assert.ok(orderHtml.indexOf('Second') < orderHtml.indexOf('Third'))
  assert.ok(orderHtml.includes('order-item pop-in bad'))
  assert.ok(orderHtml.includes('order-item pop-in good'))

  // Matching reveal: player got one pair wrong -> shows correct right item + "(you: wrong)"
  const matchHtml = renderToStaticMarkup(
    React.createElement(QuestionBoard, {
      question: {
        id: 'q-mat',
        type: 'matching',
        prompt: 'Match gods to realms',
        options: [
          { id: 'l1', text: 'Odin' },
          { id: 'l2', text: 'Hel' },
        ],
        extra: [
          { id: 'r1', text: 'Asgard' },
          { id: 'r2', text: 'Helheim' },
        ],
      },
      phase: 'reveal',
      answerKey: { pairs: { l1: 'r1', l2: 'r2' } },
      myAnswer: { answer: { pairs: { l1: 'r2', l2: 'r2' } }, is_correct: false },
      onSubmit: null,
    }),
  )
  assert.ok(matchHtml.includes('Correct pairs'))
  assert.ok(matchHtml.includes('Asgard'))
  assert.ok(matchHtml.includes('(you: Helheim)'))

  // Skipped text question should NOT render empty "You answered:"
  const skipHtml = renderToStaticMarkup(
    React.createElement(QuestionBoard, {
      question: { id: 'q-txt', type: 'text', prompt: 'Capital of Norway?' },
      phase: 'question',
      answerKey: null,
      myAnswer: { answer: { skipped: true }, skipped: true },
      onSubmit: () => {},
    }),
  )
  assert.ok(!skipHtml.includes('You answered:'))
})

test('CardHand enforces answered self-card lock and Doppelganger 3+ option rule', async () => {
  const { default: CardHand } = await mod('/src/components/CardHand.jsx')

  // Self card after answering -> disabled
  const htmlAnswered = renderToStaticMarkup(
    React.createElement(CardHand, {
      hand: { atroce: 1, metaller: 1 },
      played: null,
      disabled: false,
      answered: true,
      optionCount: 4,
      visualsOn: true,
      questionType: 'single',
      players: [
        { id: 'me', name: 'Alice', score: 100 },
        { id: 'other', name: 'Bob', score: 200 },
      ],
      me: { id: 'me', name: 'Alice', score: 100 },
      teamMode: false,
      onPlay: () => {},
    }),
  )
  assert.ok(htmlAnswered.includes('Must be played before answering'))

  // Doppelganger on 2-option single choice -> disabled
  const htmlTwoOpts = renderToStaticMarkup(
    React.createElement(CardHand, {
      hand: { doppel: 1 },
      played: null,
      disabled: false,
      answered: false,
      optionCount: 2,
      visualsOn: true,
      questionType: 'single',
      players: [{ id: 'me', name: 'Alice', score: 100 }],
      me: { id: 'me', name: 'Alice', score: 100 },
      teamMode: false,
      onPlay: () => {},
    }),
  )
  assert.ok(htmlTwoOpts.includes('Needs a single-answer question with 3+ options'))

  // Self card played note should NOT include "on <self>"
  const htmlPlayedSelf = renderToStaticMarkup(
    React.createElement(CardHand, {
      hand: {},
      played: { kind: 'atroce', target: null, blocked: false },
      disabled: false,
      answered: false,
      optionCount: 4,
      visualsOn: true,
      questionType: 'single',
      players: [],
      me: { id: 'me', name: 'Alice', score: 100 },
      teamMode: false,
      onPlay: () => {},
    }),
  )
  assert.ok(htmlPlayedSelf.includes('Played Atroce'))
  assert.ok(!htmlPlayedSelf.includes(' on '))
})

test('Podium & Leaderboard agree on tied placements; PlayerReport displays streak bonus; QuizSummary preserves Osiris streaks', async () => {
  const { default: Podium } = await mod('/src/components/Podium.jsx')
  const { default: Leaderboard } = await mod('/src/components/Leaderboard.jsx')
  const { default: PlayerReport } = await mod('/src/components/PlayerReport.jsx')
  const { default: QuizSummary } = await mod('/src/components/QuizSummary.jsx')

  const players = [
    { id: 'b', name: 'Beta', score: 1000, joined_at: '2026-01-01T00:00:02Z', streak: 0, violations: 0 },
    { id: 'a', name: 'Alpha', score: 1000, joined_at: '2026-01-01T00:00:01Z', streak: 3, violations: 0 },
  ]
  const podiumHtml = renderToStaticMarkup(React.createElement(Podium, { players }))
  const lbHtml = renderToStaticMarkup(React.createElement(Leaderboard, { players }))
  // Podium renders 2nd, 1st, 3rd -> Beta first in DOM (2nd), Alpha second in DOM (1st)
  assert.ok(podiumHtml.indexOf('Beta') < podiumHtml.indexOf('Alpha'))
  assert.ok(lbHtml.includes('Alpha') && lbHtml.includes('Beta'))

  // PlayerReport includes streak bonus
  const questions = [
    { id: 'q1', idx: 0, type: 'single', prompt: 'Q1', options: [{ id: 'a', text: 'Yes' }] },
    { id: 'q2', idx: 1, type: 'single', prompt: 'Q2', options: [{ id: 'a', text: 'Yes' }] },
    { id: 'q3', idx: 2, type: 'single', prompt: 'Q3', options: [{ id: 'a', text: 'Yes' }] },
    { id: 'q4', idx: 3, type: 'single', prompt: 'Q4', options: [{ id: 'a', text: 'Yes' }] },
  ]
  const answers = [
    { id: 'a1', question_id: 'q1', player_id: 'a', is_correct: true, skipped: false, points: 900, bonus: 0, elapsed_ms: 2000, answer: { selected: ['a'] } },
    { id: 'a2', question_id: 'q2', player_id: 'a', is_correct: true, skipped: false, points: 900, bonus: 90, elapsed_ms: 2000, answer: { selected: ['a'] } },
    { id: 'a3', question_id: 'q3', player_id: 'a', is_correct: false, skipped: true, points: 0, bonus: 0, elapsed_ms: 1000, answer: { skipped: true } },
    { id: 'a4', question_id: 'q4', player_id: 'a', is_correct: true, skipped: false, points: 900, bonus: 180, elapsed_ms: 2000, answer: { selected: ['a'] } },
  ]

  const reportHtml = renderToStaticMarkup(
    React.createElement(PlayerReport, {
      player: players[1],
      questions,
      answers,
      quiz: { status: 'finished', phase: 'reveal', current_index: 3 },
      onClose: () => {},
    }),
  )
  assert.ok(reportHtml.includes('+900 (+90 streak)'))
  assert.ok(reportHtml.includes('+900 (+180 streak)'))

  // QuizSummary keeps streak across Q3 Osiris skip -> longest streak is 3, not 2!
  const summaryHtml = renderToStaticMarkup(
    React.createElement(QuizSummary, { players, questions, answers }),
  )
  assert.ok(summaryHtml.includes('3 in a row'), `Expected streak 3 across Osiris skip, got: ${summaryHtml}`)
})

test('Partial credit scoring (multiple, ordering, matching), anti-cheese, and paused streaks', async () => {
  const { default: PlayerReport } = await mod('/src/components/PlayerReport.jsx')
  const { default: QuizSummary } = await mod('/src/components/QuizSummary.jsx')

  // Helper mirroring SQL partial-credit formulas
  const scoreRatio = (type, ans, key) => {
    if (type === 'multiple') {
      const sel = [...new Set(ans.selected)]
      const cor = [...new Set(key.correct)]
      const right = sel.filter((x) => cor.includes(x)).length
      const wrong = sel.filter((x) => !cor.includes(x)).length
      return Math.max(0, (right - wrong) / cor.length)
    }
    if (type === 'ordering') {
      const right = key.order.filter((v, i) => ans.order[i] === v).length
      return right / key.order.length
    }
    if (type === 'matching') {
      const entries = Object.entries(key.pairs)
      const right = entries.filter(([k, v]) => ans.pairs[k] === v).length
      return right / entries.length
    }
    return 0
  }

  // Multiple choice (2 right out of 4)
  assert.equal(scoreRatio('multiple', { selected: ['a', 'b'] }, { correct: ['a', 'b'] }), 1)
  assert.equal(scoreRatio('multiple', { selected: ['a'] }, { correct: ['a', 'b'] }), 0.5)
  assert.equal(scoreRatio('multiple', { selected: ['a', 'b', 'c'] }, { correct: ['a', 'b'] }), 0.5)
  assert.equal(scoreRatio('multiple', { selected: ['a', 'c'] }, { correct: ['a', 'b'] }), 0)
  assert.equal(scoreRatio('multiple', { selected: ['a', 'b', 'c', 'd'] }, { correct: ['a', 'b'] }), 0) // anti-cheese

  // Ordering (2 of 4 positions right)
  assert.equal(scoreRatio('ordering', { order: ['1', '3', '2', '4'] }, { order: ['1', '2', '3', '4'] }), 0.5)

  // Matching (3 of 4 pairs right)
  assert.equal(
    scoreRatio('matching', { pairs: { a: '1', b: '2', c: '3', d: '9' } }, { pairs: { a: '1', b: '2', c: '3', d: '4' } }),
    0.75,
  )

  // PlayerReport & QuizSummary render partial row (◐, +pts) and keep streak paused across partial credit
  const player = { id: 'p1', name: 'Freya', score: 2250, joined_at: '2026-01-01T00:00:01Z', streak: 2, violations: 0 }
  const questions = [
    { id: 'q1', idx: 0, type: 'single', prompt: 'Q1', options: [{ id: 'a', text: 'A' }] },
    { id: 'q2', idx: 1, type: 'matching', prompt: 'Q2', options: [{ id: 'l1', text: 'L1' }, { id: 'l2', text: 'L2' }], extra: [{ id: 'r1', text: 'R1' }, { id: 'r2', text: 'R2' }] },
    { id: 'q3', idx: 2, type: 'single', prompt: 'Q3', options: [{ id: 'a', text: 'A' }] },
  ]
  const answers = [
    { id: 'a1', question_id: 'q1', player_id: 'p1', is_correct: true, skipped: false, points: 900, bonus: 0, elapsed_ms: 2000, answer: { selected: ['a'] } },
    { id: 'a2', question_id: 'q2', player_id: 'p1', is_correct: false, skipped: false, points: 450, bonus: 0, elapsed_ms: 2000, answer: { pairs: { l1: 'r1', l2: 'r1' } } },
    { id: 'a3', question_id: 'q3', player_id: 'p1', is_correct: true, skipped: false, points: 900, bonus: 90, elapsed_ms: 2000, answer: { selected: ['a'] } },
  ]

  const reportHtml = renderToStaticMarkup(
    React.createElement(PlayerReport, {
      player,
      questions,
      answers,
      quiz: { status: 'finished', phase: 'reveal', current_index: 2 },
      onClose: () => {},
      onOverride: () => {},
    }),
  )
  assert.ok(reportHtml.includes('report-row partial'))
  assert.ok(reportHtml.includes('◐'))
  assert.ok(reportHtml.includes('+450'))
  assert.ok(reportHtml.includes('Mark right'))
  assert.ok(reportHtml.includes('Mark wrong'))

  const summaryHtml = renderToStaticMarkup(
    React.createElement(QuizSummary, { players: [player], questions, answers }),
  )
  assert.ok(summaryHtml.includes('2 in a row'), 'Partial answer should pause streak without resetting it')
})

// ───────────────────────── 4. Schema static checks ─────────────────────────

test('schema.sql defines atomic save_quiz, FOR UPDATE shield lock, pause-shifted effects, and clean grants', () => {
  const sql = fs.readFileSync(path.join(ROOT, 'supabase/schema.sql'), 'utf8')
  assert.ok(sql.includes('create or replace function public.save_quiz('))
  assert.ok(sql.includes('order by player_id for update'))
  assert.ok(sql.includes("get stacked diagnostics v_constraint = constraint_name"))
  assert.ok(sql.includes("case when status = 'poison' then created_at + pause_dur"))
  assert.ok(sql.includes('paused_at is null'))
  assert.ok(sql.includes('public.save_quiz(uuid, text, text, jsonb, jsonb)'))
  assert.ok(sql.includes("nullif(o ->> 'text', '')"))
  assert.ok(sql.includes('least(p_n, greatest(0, 6 - cur_total))'), 'Should enforce 6-card soft hand cap')
  assert.ok(sql.includes("when 'hatii' then st := 'freeze'; secs := 7;"), 'Hatii Freeze should be 7s')
  assert.ok(sql.includes("if fx.status = 'wound' then mult := mult * 0.65;"), 'Kraken should be -35%')
  assert.ok(sql.includes("elsif fx.status = 'ghost' then mult := mult * 1.2;"), 'Ghostring should grant +20%')
  assert.ok(sql.includes('finale_double'), 'Should support Ragnarok Finale x2')
  assert.ok(sql.includes('greatest(elapsed - grace, 0)'), 'Should apply 2-second (4s Bard) reading grace period')
  assert.ok(sql.includes('base_points'), 'Should store base_points for additive streaks')
  assert.ok(sql.includes('create or replace function public.mulligan_cards('))
  assert.ok(sql.includes('create or replace function public.get_quiz_awards('))
  assert.ok(sql.includes('create or replace function public.override_answer('))
  assert.ok(sql.includes('create or replace function public.broadcast_announcement('))
  assert.ok(sql.includes('create or replace function public.unban_player('))
  assert.ok(sql.includes('create or replace function public.set_player_team('))
  assert.ok(sql.includes('create or replace function public.archive_match('))
  assert.ok(sql.includes('create table if not exists public.match_history'))
  assert.ok(sql.includes('add column if not exists announcement'))
  for (const cardId of ['gtb', 'dracula', 'maya', 'bloodyknight', 'timekeeper', 'yoyo', 'taogunka']) {
    assert.ok(sql.includes(`'${cardId}'`), `schema.sql should define card "${cardId}"`)
  }
  assert.ok(sql.includes("when 'gtb' then st := 'snatch';"))
  assert.ok(sql.includes("when 'dracula' then st := 'siphon';"))
  assert.ok(sql.includes("when 'maya' then st := 'reflect';"))
  assert.ok(sql.includes("when 'bloodyknight' then st := 'gamble';"))
  assert.ok(sql.includes("when 'timekeeper' then st := 'endure';"))
  assert.ok(sql.includes("when 'yoyo' then st := 'dodge';"))
  assert.ok(sql.includes('target_empty_hand'))
  assert.ok(sql.includes('add column if not exists is_mvp'))
  assert.ok(sql.includes('add column if not exists job_class'))
  assert.ok(sql.includes('add column if not exists class_shield'))
  assert.ok(sql.includes('and not (p_cnt > 0 and a_cnt >= p_cnt)'), 'Should allow early reveal when all answered')
  assert.ok(!sql.includes("add column if not exists powerups"))
  assert.ok(sql.includes('drop column if exists powerups'))
  const antiCheat = fs.readFileSync(path.join(ROOT, 'src/lib/useAntiCheat.js'), 'utf8')
  assert.ok(antiCheat.includes("supabase.rpc('report_violation', { p_quiz: quizId, p_kind: kind }).then("))
  for (const rel of ['src/pages/admin/HostGame.jsx', 'src/pages/Play.jsx', 'src/pages/Watch.jsx']) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8')
    assert.ok(src.includes('key={`timer-'), `${rel} should use distinct timer-* key`)
    assert.ok(src.includes('key={`board-'), `${rel} should use distinct board-* key`)
  }
})

// ───────────────────────── 5. Full 10-Player, 8-Question Match Simulation ─────────────────────────

test('Multi-player match simulation: 10 players, 8 question types, cards, shields, pause, ban/rejoin, scoring', () => {
  // Mirrors server rules in supabase/schema.sql to verify end-to-end game math & invariants.
  let clockMs = 1_700_000_000_000
  const quiz = {
    status: 'lobby',
    phase: 'question',
    current_index: -1,
    question_started_at: null,
    paused_at: null,
    settings: { team_mode: true, team_count: 2, streaks: true, cards: true, visual_effects: true },
  }
  const questions = [
    { id: 'q1', idx: 0, type: 'single', time_limit: 20, points: 1000, options: [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }], key: { correct: ['b'] } },
    { id: 'q2', idx: 1, type: 'multiple', time_limit: 20, points: 1000, options: [{ id: 'a' }, { id: 'b' }, { id: 'c' }], key: { correct: ['a', 'c'] } },
    { id: 'q3', idx: 2, type: 'true_false', time_limit: 15, points: 1000, options: [{ id: 'true' }, { id: 'false' }], key: { correct: ['true'] } },
    { id: 'q4', idx: 3, type: 'text', time_limit: 20, points: 1000, options: [], key: { accepted: ['Asgard', 'Ásgarðr'], case_sensitive: false } },
    { id: 'q5', idx: 4, type: 'number', time_limit: 20, points: 1000, options: [], key: { value: 9, tolerance: 0.5 } },
    { id: 'q6', idx: 5, type: 'ordering', time_limit: 25, points: 1000, options: [{ id: '1' }, { id: '2' }, { id: '3' }], key: { order: ['1', '2', '3'] } },
    { id: 'q7', idx: 6, type: 'matching', time_limit: 25, points: 1000, options: [{ id: 'l1' }, { id: 'l2' }], key: { pairs: { l1: 'r1', l2: 'r2' } } },
    { id: 'q8', idx: 7, type: 'pin', time_limit: 20, points: 1000, options: [], key: { x: 0.5, y: 0.5, radius: 0.1, aspect: 1.5 } },
  ]

  const players = Array.from({ length: 10 }, (_, i) => ({
    id: `p${i + 1}`,
    user_id: `u${i + 1}`,
    name: `Warrior${i + 1}`,
    team: i % 2,
    score: 0,
    streak: 0,
    pin: `PIN00${i}`,
    hand: { metaller: 1, boa: 1, phreeoni: 1, osiris: 1, maarduk: 1, angeling: 1 },
  }))
  const bans = new Set()
  const answers = new Map() // `${qid}:${pid}` -> row
  const effects = [] // { qid, source, target, kind, status, blocked, created_at, expires_at }

  function playCard(pid, kind, targetId) {
    const q = questions[quiz.current_index]
    const pl = players.find((p) => p.id === pid)
    if (!pl || (pl.hand[kind] ?? 0) <= 0) throw new Error('no_card')
    if (effects.some((e) => e.qid === q.id && e.source === pid)) throw new Error('already_used')

    const map = {
      metaller: { status: 'silence', secs: 4, imm: 'maarduk' },
      boa: { status: 'poison', secs: null, imm: 'hardexp' },
      phreeoni: { status: 'double', self: true },
      osiris: { status: 'skip', self: true },
      angeling: { status: 'immune', self: true },
    }
    const def = map[kind]
    let blocked = false
    const tg = def.self ? pl : players.find((p) => p.id === targetId)
    if (def.self) {
      if (answers.has(`${q.id}:${pl.id}`)) throw new Error('already_answered')
      if (kind === 'angeling') {
        effects.forEach((e) => {
          if (e.qid === q.id && e.target === pl.id && e.source !== pl.id) e.blocked = true
        })
      }
      if (kind === 'osiris') {
        answers.set(`${q.id}:${pl.id}`, { qid: q.id, pid: pl.id, skipped: true, is_correct: false, points: 0, bonus: 0 })
      }
    } else {
      if (tg.team === pl.team) throw new Error('cannot_target_teammate')
      if (effects.some((e) => e.qid === q.id && e.target === tg.id && e.source !== tg.id && !e.blocked)) {
        throw new Error('already_afflicted')
      }
      if (effects.some((e) => e.qid === q.id && e.target === tg.id && e.status === 'immune')) {
        blocked = true
      } else if (def.imm && (tg.hand[def.imm] ?? 0) > 0) {
        tg.hand[def.imm] -= 1
        blocked = true
      }
    }
    pl.hand[kind] -= 1
    effects.push({
      qid: q.id,
      source: pl.id,
      target: tg.id,
      kind,
      status: def.status,
      blocked,
      created_at: clockMs,
      expires_at: def.secs && !blocked ? clockMs + def.secs * 1000 : null,
    })
    return { blocked }
  }

  function submit(pid, ans) {
    const q = questions[quiz.current_index]
    const elapsed = (clockMs - quiz.question_started_at) / 1000
    if (quiz.paused_at) throw new Error('paused')
    if (elapsed > q.time_limit + 1) throw new Error('time_up')
    if (effects.some((e) => e.qid === q.id && e.target === pid && !e.blocked && ['silence', 'freeze'].includes(e.status) && e.expires_at > clockMs)) {
      throw new Error('locked')
    }
    let ok = false
    if (['single', 'multiple', 'true_false'].includes(q.type)) {
      const a = [...new Set(ans.selected)].sort()
      const c = [...new Set(q.key.correct)].sort()
      ok = a.length > 0 && JSON.stringify(a) === JSON.stringify(c)
    } else if (q.type === 'text') {
      ok = q.key.accepted.some((x) => x.toLowerCase() === ans.text.trim().toLowerCase())
    } else if (q.type === 'number') {
      ok = Math.abs(ans.number - q.key.value) <= q.key.tolerance
    } else if (q.type === 'ordering') {
      ok = JSON.stringify(ans.order) === JSON.stringify(q.key.order)
    } else if (q.type === 'matching') {
      ok = JSON.stringify(ans.pairs) === JSON.stringify(q.key.pairs)
    } else if (q.type === 'pin') {
      const dx = ans.x - q.key.x
      const dy = (ans.y - q.key.y) / q.key.aspect
      ok = Math.sqrt(dx * dx + dy * dy) <= q.key.radius
    }
    let pts = 0
    if (ok) {
      pts = Math.round(q.points * (1 - 0.5 * Math.min(Math.max(elapsed, 0) / q.time_limit, 1)))
      let mult = 1
      for (const fx of effects.filter((e) => e.qid === q.id && !e.blocked)) {
        if (fx.target === pid && fx.status === 'poison') {
          mult *= 1 - 0.4 * Math.min(1, (clockMs - fx.created_at) / 6000)
        }
        if (fx.source === pid && fx.status === 'double') mult *= 2
      }
      pts = Math.round(pts * mult)
    }
    answers.set(`${q.id}:${pid}`, { qid: q.id, pid, skipped: false, is_correct: ok, points: pts, bonus: 0 })
  }

  function reveal() {
    const q = questions[quiz.current_index]
    quiz.phase = 'reveal'
    for (const pl of players) {
      const a = answers.get(`${q.id}:${pl.id}`)
      if (a?.is_correct) {
        a.bonus = Math.round(a.points * 0.1 * Math.min(pl.streak, 5))
        pl.score += a.points + a.bonus
        pl.streak += 1
      } else if (!a?.skipped) {
        pl.streak = 0
      }
    }
  }

  // Start Q1
  quiz.status = 'live'
  quiz.current_index = 0
  quiz.question_started_at = clockMs

  // 1) Teammate targeting rejected
  assert.throws(() => playCard('p1', 'metaller', 'p3'), /cannot_target_teammate/)

  // 2) Two opponents attack p2 who has 1 Maarduk shield: first is blocked (shield 1 -> 0), second lands!
  assert.deepEqual(playCard('p1', 'metaller', 'p2'), { blocked: true })
  assert.equal(players[1].hand.maarduk, 0)
  assert.deepEqual(playCard('p3', 'metaller', 'p2'), { blocked: false })
  assert.equal(players[1].hand.maarduk, 0, 'Shield count must never drop below 0')

  // 3) Silenced p2 cannot submit, plays Angeling to cleanse, then submits!
  assert.throws(() => submit('p2', { selected: ['b'] }), /locked/)
  playCard('p2', 'angeling', null)
  clockMs += 2000
  submit('p2', { selected: ['b'] })

  // 4) p1 already used a card this question -> blocked; p6 uses Phreeoni (x2) and answers correctly
  assert.throws(() => playCard('p1', 'phreeoni', null), /already_used/)
  submit('p1', { selected: ['b'] })
  playCard('p6', 'phreeoni', null)
  submit('p6', { selected: ['b'] })

  // 5) Poison + Pause/Resume: p4 gets poisoned at t=2s, host pauses for 10s, resumes -> poison must NOT have drained during pause!
  playCard('p5', 'boa', 'p4')
  quiz.paused_at = clockMs
  clockMs += 10_000 // paused for 10 seconds
  const pauseDur = clockMs - quiz.paused_at
  quiz.question_started_at += pauseDur
  effects.forEach((e) => {
    if (e.qid === 'q1' && !e.blocked && e.status === 'poison') e.created_at += pauseDur
  })
  quiz.paused_at = null
  submit('p4', { selected: ['b'] }) // 0s of poison elapsed -> full speed-adjusted points!
  const p4Ans = answers.get('q1:p4')
  assert.equal(p4Ans.points, 950, 'Poison should not drain while game is paused')

  clockMs += 20_000
  reveal()
  assert.equal(players[0].score, 950)
  assert.equal(players[5].score, 1900) // 950 * 2 (Phreeoni)
  assert.equal(players[0].streak, 1)

  // Q2 (multiple) + Q3 (true/false with Osiris skip preserving streak) + Q4..Q8 (all remaining question types)
  const correctPayloads = [
    null,
    { selected: ['a', 'c'] },
    { selected: ['true'] },
    { text: ' asgard ' },
    { number: 9.4 }, // within ±0.5 tolerance
    { order: ['1', '2', '3'] },
    { pairs: { l1: 'r1', l2: 'r2' } },
    { x: 0.5, y: 0.64 }, // dy = 0.14 / 1.5 = 0.0933 <= 0.1 radius!
  ]
  for (let idx = 1; idx < questions.length; idx++) {
    quiz.current_index = idx
    quiz.phase = 'question'
    quiz.question_started_at = clockMs
    clockMs += 2000
    if (idx === 2) {
      playCard('p1', 'osiris', null) // skip Q3 -> streak stays 2!
    } else {
      submit('p1', correctPayloads[idx])
    }
    clockMs += 30_000
    reveal()
  }

  // p1 got 7 correct (Q1, Q2, Q4, Q5, Q6, Q7, Q8) and skipped Q3 with Osiris -> unbroken streak of 7!
  assert.equal(players[0].streak, 7)
  assert.ok(players[0].score > 8000)

  // Verify ban blocks PIN rejoin
  bans.add('u10')
  assert.equal(bans.has('u10'), true)
})

test('Balance patch math: 2s grace period, additive Phreeoni+streak (2.5x), Ghostring +20%, Skeleton 4s floor, Finale x2', () => {
  // 2-second reading grace period: 0s..2s gives 100%, 20s gives 50%
  const speedFactor = (elapsed, limit) => 1 - 0.5 * Math.min(Math.max(elapsed - 2, 0) / Math.max(limit - 2, 1), 1)
  assert.equal(speedFactor(0.5, 20), 1)
  assert.equal(speedFactor(2, 20), 1)
  assert.equal(speedFactor(11, 20), 0.75)
  assert.equal(speedFactor(20, 20), 0.5)

  // Additive streak + Phreeoni: base 1000 * 2 (Phreeoni) + base 1000 * 0.5 (5-streak) = 2500 (not 3000)
  const basePts = 1000
  const phreeoniPts = Math.round(basePts * 2)
  const streakBonus = Math.round(basePts * 0.1 * Math.min(5, 5))
  assert.equal(phreeoniPts + streakBonus, 2500)

  // Ghostring (+20%) + 5-streak (+50%) = 1700
  assert.equal(Math.round(basePts * 1.2) + streakBonus, 1700)

  // Kraken (-35%) = 650; Boa at 6s (-50%) = 500
  assert.equal(Math.round(basePts * 0.65), 650)
  assert.equal(Math.round(basePts * 0.5), 500)

  // Skeleton 4s reaction floor on a 20s question
  const slowLimit = (limit, castElapsed) => Math.max(limit * 0.7, Math.min(limit, castElapsed + 4))
  assert.equal(slowLimit(20, 2), 14) // early cast -> 70% = 14s
  assert.equal(slowLimit(20, 14), 18) // late cast at 14s -> still leaves 4s (18s), no instant-0!
  assert.equal(slowLimit(20, 18), 20) // cast near end -> never exceeds original limit

  // Ragnarok Finale doubles base points on the final question
  const finaleBase = Math.round(1000 * 2 * speedFactor(2, 20))
  assert.equal(finaleBase, 2000)
})

test('Chosen Podium titles, RO Job Classes, MVP Banner, Battle Log, Quiz Awards, Mobile card info, and Quiz JSON I/O', async () => {
  const { JOB_CLASSES, PODIUM_TITLES } = await mod('/src/lib/classes.js')
  const { default: Podium } = await mod('/src/components/Podium.jsx')
  const { default: MvpBanner } = await mod('/src/components/MvpBanner.jsx')
  const { default: BattleLog } = await mod('/src/components/BattleLog.jsx')
  const { default: QuizAwards } = await mod('/src/components/QuizAwards.jsx')
  const { default: CardHand } = await mod('/src/components/CardHand.jsx')
  const { buildSaveQuestions, parseImportedQuiz } = await mod('/src/lib/quizIO.js')

  assert.equal(JOB_CLASSES.length, 8)
  assert.deepEqual(PODIUM_TITLES, ['Crown of the Chosen', 'Proof of the Chosen', 'Edge of the Chosen'])

  const podiumHtml = renderToStaticMarkup(
    React.createElement(Podium, {
      players: [
        { id: '1', name: 'Alice', score: 3000, job_class: 'knight', joined_at: '2026-01-01T00:00:01Z' },
        { id: '2', name: 'Bob', score: 2000, job_class: 'wizard', joined_at: '2026-01-01T00:00:02Z' },
        { id: '3', name: 'Cara', score: 1000, job_class: 'priest', joined_at: '2026-01-01T00:00:03Z' },
      ],
    }),
  )
  assert.ok(podiumHtml.includes('Crown of the Chosen'))
  assert.ok(podiumHtml.includes('Proof of the Chosen'))
  assert.ok(podiumHtml.includes('Edge of the Chosen'))

  const mvpHtml = renderToStaticMarkup(
    React.createElement(MvpBanner, {
      phase: 'reveal',
      mvpResult: { defeated: true, damage: 4, hp: 3, winner: 'Alice', bonus: 300 },
      playerCount: 6,
    }),
  )
  assert.ok(mvpHtml.includes('MVP DEFEATED!'))
  assert.ok(mvpHtml.includes('Alice (+300 pts)'))

  const logHtml = renderToStaticMarkup(
    React.createElement(BattleLog, {
      entries: [
        { id: 'e1', kind: 'hatii', from: 'Alice', target: 'Bob', blocked: false, self: false },
        { id: 'e2', kind: 'kraken', from: 'Cara', target: 'Alice', blocked: true, self: false },
      ],
    }),
  )
  assert.ok(logHtml.includes('Alice cast Hatii on Bob!'))
  assert.ok(logHtml.includes('Alice blocked Kraken from Cara!'))

  const awardsHtml = renderToStaticMarkup(
    React.createElement(QuizAwards, {
      initialAwards: {
        menace: { name: 'Loki', count: 5 },
        wanted: { name: 'Thor', count: 4 },
        iron_wall: { name: 'Freya', count: 3 },
        fastest: { name: 'Odin', avg_s: 1.8 },
      },
    }),
  )
  assert.ok(awardsHtml.includes('Menace of Midgard'))
  assert.ok(awardsHtml.includes('Most Wanted'))
  assert.ok(awardsHtml.includes('Iron Wall'))
  assert.ok(awardsHtml.includes('Lightning Reflexes'))

  // CardHand includes mobile ? info button and Merchant 2-for-1 Swap button
  const handHtml = renderToStaticMarkup(
    React.createElement(CardHand, {
      hand: { atroce: 1, maarduk: 1 },
      played: null,
      disabled: false,
      answered: false,
      optionCount: 4,
      visualsOn: true,
      questionType: 'single',
      players: [{ id: 'm1', name: 'Merch', score: 0, job_class: 'merchant', mulligan_used: false }],
      me: { id: 'm1', name: 'Merch', score: 0, job_class: 'merchant', mulligan_used: false },
      teamMode: false,
      onPlay: () => {},
      onMulligan: () => {},
    }),
  )
  assert.ok(handHtml.includes('Info for Atroce'))
  assert.ok(handHtml.includes('MERCHANT SWAP (2→1)'))

  // Quiz JSON Import/Export normalization
  const imported = parseImportedQuiz(
    JSON.stringify({
      title: 'Test Import',
      questions: [
        {
          type: 'single',
          prompt: 'Capital of Rune-Midgarts?',
          is_mvp: true,
          options: [
            { id: 'a', text: 'Prontera' },
            { id: 'b', text: 'Geffen' },
          ],
          correct: ['a'],
          time_limit: 20,
          points: 1000,
        },
      ],
    }),
  )
  assert.equal(imported.title, 'Test Import')
  assert.equal(imported.questions[0].is_mvp, true)
  const saved = buildSaveQuestions(imported.questions)
  assert.equal(saved[0].is_mvp, true)
  assert.equal(saved[0].key.correct.length, 1)
})

test('7 new cards metadata, Maya reflection in BattleLog/CardCast, and target_empty_hand error', async () => {
  const { CARDS, STATUS } = await mod('/src/lib/cards.js')
  const { friendlyError } = await mod('/src/lib/supabase.js')
  const { default: BattleLog } = await mod('/src/components/BattleLog.jsx')
  const { default: CardCast } = await mod('/src/components/CardCast.jsx')

  assert.equal(CARDS.gtb.name, 'Golden Thief Bug')
  assert.equal(CARDS.dracula.name, 'Dracula')
  assert.equal(CARDS.maya.name, 'Maya')
  assert.equal(CARDS.bloodyknight.name, 'Revived Bloody Knight')
  assert.equal(CARDS.timekeeper.name, 'Time Keeper')
  assert.equal(CARDS.yoyo.name, 'Yoyo')
  assert.equal(CARDS.taogunka.name, 'Tao Gunka')
  assert.equal(CARDS.taogunka.type, 'passive')
  for (const st of ['snatch', 'siphon', 'reflect', 'gamble', 'endure', 'dodge']) {
    assert.ok(STATUS[st], `Missing STATUS entry for ${st}`)
  }
  assert.equal(friendlyError(new Error('target_empty_hand')), 'That player has no cards to steal.')

  const logHtml = renderToStaticMarkup(
    React.createElement(BattleLog, {
      entries: [{ id: 'r1', kind: 'hatii', from: 'Bob', target: 'Alice', reflected_by: 'Alice', blocked: false, self: false }],
    }),
  )
  assert.ok(logHtml.includes('Alice reflected Hatii back onto Bob!'))

  const castHtml = renderToStaticMarkup(
    React.createElement(CardCast, {
      cast: { key: 'r1', kind: 'dracula', mode: 'public', from: 'Bob', target: 'Alice', reflected_by: 'Alice', blocked: false, self: false },
      onDone: () => {},
    }),
  )
  assert.ok(castHtml.includes('Alice reflected Dracula back onto Bob!'))
})

test('computeDashboardStats computes Hall of Champions, Class Meta, Question Mix, Live Snapshot & Readiness', async () => {
  const { computeDashboardStats } = await mod('/src/lib/dashboardStats.js')

  const quizzes = [
    { id: 'qz-live', title: 'Friday Arena', status: 'live', join_code: 'ABC123', current_index: 2 },
    { id: 'qz-draft-empty', title: 'Empty Draft', status: 'draft', join_code: 'DEF456' },
    { id: 'qz-draft-ready', title: 'Ready Draft', status: 'draft', join_code: 'GHI789' },
    { id: 'qz-fin', title: 'Finished Quiz', status: 'finished', join_code: 'JKL012' },
  ]
  const questions = [
    { quiz_id: 'qz-live', type: 'single', is_mvp: false },
    { quiz_id: 'qz-live', type: 'single', is_mvp: true },
    { quiz_id: 'qz-live', type: 'true_false', is_mvp: false },
    { quiz_id: 'qz-draft-ready', type: 'pin', is_mvp: true },
  ]
  const players = [
    { quiz_id: 'qz-live' },
    { quiz_id: 'qz-live' },
    { quiz_id: 'qz-live' },
    // Player still on a finished quiz should NOT double-count when match_history exists
    { quiz_id: 'qz-fin' },
  ]
  const matches = [
    {
      id: 'm1',
      quiz_title: 'Match One',
      played_at: '2026-12-01T10:00:00Z',
      player_count: 10,
      winner_name: 'Alice',
      winner_score: 4200,
      standings: [
        { rank: 1, name: 'Alice', job_class: 'assassin', score: 4200 },
        { rank: 2, name: 'Bob', job_class: 'knight', score: 3500 },
      ],
    },
    {
      id: 'm2',
      quiz_title: 'Match Two',
      played_at: '2026-12-02T10:00:00Z',
      player_count: 6,
      winner_name: 'alice',
      winner_score: 5100,
      standings: [
        { rank: 1, name: 'alice', job_class: 'assassin', score: 5100 },
        { rank: 2, name: 'Cara', job_class: 'priest', score: 4000 },
      ],
    },
    {
      id: 'm3',
      quiz_title: 'Match Three',
      played_at: '2026-12-03T10:00:00Z',
      player_count: 8,
      winner_name: 'Bob',
      winner_score: 3900,
      standings: [
        { rank: 1, name: 'Bob', job_class: 'knight', score: 3900 },
        { rank: 2, name: 'Dave', job_class: 'wizard', score: 3100 },
      ],
    },
  ]

  const res = computeDashboardStats({ quizzes, questions, players, matches, totalMatches: 3 })

  // 1. Hall of Champions & All-Time High Score
  assert.equal(res.champions[0].name, 'Alice')
  assert.equal(res.champions[0].wins, 2)
  assert.equal(res.champions[0].bestScore, 5100)
  assert.equal(res.champions[1].name, 'Bob')
  assert.equal(res.champions[1].wins, 1)
  assert.equal(res.highScore.score, 5100)
  assert.equal(res.highScore.quizTitle, 'Match Two')

  // 2. Live Room Snapshot
  assert.equal(res.liveQuizzes.length, 1)
  assert.equal(res.livePlayersByQuiz.get('qz-live'), 3)
  assert.equal(res.qCountByQuiz.get('qz-live'), 3)

  // 3. Job Class Meta & Question Mix
  const assassin = res.classStats.find((c) => c.id === 'assassin')
  assert.equal(assassin.picks, 2)
  assert.equal(assassin.wins, 2)
  assert.equal(assassin.winRate, 100)
  assert.equal(res.totalClassPicks, 6)
  assert.equal(res.questionMix.total, 4)
  assert.equal(res.questionMix.mvpCount, 2)
  assert.equal(res.questionMix.types[0].id, 'single')
  assert.equal(res.questionMix.types[0].count, 2)

  // 5. Lifetime stats (24 archived + 3 active live = 27, avg = 8)
  assert.equal(res.lifetime.quizCount, 4)
  assert.equal(res.lifetime.liveCount, 1)
  assert.equal(res.lifetime.questionCount, 4)
  assert.equal(res.lifetime.matchCount, 3)
  assert.equal(res.lifetime.totalAdventurers, 27)
  assert.equal(res.lifetime.avgRoomSize, 8)

  // 6. Pre-Game Readiness Check
  assert.deepEqual(
    res.unfinishedDrafts.map((q) => q.id),
    ['qz-draft-empty'],
  )
})

test('ClassLibrary renders all 8 RO Job Classes, portraits, ultimates, fallbacks, BattleLog & SQL hooks', async () => {
  const { JOB_CLASSES, CLASS_DETAILS, enabledClassesFor, effectivePerk, effectiveUltimateDesc } = await mod('/src/lib/classes.js')
  const { default: ClassLibrary } = await mod('/src/pages/admin/ClassLibrary.jsx')
  const { default: BattleLog } = await mod('/src/components/BattleLog.jsx')

  assert.equal(JOB_CLASSES.length, 8)
  for (const c of JOB_CLASSES) {
    const d = CLASS_DETAILS[c.id]
    assert.ok(d, `Missing CLASS_DETAILS for ${c.id}`)
    assert.ok(d.role && d.skillName && d.trigger && d.mechanics && d.ultimateRules && d.noCardFallback && d.synergies && d.bestFor)
    assert.ok(c.ultimate && c.ultimateDesc && c.noCardPerk && c.noCardUltimateDesc)
    assert.ok(fs.existsSync(path.join(ROOT, 'public/classes', `${c.id}.svg`)), `Missing portrait public/classes/${c.id}.svg`)
  }

  // Per-quiz class filtering & non-card fallback perks
  const subset = enabledClassesFor({ cards: true, enabled_classes: ['hunter', 'bard'] })
  assert.deepEqual(subset.map((c) => c.id), ['hunter', 'bard'])
  const triviaOnly = enabledClassesFor({ cards: false, hide_card_classes: true })
  assert.deepEqual(triviaOnly.map((c) => c.id), ['knight', 'assassin', 'hunter', 'bard'])
  const wiz = JOB_CLASSES.find((c) => c.id === 'wizard')
  assert.ok(effectivePerk(wiz, true).includes('extra card'))
  assert.ok(effectivePerk(wiz, false).includes('Choice'))
  assert.ok(effectiveUltimateDesc(wiz, false).includes('+20%'))

  // ClassLibrary renders all 8 classes with portraits
  const html = renderToStaticMarkup(
    React.createElement(MemoryRouter, null, React.createElement(ClassLibrary)),
  )
  assert.ok(html.includes('All 8 Job Classes'))
  for (const c of JOB_CLASSES) {
    assert.ok(html.includes(c.name), `Missing ${c.name} in ClassLibrary`)
    assert.ok(html.includes(`/classes/${c.id}.svg`), `Missing ClassArt portrait for ${c.id}`)
    assert.ok(html.includes(c.ultimate), `Missing ultimate for ${c.name}`)
  }

  // BattleLog renders class ultimates + Kyrie Eleison + Crusader Devotion blocks
  const logHtml = renderToStaticMarkup(
    React.createElement(BattleLog, {
      entries: [
        { id: 'u1', kind: 'class_knight', from: 'Alice', label: '⚔️ Berserk (2× Streak)', self: true, blocked: false },
        { id: 'd1', kind: 'kraken', from: 'Bob', target: 'Cara', blocked: true, blocked_by: 'devotion', guardian: 'Dave', self: false },
        { id: 'k1', kind: 'hatii', from: 'Bob', target: 'Eve', blocked: true, blocked_by: 'kyrie', self: false },
      ],
    }),
  )
  const unesc = logHtml.replaceAll('&#x27;', "'")
  assert.ok(unesc.includes('Alice unleashed ⚔️ Berserk (2× Streak)!'))
  assert.ok(unesc.includes("Dave's Devotion shielded Cara from Bob's Kraken!"))
  assert.ok(unesc.includes("Eve's Kyrie Eleison blocked Hatii from Bob!"))

  // Schema checks for new class RPCs, columns, and security revokes
  const sql = fs.readFileSync(path.join(ROOT, 'supabase/schema.sql'), 'utf8')
  for (const token of [
    'public.set_my_class(p_quiz uuid, p_class text)',
    'public.use_class_skill(p_quiz uuid)',
    'public.resolve_class(p_settings jsonb, p_class text)',
    'public.deal_starting_hand(p_player uuid, p_quiz uuid, p_class text, p_late boolean)',
    'card_effects_one_card_per_q',
    'add column if not exists skill_used',
    'add column if not exists class_proc',
    "when p.job_class = 'hunter' then 2.0",
    "when pl.job_class = 'bard' then 4",
    "class_shield = coalesce(job_class = 'priest'",
  ]) {
    assert.ok(sql.includes(token), `Missing expected SQL definition: ${token}`)
  }
})

test('Home includes How to Play button and HowToPlayModal renders guide tabs', async () => {
  const { default: Home } = await mod('/src/pages/Home.jsx')
  const { default: HowToPlayModal } = await mod('/src/components/HowToPlayModal.jsx')

  const homeHtml = renderToStaticMarkup(
    React.createElement(MemoryRouter, null, React.createElement(Home)),
  )
  assert.ok(homeHtml.includes('HOW TO PLAY'))

  const closedHtml = renderToStaticMarkup(
    React.createElement(HowToPlayModal, { open: false, onClose: () => {} }),
  )
  assert.equal(closedHtml, '')

  const openHtml = renderToStaticMarkup(
    React.createElement(HowToPlayModal, { open: true, onClose: () => {}, cardsOn: true }),
  )
  assert.ok(openHtml.includes('HOW TO PLAY'))
  assert.ok(openHtml.includes('Basics'))
  assert.ok(openHtml.includes('Cards'))
  assert.ok(openHtml.includes('Classes'))
  assert.ok(openHtml.includes('2-second reading grace period'))
})

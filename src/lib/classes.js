// Classic Ragnarok Online job classes with balanced passive perks (enforced server-side in schema.sql).
export const JOB_CLASSES = [
  { id: 'knight', name: 'Knight', icon: '⚔️', color: '#f5c542', perk: '+10% bonus pts on 3+ streaks' },
  { id: 'wizard', name: 'Wizard', icon: '🔮', color: '#c58bff', perk: 'Starts with 1 extra card' },
  { id: 'priest', name: 'Priest', icon: '✝️', color: '#7ce8ff', perk: '1-time auto-shield blocks 1st attack' },
  { id: 'assassin', name: 'Assassin', icon: '🗡️', color: '#ff6b8b', perk: '+15% pts if answered within 5s' },
  { id: 'merchant', name: 'Merchant', icon: '💰', color: '#52d991', perk: 'Swap 2 cards for 1 fresh card (once)' },
]

export const CLASS_MAP = Object.fromEntries(JOB_CLASSES.map((c) => [c.id, c]))
export const classOf = (id) => (id ? CLASS_MAP[id] ?? null : null)

// Podium titles for top 3 finishers.
export const PODIUM_TITLES = [
  'Crown of the Chosen',
  'Proof of the Chosen',
  'Edge of the Chosen',
]

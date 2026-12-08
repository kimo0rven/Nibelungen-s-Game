// Classic Ragnarok Online job classes with balanced passive perks, 1x Ultimates, and non-card fallbacks (enforced server-side in schema.sql).
export const JOB_CLASSES = [
  {
    id: 'knight',
    name: 'Knight',
    icon: '⚔️',
    color: '#f5c542',
    perk: '+10% bonus pts on 3+ streaks',
    noCardPerk: '+10% bonus pts on 3+ streaks',
    ultimate: 'Berserk',
    ultimateDesc: '2× streak bonus this Q (−150 pts if wrong)',
    noCardUltimateDesc: '2× streak bonus this Q (−150 pts if wrong)',
  },
  {
    id: 'wizard',
    name: 'Wizard',
    icon: '🔮',
    color: '#c58bff',
    cardDependent: true,
    perk: 'Starts with 1 extra card',
    noCardPerk: '+10% pts on Choice & True/False Qs',
    ultimate: 'Sightrasher',
    ultimateDesc: 'Draw 1 instant random card',
    noCardUltimateDesc: '+20% arcane boost on this Q',
  },
  {
    id: 'priest',
    name: 'Priest',
    icon: '✝️',
    color: '#7ce8ff',
    cardDependent: true,
    perk: '1-time auto-shield blocks 1st attack',
    noCardPerk: '1-time Safety Wall saves your streak',
    ultimate: 'Sanctuary',
    ultimateDesc: 'Recharge shield & cleanse debuffs',
    noCardUltimateDesc: '+20% blessing boost on this Q',
  },
  {
    id: 'assassin',
    name: 'Assassin',
    icon: '🗡️',
    color: '#ff6b8b',
    perk: '+15% pts if answered within 5s',
    noCardPerk: '+15% pts if answered within 5s',
    ultimate: 'Cloaking',
    ultimateDesc: 'Untargetable for this Q',
    noCardUltimateDesc: 'Extend Sonic Blow window to 8s this Q',
  },
  {
    id: 'merchant',
    name: 'Merchant',
    icon: '💰',
    color: '#52d991',
    cardDependent: true,
    perk: 'Swap 2 cards for 1 + 10% comeback pts',
    noCardPerk: '+10% comeback pts in bottom half',
    ultimate: 'Mammonite Swap',
    ultimateDesc: 'Swap 2 cards for 1 fresh card',
    noCardUltimateDesc: '+25% Greed boost on this Q',
  },
  {
    id: 'hunter',
    name: 'Hunter',
    icon: '🏹',
    color: '#ff9f43',
    perk: '2× MVP Boss dmg · +25% on Precision Qs',
    noCardPerk: '2× MVP Boss dmg · +25% on Precision Qs',
    ultimate: 'Focus Aim',
    ultimateDesc: '+25% precision boost on this Q',
    noCardUltimateDesc: '+25% precision boost on this Q',
  },
  {
    id: 'crusader',
    name: 'Crusader',
    icon: '🛡️',
    color: '#5ea8ff',
    cardDependent: true,
    perk: 'Devotion: shields 1st team hit (solo: +1 shield card)',
    noCardPerk: '+15% Faith bonus when behind 1st place',
    ultimate: 'Guard',
    ultimateDesc: 'Gain a 1-time auto-block shield',
    noCardUltimateDesc: '+20% Holy Cross boost on this Q',
  },
  {
    id: 'bard',
    name: 'Bard',
    icon: '🎵',
    color: '#f78fb3',
    perk: '+2s reading grace (4s before speed decays)',
    noCardPerk: '+2s reading grace (4s before speed decays)',
    ultimate: 'Encore',
    ultimateDesc: 'Lock 100% speed score for this Q',
    noCardUltimateDesc: 'Lock 100% speed score for this Q',
  },
]

export const ALL_CLASS_IDS = JOB_CLASSES.map((c) => c.id)
export const CLASSIC_CLASS_IDS = ['knight', 'wizard', 'priest', 'assassin', 'merchant']
export const TRIVIA_CLASS_IDS = ['knight', 'assassin', 'hunter', 'bard']

// Detailed lore, triggers, ultimates, fallbacks, synergies, and tips for the dedicated Job Classes page.
export const CLASS_DETAILS = {
  knight: {
    role: 'Streak Master',
    skillName: 'Two-Hand Quicken',
    trigger: 'Every correct answer once your streak reaches 3 or higher',
    mechanics:
      'Adds an extra +10% streak bonus on top of the standard streak multiplier (up to +60% total at a 5+ streak). Requires streaks to be enabled in quiz settings.',
    ultimateRules:
      'Activate Berserk before answering to DOUBLE your streak bonus on this question (up to +120%!) — high risk: a wrong answer costs −150 points.',
    noCardFallback: 'Full passive & Berserk ultimate work identically with Monster Cards off.',
    synergies: 'Osiris (skip without losing streak), Yoyo (wrong answer keeps streak safe), Phreeoni & Atroce',
    bestFor: 'Consistent players who build long hot streaks and dominate mid-to-late game.',
  },
  wizard: {
    role: 'Card Specialist',
    skillName: 'Amplify Magic',
    trigger: 'Automatically when joining or starting a match',
    mechanics:
      'Starts with 4 Monster Cards instead of 3 (or 5 instead of 4 when joining late). Gives an immediate tactical edge for early attacks, self-buffs, or holding passive shields.',
    ultimateRules:
      'Activate Sightrasher once per match to immediately draw 1 fresh random card from the quiz pool (respecting the 6-card hand cap). With cards off, grants +20% points on this question.',
    noCardFallback: 'When Monster Cards are OFF, Wizard gains Wisdom (+10% points on Choice & True/False questions) and +20% Sightrasher boost.',
    synergies: 'Golden Thief Bug (expand your hand even further), Maya (bait early attacks), Hatii & Boa',
    bestFor: 'Tactical players who love disrupting rivals and controlling the card economy.',
  },
  priest: {
    role: 'Holy Defender',
    skillName: 'Kyrie Eleison',
    trigger: 'Automatically blocks the first hostile card aimed at you',
    mechanics:
      'Starts the match with a built-in holy barrier that absorbs ANY 1 hostile card while still wasting the attacker’s card. Triggers after Maya/Angeling and before passive shield cards.',
    ultimateRules:
      'Activate Sanctuary once per match to immediately cleanse any active debuffs on you AND recharge your Kyrie Eleison auto-shield! With cards off, grants +20% blessing boost.',
    noCardFallback: 'When Monster Cards are OFF, Priest gains Safety Wall (1-time automatic streak save on your first wrong answer) and +20% Sanctuary boost.',
    synergies: 'Angeling & Maya (stack defenses without spending your barrier), Tao Gunka & Marduk',
    bestFor: 'Front-runners who expect to be targeted by the whole room once they take the lead.',
  },
  assassin: {
    role: 'Speed Striker',
    skillName: 'Sonic Blow',
    trigger: 'Correct answer submitted within the first 5.0 seconds',
    mechanics:
      'Multiplies your question score by ×1.15 (+15%) whenever you lock in a right answer within 5 seconds of the question opening (stacks multiplicatively with streaks and card boosts!).',
    ultimateRules:
      'Activate Cloaking once per match to become completely untargetable for the current question! With cards off, extends your Sonic Blow +15% speed window to 8 seconds on this question.',
    noCardFallback: 'Sonic Blow works identically with cards off; Cloaking upgrades into an 8-second Sonic Rush window.',
    synergies: 'Atroce, Phreeoni & Revived Bloody Knight (massive burst combos on fast answers), Ghostring',
    bestFor: 'Quick-draw players who recognize answers fast and want explosive burst points.',
  },
  merchant: {
    role: 'Deck Tactician',
    skillName: 'Discount & Overcharge',
    trigger: 'Swap anytime during a question · +10% comeback when in bottom half',
    mechanics:
      'Earns +10% Overcharge bonus points on correct answers whenever ranked in the bottom half of the room, plus carries a one-time 2-for-1 card trade.',
    ultimateRules:
      'Tap “MAMMONITE SWAP (2→1)” to discard any 2 unwanted cards and draw 1 fresh random card. With cards off, grants a +25% Greed score boost on this question.',
    noCardFallback: 'When Monster Cards are OFF, Merchant keeps +10% Overcharge comeback bonus and swaps into a +25% Greed ultimate.',
    synergies: 'High-impact Rares (Phreeoni, Maya, Angeling, Revived Bloody Knight, Tao Gunka)',
    bestFor: 'Adaptive players who love recycling draws and staging clutch late-game comebacks.',
  },
  hunter: {
    role: 'Boss Slayer',
    skillName: 'Double Strafe',
    trigger: 'MVP Boss rounds (2× dmg) & Pin/Ordering/Matching questions (+25%)',
    mechanics:
      'Deals 2× damage toward defeating MVP Boss rounds (helping secure the Boss Killer bonus!) and earns +25% bonus points on precision questions (Pin on Image, Put in Order, Match Pairs).',
    ultimateRules:
      'Activate Focus Aim once per match before answering to earn +25% bonus points on ANY question type.',
    noCardFallback: 'Full passive & Focus Aim ultimate work identically with Monster Cards off.',
    synergies: 'Time Keeper (think calmly on Pin/Order/Match for max speed + 25%), Atroce & Phreeoni',
    bestFor: 'Sharpshooters who excel at visual/ordering rounds and love hunting MVP Boss kills.',
  },
  crusader: {
    role: 'Team Vanguard',
    skillName: 'Devotion',
    trigger: 'Team Mode: blocks 1st attack on any teammate · Solo: starts with +1 shield card',
    mechanics:
      'In Team Mode, Crusader’s Devotion barrier automatically intercepts the FIRST hostile card aimed at any teammate! In Solo Mode, Crusader starts with 1 guaranteed passive shield card (Marduk, Giearth, or Hard Explosion).',
    ultimateRules:
      'Activate Guard once per match to grant yourself a 1-time auto-block shield (blocks the next hostile card aimed at you). With cards off, grants +20% Holy Cross boost.',
    noCardFallback: 'When Monster Cards are OFF, Crusader gains Faith (+15% bonus points whenever behind 1st place) and +20% Holy Cross ultimate.',
    synergies: 'Team Mode with Assassin/Knight carries, Tao Gunka & Priest allies for an impenetrable party',
    bestFor: 'Team players and defensive tacticians who shut down rival attacks.',
  },
  bard: {
    role: 'Tempo Virtuoso',
    skillName: 'Bragi’s Poem',
    trigger: 'Every question — extends speed grace period from 2s to 4s',
    mechanics:
      'Extends the full-speed reading grace window from 2 seconds to 4 seconds on every single question, letting you read carefully while still earning 100% speed score.',
    ultimateRules:
      'Activate Encore once per match to lock your speed multiplier at 100% for the entire question timer — take as long as you need for full points!',
    noCardFallback: 'Full passive & Encore ultimate work identically with Monster Cards off.',
    synergies: 'Revived Bloody Knight (take 4s to double-check before locking ×2.5!), Multi-select & Number Qs',
    bestFor: 'Careful thinkers who want full speed points without rushing into careless mistakes.',
  },
}

export const CLASS_MAP = Object.fromEntries(JOB_CLASSES.map((c) => [c.id, c]))
export const classOf = (id) => (id ? CLASS_MAP[id] ?? null : null)

export function effectivePerk(cls, cardsOn = true) {
  if (!cls) return ''
  return cardsOn ? cls.perk : (cls.noCardPerk || cls.perk)
}

export function effectiveUltimateDesc(cls, cardsOn = true) {
  if (!cls) return ''
  return cardsOn ? cls.ultimateDesc : (cls.noCardUltimateDesc || cls.ultimateDesc)
}

// Returns the enabled classes for a quiz based on quiz.settings.
export function enabledClassesFor(settings = {}) {
  const cardsOn = settings?.cards !== false
  const allowed = Array.isArray(settings?.enabled_classes) && settings.enabled_classes.length > 0
    ? new Set(settings.enabled_classes)
    : null
  const hideCardClasses = !cardsOn && Boolean(settings?.hide_card_classes)
  const list = JOB_CLASSES.filter((c) => {
    if (allowed && !allowed.has(c.id)) return false
    if (hideCardClasses && c.cardDependent) return false
    return true
  })
  return list.length > 0 ? list : [JOB_CLASSES[0]]
}

// Podium titles for top 3 finishers.
export const PODIUM_TITLES = [
  'Crown of the Chosen',
  'Proof of the Chosen',
  'Edge of the Chosen',
]

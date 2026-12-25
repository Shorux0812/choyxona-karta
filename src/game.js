// "4 talik" — interfeysdan alohida o'yin mantig'i.
// Bu modul brauzerda ham (lokal rejim), Node.js serverda ham (online rejim)
// bir xil ishlaydi. Online rejimda haqiqat manbai — serverdagi shu holat;
// mijozga faqat viewForSeat() ko'rinishi yuboriladi.

export const SUITS = [
  { id: 'clubs', name: 'Chilli', symbol: '♣', color: 'black' },
  { id: 'hearts', name: 'Olma', symbol: '♥', color: 'red' },
  { id: 'spades', name: "Qarg'a", symbol: '♠', color: 'black' },
  { id: 'diamonds', name: 'Kirpi', symbol: '♦', color: 'red' },
];

export const SUIT_BY_ID = Object.fromEntries(SUITS.map((s) => [s.id, s]));

// Kuchi: A > 10 > K > Q > J > 9 > 8 > 7 > 6
// Ochko: A=11, 10=10, K=4, Q=3, J=2, qolganlari 0. Har gulda 30, jami 120.
export const RANKS = [
  { id: 'A', strength: 9, points: 11 },
  { id: '10', strength: 8, points: 10 },
  { id: 'K', strength: 7, points: 4 },
  { id: 'Q', strength: 6, points: 3 },
  { id: 'J', strength: 5, points: 2 },
  { id: '9', strength: 4, points: 0 },
  { id: '8', strength: 3, points: 0 },
  { id: '7', strength: 2, points: 0 },
  { id: '6', strength: 1, points: 0 },
];

const RANK_BY_ID = Object.fromEntries(RANKS.map((r) => [r.id, r]));
const SUIT_ORDER = Object.fromEntries(SUITS.map((s, i) => [s.id, i]));

export const HAND_SIZE = 4;
export const MATCH_KETISH_LIMIT = 12;
const PENALTY_LADDER = [2, 4, 6, 12];

export class GameError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'GameError';
    this.code = code;
  }
}

function fail(code, message) {
  throw new GameError(code, message);
}

export function makeCard(suitId, rankId) {
  const suit = SUIT_BY_ID[suitId];
  const rank = RANK_BY_ID[rankId];
  if (!suit || !rank) fail('BAD_CARD', `Noma'lum karta: ${suitId}-${rankId}`);
  return {
    id: `${suitId}-${rankId}`,
    suit: suitId,
    rank: rankId,
    strength: rank.strength,
    points: rank.points,
    color: suit.color,
  };
}

export function cardFromId(id) {
  const [suitId, rankId] = String(id).split('-');
  return makeCard(suitId, rankId);
}

export function createDeck() {
  const deck = [];
  for (const suit of SUITS) {
    for (const rank of RANKS) deck.push(makeCard(suit.id, rank.id));
  }
  return deck;
}

function randomIndex(maxExclusive, rng) {
  if (typeof rng === 'function') {
    return Math.min(maxExclusive - 1, Math.floor(rng() * maxExclusive));
  }
  const buf = new Uint32Array(1);
  globalThis.crypto.getRandomValues(buf);
  return buf[0] % maxExclusive;
}

export function shuffleDeck(deck, rng) {
  const cards = [...deck];
  for (let i = cards.length - 1; i > 0; i -= 1) {
    const j = randomIndex(i + 1, rng);
    [cards[i], cards[j]] = [cards[j], cards[i]];
  }
  return cards;
}

function normalizeDeck(deck) {
  if (!Array.isArray(deck) || deck.length !== 36) {
    fail('BAD_DECK', "Koloda aniq 36 ta kartadan iborat bo'lishi kerak.");
  }
  const cards = deck.map((c) => (typeof c === 'string' ? cardFromId(c) : makeCard(c.suit, c.rank)));
  if (new Set(cards.map((c) => c.id)).size !== 36) {
    fail('BAD_DECK', 'Kolodada takroriy karta bor.');
  }
  return cards;
}

export function sortHand(hand) {
  return [...hand].sort(
    (a, b) => SUIT_ORDER[a.suit] - SUIT_ORDER[b.suit] || b.strength - a.strength,
  );
}

// Bitta kartani urish: o'z gulidan kattaroq karta yoki ko'zir.
// Ko'zirni faqat kattaroq ko'zir uradi.
export function canBeatCard(defender, target, trumpSuit) {
  if (target.suit === trumpSuit) {
    return defender.suit === trumpSuit && defender.strength > target.strength;
  }
  if (defender.suit === trumpSuit) return true;
  return defender.suit === target.suit && defender.strength > target.strength;
}

// Urish yoki pas — ikkitadan biri, oraliq holat yo'q: yurilgan 1, 2, 3 yoki
// 4 kartaning hammasiga alohida juft topilsa urish bo'ladi, hammasini ura
// olmasa pas bo'ladi va oldingi yutuvchi yutishda qoladi.
// Juftlash tartibini o'yinchi tanlamaydi — tizim barcha variantlarni tekshiradi
// (ikki tomonlama moslashtirish), shuning uchun "uradi/urmaydi" aniq chiqadi.
export function canBeatSet(defenders, targets, trumpSuit) {
  if (!Array.isArray(defenders) || !Array.isArray(targets)) return false;
  if (defenders.length !== targets.length || targets.length === 0) return false;
  const matchedDefenderForTarget = new Array(targets.length).fill(-1);

  function tryAssign(defenderIdx, seen) {
    for (let t = 0; t < targets.length; t += 1) {
      if (seen[t]) continue;
      if (!canBeatCard(defenders[defenderIdx], targets[t], trumpSuit)) continue;
      seen[t] = true;
      if (
        matchedDefenderForTarget[t] === -1 ||
        tryAssign(matchedDefenderForTarget[t], seen)
      ) {
        matchedDefenderForTarget[t] = defenderIdx;
        return true;
      }
    }
    return false;
  }

  for (let d = 0; d < defenders.length; d += 1) {
    if (!tryAssign(d, new Array(targets.length).fill(false))) return false;
  }
  return true;
}

// Jarima pog'onalari: [30-59 ochko, 1-29 ochko, 0 ochko].
// Har bir ketma-ket durang pog'onani bittaga oshiradi, eng yuqorisi 12.
export function penaltyLadder(drawStreak = 0) {
  return [0, 1, 2].map(
    (base) => PENALTY_LADDER[Math.min(PENALTY_LADDER.length - 1, base + drawStreak)],
  );
}

export function penaltyForLoserScore(score, drawStreak = 0) {
  const base = score >= 30 ? 0 : score >= 1 ? 1 : 2;
  return PENALTY_LADDER[Math.min(PENALTY_LADDER.length - 1, base + drawStreak)];
}

export function applyRoundResult({ scores, ketish, drawStreak }) {
  const nextKetish = [...ketish];
  if (scores[0] === scores[1]) {
    return {
      winnerTeam: null,
      loserTeam: null,
      penalty: 0,
      ketish: nextKetish,
      drawStreak: drawStreak + 1,
      matchWinnerTeam: null,
    };
  }
  const winnerTeam = scores[0] > scores[1] ? 0 : 1;
  const loserTeam = 1 - winnerTeam;
  const penalty = penaltyForLoserScore(scores[loserTeam], drawStreak);
  nextKetish[loserTeam] += penalty;
  return {
    winnerTeam,
    loserTeam,
    penalty,
    ketish: nextKetish,
    drawStreak: 0,
    matchWinnerTeam: nextKetish[loserTeam] >= MATCH_KETISH_LIMIT ? winnerTeam : null,
  };
}

function pushEvent(state, events, type, data = {}) {
  state.eventSeq += 1;
  events.push({ id: state.eventSeq, type, ...data });
}

function clockwiseOrder(state, startSeat) {
  return Array.from({ length: state.playerCount }, (_, i) => (startSeat + i) % state.playerCount);
}

function activeSeats(state) {
  return state.players.filter((p) => p.hand.length > 0).map((p) => p.seat);
}

function hasFourTrumps(state, seat) {
  const hand = state.players[seat].hand;
  return hand.length === HAND_SIZE && hand.every((c) => c.suit === state.trumpSuit);
}

// Oddiy yurishda nechta karta tashlash mumkin: 1-4, lekin qolgan faol
// o'yinchilar ham shuncha tashlashi kerak bo'lgani uchun ularning eng kam
// karta sonidan oshmaydi (kaloda tugashiga yaqin qo'llar teng bo'lmasligi mumkin).
export function maxLeadCount(state, seat) {
  const hand = state.players[seat]?.hand.length ?? 0;
  if (hand === 0) return 0;
  const others = activeSeats(state).filter((s) => s !== seat);
  if (others.length === 0) return Math.min(HAND_SIZE, hand);
  const minOther = Math.min(...others.map((s) => state.players[s].hand.length));
  return Math.max(1, Math.min(HAND_SIZE, hand, minOther));
}

// Javobda aniq shuncha karta tashlanadi: 2 ta yurilsa 2 ta pas/urish,
// 3 ta yurilsa 3 ta. Faqat qo'lida undan kam karta qolgan bo'lsa
// (masalan, to'rtta ko'zir avtomatik tushganda) bor kartasini tashlaydi.
export function requiredResponseCount(state, seat) {
  if (!state.trick) return 0;
  return Math.min(state.trick.leadCount, state.players[seat].hand.length);
}

function beginLeadPhase(state, intendedLeader, events) {
  const active = activeSeats(state);
  if (active.length === 0) {
    finishRound(state, events);
    return;
  }
  let leader = intendedLeader;
  if (!active.includes(leader)) {
    leader = clockwiseOrder(state, intendedLeader).find((s) => active.includes(s));
  }

  // To'rtta ko'zir: navbatni oladi va avtomatik yurish bo'lib tushadi.
  // Bir nechta o'yinchida bo'lsa, yurishi kerak bo'lgandan soat strelkasi
  // bo'yicha birinchi uchragani boshlaydi, qolganlari javobda urishi mumkin.
  const fourTrumpSeat = clockwiseOrder(state, leader).find((s) => hasFourTrumps(state, s));
  if (fourTrumpSeat !== undefined) {
    autoLeadFourTrumps(state, fourTrumpSeat, events);
    return;
  }

  state.phase = 'lead';
  state.leader = leader;
  state.currentPlayer = leader;
  state.trick = null;
}

function autoLeadFourTrumps(state, seat, events) {
  const participants = clockwiseOrder(state, seat).filter(
    (s) => s === seat || state.players[s].hand.length > 0,
  );
  const cards = sortHand(state.players[seat].hand);
  state.players[seat].hand = [];
  state.leader = seat;
  state.trick = {
    leader: seat,
    leadCount: cards.length,
    leadSuit: state.trumpSuit,
    autoFourTrumps: true,
    participants,
    plays: [{ seat, cards }],
    currentWinner: seat,
    targetCards: cards,
  };
  pushEvent(state, events, 'fourTrumps', { seat, cards });
  advanceTurnWithinTrick(state, events);
}

function advanceTurnWithinTrick(state, events) {
  const played = new Set(state.trick.plays.map((p) => p.seat));
  const next = state.trick.participants.find((s) => !played.has(s));
  if (next === undefined) {
    state.phase = 'trickEnd';
    state.currentPlayer = null;
    const winnerSeat = state.trick.currentWinner;
    const points = state.trick.plays.reduce(
      (sum, play) => sum + play.cards.reduce((s, c) => s + c.points, 0),
      0,
    );
    state.trick.points = points;
    pushEvent(state, events, 'trickWon', {
      seat: winnerSeat,
      team: state.players[winnerSeat].team,
      points,
    });
  } else {
    state.phase = 'response';
    state.currentPlayer = next;
  }
}

function setupRound(state, { deck, rng, leaderSeat, guessRequired }, events) {
  const cards = deck ? normalizeDeck(deck) : shuffleDeck(createDeck(), rng);
  for (const player of state.players) player.hand = [];

  // Har kimga 4 tadan, bittadan soat strelkasi bo'yicha.
  let cursor = 0;
  for (let round = 0; round < HAND_SIZE; round += 1) {
    for (let seat = 0; seat < state.playerCount; seat += 1) {
      state.players[seat].hand.push(cards[cursor]);
      cursor += 1;
    }
  }
  for (const player of state.players) player.hand = sortHand(player.hand);

  // Qolgani kaloda. Tagidagi karta ko'zir gulini belgilaydi, o'zi yopiq
  // turadi va eng oxirida olinadi.
  state.talon = cards.slice(cursor);
  const trumpCard = state.talon[state.talon.length - 1];
  state.trumpSuit = trumpCard.suit;
  state.trumpCardId = trumpCard.id;
  state.trumpRevealed = false;

  state.roundScores = [0, 0];
  state.trick = null;
  state.guess = null;
  state.lastRoundSummary = null;
  pushEvent(state, events, 'roundStarted', { roundNumber: state.roundNumber });

  if (guessRequired) {
    state.phase = 'guess';
    state.leader = null;
    state.currentPlayer = state.guesser;
  } else {
    beginLeadPhase(state, leaderSeat, events);
  }
}

export function createMatch({ playerCount = 2, names = [], deck, rng } = {}) {
  if (playerCount !== 2 && playerCount !== 4) {
    fail('BAD_PLAYER_COUNT', "O'yinchilar soni 2 yoki 4 bo'lishi kerak.");
  }
  const state = {
    playerCount,
    players: Array.from({ length: playerCount }, (_, seat) => ({
      seat,
      name: String(names[seat] ?? '').trim().slice(0, 20) || `O'yinchi ${seat + 1}`,
      team: seat % 2,
      hand: [],
    })),
    phase: 'guess',
    roundNumber: 1,
    guesser: 0,
    guess: null,
    trumpSuit: null,
    trumpCardId: null,
    trumpRevealed: false,
    talon: [],
    leader: null,
    currentPlayer: 0,
    trick: null,
    roundScores: [0, 0],
    ketish: [0, 0],
    drawStreak: 0,
    lastTrickWinner: null,
    lastRoundSummary: null,
    matchWinnerTeam: null,
    eventSeq: 0,
    lastEvents: [],
  };
  const events = [];
  setupRound(state, { deck, rng, leaderSeat: null, guessRequired: true }, events);
  state.lastEvents = events;
  return state;
}

// 1-raund: 1-o'yinchi ko'zir e'lon qilinishidan (va qo'lini ko'rishidan)
// oldin "Qizil" yoki "Qora"ni tanlaydi. Topsa uning jamoasi, topmasa
// raqib jamoa (soat strelkasi bo'yicha keyingi o'yinchi) boshlaydi.
export function guessTrumpColor(state, color) {
  if (state.phase !== 'guess') fail('BAD_PHASE', "Hozir rang tanlash bosqichi emas.");
  if (color !== 'red' && color !== 'black') fail('BAD_COLOR', "Rang 'red' yoki 'black' bo'lishi kerak.");
  const events = [];
  const trumpColor = SUIT_BY_ID[state.trumpSuit].color;
  const correct = color === trumpColor;
  const leaderSeat = correct ? state.guesser : (state.guesser + 1) % state.playerCount;
  state.guess = { seat: state.guesser, color, correct, trumpSuit: state.trumpSuit, leaderSeat };
  pushEvent(state, events, 'guessResult', { ...state.guess });
  beginLeadPhase(state, leaderSeat, events);
  state.lastEvents = events;
  return events;
}

function takeCardsFromHand(state, seat, cardIds) {
  if (!Array.isArray(cardIds) || cardIds.length === 0) {
    fail('NO_CARDS', 'Kamida bitta karta tanlang.');
  }
  if (new Set(cardIds).size !== cardIds.length) {
    fail('DUPLICATE_CARD', 'Bitta kartani ikki marta tanlab bo‘lmaydi.');
  }
  const hand = state.players[seat].hand;
  const cards = cardIds.map((id) => {
    const card = hand.find((c) => c.id === id);
    if (!card) fail('CARD_NOT_IN_HAND', 'Tanlangan karta qo‘lingizda yo‘q.');
    return card;
  });
  state.players[seat].hand = hand.filter((c) => !cardIds.includes(c.id));
  return cards;
}

export function playCards(state, seat, cardIds) {
  if (state.phase !== 'lead' && state.phase !== 'response') {
    fail('BAD_PHASE', "Hozir karta tashlab bo‘lmaydi.");
  }
  if (seat !== state.currentPlayer) fail('NOT_YOUR_TURN', "Hozir sizning navbatingiz emas.");
  const events = [];

  if (state.phase === 'lead') {
    if (!Array.isArray(cardIds) || cardIds.length < 1 || cardIds.length > HAND_SIZE) {
      fail('BAD_COUNT', 'Bir yurishda 1 tadan 4 tagacha karta tashlanadi.');
    }
    const max = maxLeadCount(state, seat);
    if (cardIds.length > max) {
      fail('BAD_COUNT', `Hozir ko‘pi bilan ${max} ta karta yurish mumkin.`);
    }
    const hand = state.players[seat].hand;
    const selected = cardIds.map((id) => hand.find((c) => c.id === id));
    if (selected.some((c) => !c)) fail('CARD_NOT_IN_HAND', 'Tanlangan karta qo‘lingizda yo‘q.');
    if (new Set(selected.map((c) => c.suit)).size !== 1) {
      fail('MIXED_SUIT', 'Yurishda barcha kartalar bir guldan bo‘lishi kerak.');
    }
    const participants = clockwiseOrder(state, seat).filter(
      (s) => state.players[s].hand.length > 0,
    );
    const cards = takeCardsFromHand(state, seat, cardIds);
    state.leader = seat;
    state.trick = {
      leader: seat,
      leadCount: cards.length,
      leadSuit: cards[0].suit,
      autoFourTrumps: false,
      participants,
      plays: [{ seat, cards }],
      currentWinner: seat,
      targetCards: cards,
    };
    pushEvent(state, events, 'led', { seat, cards });
    advanceTurnWithinTrick(state, events);
  } else {
    const required = requiredResponseCount(state, seat);
    if (!Array.isArray(cardIds) || cardIds.length !== required) {
      fail('BAD_COUNT', `Aniq ${required} ta karta tashlash kerak.`);
    }
    // Urish majburiy emas: o'yinchi o'zi tanlagan istalgan kartalarini
    // pas qilib tashlashi mumkin, soni esa teng bo'lishi shart.
    const cards = takeCardsFromHand(state, seat, cardIds);
    const beats = canBeatSet(cards, state.trick.targetCards, state.trumpSuit);
    state.trick.plays.push({ seat, cards });
    if (beats) {
      state.trick.currentWinner = seat;
      state.trick.targetCards = cards;
    }
    pushEvent(state, events, beats ? 'beat' : 'passed', { seat, cards });
    advanceTurnWithinTrick(state, events);
  }

  state.lastEvents = events;
  return events;
}

// Qo'l tugagach: ochko yutgan jamoaga yoziladi, keyin yutgan o'yinchidan
// boshlab soat strelkasi bo'yicha bittadan, 4 taga to'lguncha karta olinadi.
export function advanceAfterTrick(state) {
  if (state.phase !== 'trickEnd' || !state.trick) {
    fail('BAD_PHASE', "Hozir qo'lni yig'ish bosqichi emas.");
  }
  const events = [];
  const winnerSeat = state.trick.currentWinner;
  const winnerTeam = state.players[winnerSeat].team;
  const points = state.trick.points ?? 0;
  state.roundScores[winnerTeam] += points;
  state.lastTrickWinner = winnerSeat;
  pushEvent(state, events, 'trickCollected', { seat: winnerSeat, team: winnerTeam, points });
  state.trick = null;

  const allHandsEmpty = state.players.every((p) => p.hand.length === 0);
  if (state.talon.length === 0 && allHandsEmpty) {
    finishRound(state, events);
    state.lastEvents = events;
    return events;
  }

  const drawnCounts = Object.fromEntries(state.players.map((p) => [p.seat, 0]));
  const order = clockwiseOrder(state, winnerSeat);
  let progressed = true;
  while (state.talon.length > 0 && progressed) {
    progressed = false;
    for (const seat of order) {
      if (state.talon.length === 0) break;
      if (state.players[seat].hand.length >= HAND_SIZE) continue;
      const card = state.talon.shift();
      state.players[seat].hand.push(card);
      drawnCounts[seat] += 1;
      progressed = true;
      // Eng oxirgi karta — yopiq ko'zir. Olinayotgan paytda hammaga
      // ochib ko'rsatiladi, keyin olgan o'yinchining qo'liga o'tadi
      // va o'yin shu ko'zir bilan davom etadi.
      if (state.talon.length === 0 && card.id === state.trumpCardId && !state.trumpRevealed) {
        state.trumpRevealed = true;
        pushEvent(state, events, 'trumpRevealed', { seat, card });
      }
    }
  }
  for (const player of state.players) player.hand = sortHand(player.hand);
  if (Object.values(drawnCounts).some((n) => n > 0)) {
    pushEvent(state, events, 'cardsDrawn', { counts: drawnCounts, talonCount: state.talon.length });
  }

  beginLeadPhase(state, winnerSeat, events);
  state.lastEvents = events;
  return events;
}

function finishRound(state, events) {
  const result = applyRoundResult({
    scores: state.roundScores,
    ketish: state.ketish,
    drawStreak: state.drawStreak,
  });
  state.ketish = result.ketish;
  state.drawStreak = result.drawStreak;
  state.matchWinnerTeam = result.matchWinnerTeam;
  state.lastRoundSummary = {
    roundNumber: state.roundNumber,
    scores: [...state.roundScores],
    winnerTeam: result.winnerTeam,
    loserTeam: result.loserTeam,
    penalty: result.penalty,
    ketish: [...state.ketish],
    drawStreak: state.drawStreak,
    matchWinnerTeam: result.matchWinnerTeam,
    lastTrickWinner: state.lastTrickWinner,
  };
  state.phase = result.matchWinnerTeam === null ? 'roundEnd' : 'matchEnd';
  state.currentPlayer = null;
  state.leader = null;
  pushEvent(state, events, result.matchWinnerTeam === null ? 'roundEnded' : 'matchEnded', {
    summary: state.lastRoundSummary,
  });
}

export function startNextRound(state, { deck, rng } = {}) {
  if (state.phase !== 'roundEnd') fail('BAD_PHASE', "Keyingi raundni boshlab bo‘lmaydi.");
  const events = [];
  state.roundNumber += 1;
  // Keyingi raundni oxirgi qo'lni yutgan o'yinchi boshlaydi.
  setupRound(
    state,
    { deck, rng, leaderSeat: state.lastTrickWinner ?? 0, guessRequired: false },
    events,
  );
  state.lastEvents = events;
  return events;
}

export function rematch(state, { deck, rng } = {}) {
  if (state.phase !== 'matchEnd' && state.phase !== 'roundEnd') {
    fail('BAD_PHASE', "Qayta o'yinni hozir boshlab bo‘lmaydi.");
  }
  const events = [];
  state.ketish = [0, 0];
  state.drawStreak = 0;
  state.roundNumber = 1;
  state.lastTrickWinner = null;
  state.matchWinnerTeam = null;
  setupRound(state, { deck, rng, leaderSeat: null, guessRequired: true }, events);
  state.lastEvents = events;
  return events;
}

// Bitta o'yinchiga ko'rinadigan holat. Boshqalarning kartasi va ochilmagan
// ko'zir bu yerga umuman kirmaydi — online rejimda mijozga faqat shu ketadi.
export function viewForSeat(state, seat) {
  const guessing = state.phase === 'guess';
  return {
    playerCount: state.playerCount,
    phase: state.phase,
    roundNumber: state.roundNumber,
    viewerSeat: seat,
    guesser: state.guesser,
    guess: guessing ? null : state.guess,
    trumpSuit: guessing ? null : state.trumpSuit,
    trumpRevealed: state.trumpRevealed,
    // Ko'zir kartasi o'yin payti o'rtada ochiq turadi (masalan, 7♥ Olma),
    // lekin baribir eng oxirida olinadi. Rang tanlashdan oldin yashirin.
    trumpCard: guessing ? null : cardFromId(state.trumpCardId),
    talonCount: state.talon.length,
    leader: state.leader,
    currentPlayer: state.currentPlayer,
    players: state.players.map((p) => ({
      seat: p.seat,
      name: p.name,
      team: p.team,
      handCount: p.hand.length,
      isViewer: p.seat === seat,
      hand: p.seat === seat && !guessing ? p.hand : undefined,
    })),
    trick: state.trick
      ? {
          leader: state.trick.leader,
          leadCount: state.trick.leadCount,
          leadSuit: state.trick.leadSuit,
          autoFourTrumps: state.trick.autoFourTrumps,
          participants: [...state.trick.participants],
          // Pas qilingan kartalar qo'l davom etayotganda hech kimga ko'rinmaydi —
          // faqat yurgan va urgan kartalar ochiq turadi. Qo'l tugaganda
          // (trickEnd) yopiq kartalar ochilib, nima pas qilingani ko'rinadi.
          plays: (() => {
            const out = [];
            let target = null;
            let targetSeat = null;
            for (const play of state.trick.plays) {
              if (target === null) {
                out.push({ seat: play.seat, cards: play.cards, kind: 'lead', beatenSeat: null });
                target = play.cards;
                targetSeat = play.seat;
              } else if (canBeatSet(play.cards, target, state.trumpSuit)) {
                out.push({ seat: play.seat, cards: play.cards, kind: 'beat', beatenSeat: targetSeat });
                target = play.cards;
                targetSeat = play.seat;
              } else {
                out.push({
                  seat: play.seat,
                  cards: state.phase === 'trickEnd'
                    ? play.cards
                    : play.cards.map(() => ({ hidden: true })),
                  kind: 'pass',
                  beatenSeat: null,
                });
              }
            }
            return out;
          })(),
          currentWinner: state.trick.currentWinner,
          targetCards: state.trick.targetCards,
          points: state.trick.points ?? null,
        }
      : null,
    roundScores: [...state.roundScores],
    ketish: [...state.ketish],
    drawStreak: state.drawStreak,
    penaltyLadder: penaltyLadder(state.drawStreak),
    lastTrickWinner: state.lastTrickWinner,
    lastRoundSummary: state.lastRoundSummary,
    matchWinnerTeam: state.matchWinnerTeam,
    maxLeadCount:
      state.phase === 'lead' && state.currentPlayer === seat ? maxLeadCount(state, seat) : null,
    requiredCount:
      state.phase === 'response' && state.currentPlayer === seat
        ? requiredResponseCount(state, seat)
        : null,
    lastEvents: state.lastEvents,
  };
}

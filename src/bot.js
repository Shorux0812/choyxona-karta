// "4 talik" kompyuter o'yinchisi (bot).
//
// Bot faqat o'ziga ko'rinadigan ma'lumotdan foydalanadi: o'z qo'li, stoldagi
// kartalar, ochilgan ko'zir, hisob va o'zi eslab qolgan o'ynalgan kartalar.
// Boshqalarning qo'li va kaloda tartibi unga berilmaydi — u ularni
// ehtimollar orqali baholaydi:
//
//   1. Barcha qonuniy yurishlar sanab chiqiladi (yurishda bir guldan
//      1-4 ta, javobda aniq shuncha karta).
//   2. Ko'rinmagan kartalar (raqib qo'llari + kaloda) tasodifiy taqsimlab,
//      ko'p marta simulyatsiya qilinadi (Monte-Carlo). Kaloda tagidagi
//      o'rtada ochiq turgan ko'zir kartasi ham hisobga olinadi.
//   3. Har bir yurish uchun qo'lni yutish ehtimoli va kutilgan ochko
//      farqi hisoblanadi, eng yaxshisi tanlanadi.
//
// Qiyinlik: easy — sodda evristika, medium — kam simulyatsiya,
// hard — ko'p simulyatsiya.

import { createDeck, canBeatSet } from './game.js';

const DIFFICULTY = {
  easy: { samples: 0, noise: 6 },
  medium: { samples: 140, noise: 0.6 },
  hard: { samples: 520, noise: 0 },
};

function combinations(items, k) {
  if (k === 0) return [[]];
  if (items.length < k) return [];
  const [head, ...tail] = items;
  return [
    ...combinations(tail, k - 1).map((rest) => [head, ...rest]),
    ...combinations(tail, k),
  ];
}

// Kartaning kelajakdagi qiymati (ochkosidan tashqari): ko'zir va katta
// kartalar qo'lda qolsa keyingi qo'llarda ham yordam beradi.
function futureValue(card, trumpSuit) {
  let value = 0;
  if (card.suit === trumpSuit) value += 1.6 + card.strength * 0.42;
  if (card.rank === 'A') value += 1.4;
  else if (card.rank === '10') value += 0.8;
  else if (card.rank === 'K') value += 0.45;
  else if (card.rank === 'Q') value += 0.25;
  else if (card.rank === 'J') value += 0.15;
  return value;
}

// Qo'lda qolgan kartaning ochkosi qanchalik ishonchli olinishi:
// katta ko'zir deyarli kafolatli, past karta esa ko'pincha raqibga ketadi.
function captureFactor(card, trumpSuit) {
  if (card.suit === trumpSuit) return 0.5 + card.strength * 0.055;
  if (card.rank === 'A') return 0.85;
  if (card.rank === '10') return 0.7;
  if (card.rank === 'K') return 0.55;
  if (card.rank === 'Q') return 0.45;
  if (card.rank === 'J') return 0.35;
  return 0.25;
}

function handValue(cards, trumpSuit) {
  return cards.reduce(
    (sum, c) => sum + c.points * captureFactor(c, trumpSuit) + futureValue(c, trumpSuit),
    0,
  );
}

function playCost(cards, trumpSuit) {
  return cards.reduce((sum, c) => sum + futureValue(c, trumpSuit), 0);
}

function trickPoints(plays) {
  return plays.reduce((sum, p) => sum + p.cards.reduce((s, c) => s + (c.points ?? 0), 0), 0);
}

// Simulyatsiyadagi boshqa o'yinchining taxminiy xatti-harakati:
// sherigi yutayotgan bo'lsa pas qiladi, raqib yutayotgan bo'lsa
// arzonroq urish bilan qo'lni olishga harakat qiladi.
function simulateResponse({ hand, targetCards, currentWinnerTeam, seatTeam, trumpSuit, pointsAtStake, isLast }) {
  const required = Math.min(targetCards.length, hand.length);
  const options = combinations(hand, required);
  const byCost = [...options].sort((a, b) => playCost(a, trumpSuit) - playCost(b, trumpSuit));
  if (currentWinnerTeam === seatTeam) {
    return byCost[0]; // sherikni urmaydi, eng arzon kartalarini beradi
  }
  const beating = byCost.filter((cards) => canBeatSet(cards, targetCards, trumpSuit));
  if (beating.length > 0) {
    const cheapest = beating[0];
    const cost = playCost(cheapest, trumpSuit);
    if (isLast || pointsAtStake >= 4 || cost <= pointsAtStake * 0.7 + 1.5) {
      return cheapest;
    }
  }
  return byCost[0];
}

export class BotBrain {
  constructor({ difficulty = 'hard', rng = Math.random } = {}) {
    this.difficulty = DIFFICULTY[difficulty] ? difficulty : 'hard';
    this.rng = rng;
    this.seen = new Set();
    this.lastRound = null;
  }

  // Ko'rinishdagi ochiq kartalarni eslab qoladi. Yangi raundda xotira tozalanadi.
  observe(view) {
    if (!view) return;
    if (this.lastRound !== view.roundNumber) {
      this.seen.clear();
      this.lastRound = view.roundNumber;
    }
    const me = view.players[view.viewerSeat];
    for (const card of me?.hand ?? []) this.seen.add(card.id);
    for (const play of view.trick?.plays ?? []) {
      for (const card of play.cards) if (card.id) this.seen.add(card.id);
    }
    if (view.trumpCard) this.seen.add(view.trumpCard.id);
  }

  chooseGuess() {
    // Hech qanday ma'lumot yo'q — 50/50.
    return this.rng() < 0.5 ? 'red' : 'black';
  }

  legalMoves(view) {
    const me = view.players[view.viewerSeat];
    const hand = me.hand ?? [];
    if (view.phase === 'lead') {
      const max = view.maxLeadCount ?? Math.min(4, hand.length);
      const moves = [];
      const suits = [...new Set(hand.map((c) => c.suit))];
      for (const suit of suits) {
        const group = hand.filter((c) => c.suit === suit);
        for (let k = 1; k <= Math.min(max, group.length); k += 1) {
          moves.push(...combinations(group, k));
        }
      }
      return moves;
    }
    if (view.phase === 'response') {
      return combinations(hand, view.requiredCount ?? 0);
    }
    return [];
  }

  unseenPool(view) {
    return createDeck().filter((card) => !this.seen.has(card.id));
  }

  // Ko'rinmagan kartalarni berilgan o'rinlarga tasodifiy taqsimlaydi.
  sampleHands(view, seats) {
    let pool = this.unseenPool(view);
    // Ko'zir kartasi o'rtada ochiq turadi va seen ichida bor. Agar biror
    // ko'rinishda u berilmagan bo'lsa, kaloda tagidagi bitta ko'zir hech
    // kimning qo'lida bo'lishi mumkin emasligini hisobga olamiz.
    if (!view.trumpCard && !view.trumpRevealed && view.talonCount > 0) {
      const trumpInPool = pool.filter((c) => c.suit === view.trumpSuit);
      if (trumpInPool.length > 0) {
        const bottom = trumpInPool[Math.floor(this.rng() * trumpInPool.length)];
        pool = pool.filter((c) => c.id !== bottom.id);
      }
    }
    // Fisher-Yates
    for (let i = pool.length - 1; i > 0; i -= 1) {
      const j = Math.floor(this.rng() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    const hands = new Map();
    let cursor = 0;
    for (const seat of seats) {
      const count = view.players[seat].handCount;
      hands.set(seat, pool.slice(cursor, cursor + count));
      cursor += count;
    }
    return hands;
  }

  // Bitta simulyatsiya: bot yurishidan keyin qolganlar javob beradi.
  simulate(view, candidate, sampledHands) {
    const trumpSuit = view.trumpSuit;
    const mySeat = view.viewerSeat;
    const myTeam = view.players[mySeat].team;
    let plays;
    let participants;
    let currentWinner;
    let targetCards;

    if (view.phase === 'lead') {
      participants = view.players
        .filter((p) => p.handCount > 0)
        .map((p) => p.seat);
      // Soat strelkasi tartibi botdan boshlanadi.
      participants.sort(
        (a, b) => ((a - mySeat + view.playerCount) % view.playerCount)
          - ((b - mySeat + view.playerCount) % view.playerCount),
      );
      plays = [{ seat: mySeat, cards: candidate }];
      currentWinner = mySeat;
      targetCards = candidate;
    } else {
      participants = view.trick.participants;
      plays = [...view.trick.plays, { seat: mySeat, cards: candidate }];
      if (canBeatSet(candidate, view.trick.targetCards, trumpSuit)) {
        currentWinner = mySeat;
        targetCards = candidate;
      } else {
        currentWinner = view.trick.currentWinner;
        targetCards = view.trick.targetCards;
      }
    }

    const playedSeats = new Set(plays.map((p) => p.seat));
    const remaining = participants.filter((seat) => !playedSeats.has(seat));
    const remainingHands = new Map();

    remaining.forEach((seat, index) => {
      const hand = sampledHands.get(seat) ?? [];
      const cards = simulateResponse({
        hand,
        targetCards,
        currentWinnerTeam: view.players[currentWinner].team,
        seatTeam: view.players[seat].team,
        trumpSuit,
        pointsAtStake: trickPoints(plays),
        isLast: index === remaining.length - 1,
      });
      plays.push({ seat, cards });
      remainingHands.set(seat, hand.filter((c) => !cards.includes(c)));
      if (canBeatSet(cards, targetCards, trumpSuit)) {
        currentWinner = seat;
        targetCards = cards;
      }
    });

    const points = trickPoints(plays);
    const winnerTeam = view.players[currentWinner].team;
    const pointsDiff = winnerTeam === myTeam ? points : -points;

    // Qo'lda qolgan kartalar qiymati ham hisobga olinadi.
    const myHand = view.players[mySeat].hand ?? [];
    const myRemaining = myHand.filter((c) => !candidate.includes(c));
    let futureDiff = handValue(myRemaining, trumpSuit);
    for (const [seat, cards] of remainingHands) {
      const value = handValue(cards, trumpSuit);
      futureDiff += view.players[seat].team === myTeam ? value * 0.5 : -value * 0.5;
    }

    return {
      score: pointsDiff + futureDiff * 0.75 - playCost(candidate, trumpSuit) * 0.55,
      pointsDiff,
      won: winnerTeam === myTeam,
    };
  }

  heuristicScore(view, candidate) {
    const trumpSuit = view.trumpSuit;
    const points = candidate.reduce((s, c) => s + c.points, 0);
    if (view.phase === 'lead') {
      const isTrumpLead = candidate[0].suit === trumpSuit;
      const myTrumps = (view.players[view.viewerSeat].hand ?? [])
        .filter((c) => c.suit === trumpSuit).length;
      let score = -points * 0.4 - playCost(candidate, trumpSuit);
      if (isTrumpLead && myTrumps >= 3) score += 2.5; // ko'zir ko'p bo'lsa bosim qilish foydali
      if (candidate.length >= 3) score += 0.8;
      return score;
    }
    const beats = canBeatSet(candidate, view.trick.targetCards, trumpSuit);
    const currentWinnerTeam = view.players[view.trick.currentWinner].team;
    const myTeam = view.players[view.viewerSeat].team;
    const stake = trickPoints(view.trick.plays) + points;
    if (beats && currentWinnerTeam !== myTeam) return stake - playCost(candidate, trumpSuit);
    if (beats && currentWinnerTeam === myTeam) return -6 - playCost(candidate, trumpSuit);
    return -points * 0.5 - playCost(candidate, trumpSuit);
  }

  chooseMove(view) {
    this.observe(view);
    const moves = this.legalMoves(view);
    if (moves.length === 0) return null;
    const { samples, noise } = DIFFICULTY[this.difficulty];

    if (samples === 0) {
      let best = null;
      for (const move of moves) {
        const score = this.heuristicScore(view, move) + this.rng() * noise;
        if (!best || score > best.score) best = { move, score };
      }
      return {
        cardIds: best.move.map((c) => c.id),
        winProbability: null,
        expectedPoints: null,
        samples: 0,
      };
    }

    // Simulyatsiya qilinadigan o'rinlar: botdan keyin javob beradiganlar.
    let simSeats;
    if (view.phase === 'lead') {
      simSeats = view.players
        .filter((p) => p.seat !== view.viewerSeat && p.handCount > 0)
        .map((p) => p.seat);
    } else {
      const played = new Set(view.trick.plays.map((p) => p.seat));
      simSeats = view.trick.participants.filter(
        (seat) => seat !== view.viewerSeat && !played.has(seat),
      );
    }

    // Barcha yurishlar bir xil tasodifiy dunyolarda baholanadi — adolatli solishtirish.
    const worlds = Array.from({ length: samples }, () => this.sampleHands(view, simSeats));

    let best = null;
    for (const move of moves) {
      let totalScore = 0;
      let totalPoints = 0;
      let wins = 0;
      for (const world of worlds) {
        const result = this.simulate(view, move, world);
        totalScore += result.score;
        totalPoints += result.pointsDiff;
        if (result.won) wins += 1;
      }
      const score = totalScore / samples + this.rng() * noise;
      if (!best || score > best.score) {
        best = {
          move,
          score,
          winProbability: wins / samples,
          expectedPoints: totalPoints / samples,
        };
      }
    }

    return {
      cardIds: best.move.map((c) => c.id),
      winProbability: best.winProbability,
      expectedPoints: best.expectedPoints,
      samples,
    };
  }
}

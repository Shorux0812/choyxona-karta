import test from 'node:test';
import assert from 'node:assert/strict';
import { BotBrain } from '../src/bot.js';
import {
  cardFromId,
  createMatch,
  guessTrumpColor,
  playCards,
  advanceAfterTrick,
  startNextRound,
  viewForSeat,
} from '../src/game.js';

const C = cardFromId;

function mulberry32(seed) {
  let a = seed;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeView(overrides = {}) {
  return {
    playerCount: 2,
    phase: 'response',
    roundNumber: 1,
    viewerSeat: 1,
    guesser: 0,
    guess: null,
    trumpSuit: 'clubs',
    trumpRevealed: false,
    trumpCard: null,
    talonCount: 20,
    leader: 0,
    currentPlayer: 1,
    players: [
      { seat: 0, name: 'Odam', team: 0, handCount: 3 },
      {
        seat: 1, name: 'Kompyuter', team: 1, handCount: 4,
        hand: [C('clubs-6'), C('hearts-6'), C('spades-7'), C('diamonds-8')],
      },
    ],
    trick: {
      leader: 0, leadCount: 1, leadSuit: 'hearts', autoFourTrumps: false,
      participants: [0, 1],
      plays: [{ seat: 0, cards: [C('hearts-A')] }],
      currentWinner: 0,
      targetCards: [C('hearts-A')],
      points: null,
    },
    roundScores: [0, 0],
    ketish: [0, 0],
    drawStreak: 0,
    penaltyLadder: [2, 4, 6],
    lastTrickWinner: null,
    lastRoundSummary: null,
    matchWinnerTeam: null,
    maxLeadCount: null,
    requiredCount: 1,
    lastEvents: [],
    ...overrides,
  };
}

test('bot: katta ochkoni arzon ko\'zir bilan uradi va ehtimolni hisoblaydi', () => {
  const brain = new BotBrain({ difficulty: 'hard', rng: mulberry32(42) });
  const decision = brain.chooseMove(makeView());
  assert.deepEqual(decision.cardIds, ['clubs-6']);
  assert.ok(decision.winProbability > 0.9);
  assert.ok(decision.expectedPoints > 5);
  assert.equal(decision.samples, 520);
});

test('bot: sherigi yutayotgan arzon qo\'lda katta ko\'zirni sarflamaydi', () => {
  const view = makeView({
    playerCount: 4,
    viewerSeat: 2,
    currentPlayer: 2,
    talonCount: 12,
    players: [
      { seat: 0, name: 'Sherik', team: 0, handCount: 3 },
      { seat: 1, name: 'Raqib 1', team: 1, handCount: 3 },
      {
        seat: 2, name: 'Kompyuter', team: 0, handCount: 4,
        hand: [C('clubs-A'), C('hearts-6'), C('spades-7'), C('diamonds-8')],
      },
      { seat: 3, name: 'Raqib 2', team: 1, handCount: 4 },
    ],
    trick: {
      leader: 0, leadCount: 1, leadSuit: 'hearts', autoFourTrumps: false,
      participants: [0, 1, 2, 3],
      plays: [
        { seat: 0, cards: [C('hearts-9')] },
        { seat: 1, cards: [C('spades-6')] },
      ],
      currentWinner: 0,
      targetCards: [C('hearts-9')],
      points: null,
    },
  });
  const brain = new BotBrain({ difficulty: 'hard', rng: mulberry32(7) });
  const decision = brain.chooseMove(view);
  assert.notDeepEqual(decision.cardIds, ['clubs-A']);
});

test('bot: yurishda faqat bir guldan va ruxsat etilgan sonda yuradi', () => {
  const view = makeView({
    phase: 'lead',
    currentPlayer: 1,
    leader: 1,
    trick: null,
    maxLeadCount: 2,
    requiredCount: null,
  });
  for (const difficulty of ['easy', 'medium', 'hard']) {
    const brain = new BotBrain({ difficulty, rng: mulberry32(3) });
    const decision = brain.chooseMove(view);
    assert.ok(decision.cardIds.length >= 1 && decision.cardIds.length <= 2);
    const suits = new Set(decision.cardIds.map((id) => C(id).suit));
    assert.equal(suits.size, 1);
  }
});

test('bot: javobda aniq shuncha karta tashlaydi', () => {
  const view = makeView({
    requiredCount: 3,
    trick: {
      leader: 0, leadCount: 3, leadSuit: 'hearts', autoFourTrumps: false,
      participants: [0, 1],
      plays: [{ seat: 0, cards: [C('hearts-9'), C('hearts-J'), C('hearts-Q')] }],
      currentWinner: 0,
      targetCards: [C('hearts-9'), C('hearts-J'), C('hearts-Q')],
      points: null,
    },
  });
  const brain = new BotBrain({ difficulty: 'medium', rng: mulberry32(11) });
  const decision = brain.chooseMove(view);
  assert.equal(decision.cardIds.length, 3);
});

test('bot: rang tanlovi 50/50, faqat qizil yoki qora', () => {
  const brain = new BotBrain({ rng: mulberry32(5) });
  for (let i = 0; i < 20; i += 1) {
    assert.ok(['red', 'black'].includes(brain.chooseGuess()));
  }
});

// Botlar bir-biriga qarshi to'liq o'yin o'ynaydi: barcha yurishlar qonuniy,
// har raundda 120 ochko o'ynaladi, o'yin 12 ketish bilan tugaydi.
function playBotMatch(playerCount, seed) {
  const rng = mulberry32(seed);
  const state = createMatch({ playerCount, rng });
  const brains = Array.from({ length: playerCount }, (_, seat) =>
    new BotBrain({ difficulty: 'medium', rng: mulberry32(seed * 100 + seat) }));
  for (let guard = 0; guard < 20000; guard += 1) {
    for (let seat = 0; seat < playerCount; seat += 1) {
      brains[seat].observe(viewForSeat(state, seat));
    }
    if (state.phase === 'guess') {
      guessTrumpColor(state, brains[state.guesser].chooseGuess());
    } else if (state.phase === 'lead' || state.phase === 'response') {
      const seat = state.currentPlayer;
      const decision = brains[seat].chooseMove(viewForSeat(state, seat));
      assert.ok(decision, 'bot yurish topishi kerak');
      playCards(state, seat, decision.cardIds);
    } else if (state.phase === 'trickEnd') {
      advanceAfterTrick(state);
    } else if (state.phase === 'roundEnd') {
      assert.equal(state.lastRoundSummary.scores[0] + state.lastRoundSummary.scores[1], 120);
      startNextRound(state, { rng });
    } else if (state.phase === 'matchEnd') {
      assert.equal(state.lastRoundSummary.scores[0] + state.lastRoundSummary.scores[1], 120);
      assert.ok(state.ketish.some((k) => k >= 12));
      return state;
    }
  }
  assert.fail('bot o\'yini tugamadi');
}

test('bot: 2 kishilik to\'liq o\'yin (kompyuter kompyuterga qarshi)', () => {
  playBotMatch(2, 17);
});

test('bot: 4 kishilik to\'liq o\'yin (1 odam o\'rniga ham kompyuterlar)', () => {
  playBotMatch(4, 23);
});

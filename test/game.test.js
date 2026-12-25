import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SUITS,
  createDeck,
  cardFromId,
  canBeatCard,
  canBeatSet,
  penaltyLadder,
  applyRoundResult,
  createMatch,
  guessTrumpColor,
  playCards,
  advanceAfterTrick,
  startNextRound,
  viewForSeat,
  maxLeadCount,
} from '../src/game.js';

const C = cardFromId;

// Berilgan qo'llar va ko'zir kartasi bilan to'liq 36 kartali koloda yasaydi.
// Qolgan kartalar bo'sh joylarga va kalodaning o'rtasiga tartib bilan tushadi.
function deckFor({ playerCount = 2, hands = {}, trumpCard, talonTop = [] }) {
  const used = new Set([...Object.values(hands).flat(), ...talonTop, trumpCard]);
  const rest = createDeck().map((c) => c.id).filter((id) => !used.has(id));
  const fullHands = Array.from({ length: playerCount }, (_, seat) => {
    const hand = [...(hands[seat] ?? [])];
    while (hand.length < 4) hand.push(rest.shift());
    return hand;
  });
  const talon = [...talonTop, ...rest, trumpCard];
  const deck = [];
  for (let i = 0; i < 4; i += 1) {
    for (let seat = 0; seat < playerCount; seat += 1) deck.push(fullHands[seat][i]);
  }
  return [...deck, ...talon];
}

function mulberry32(seed) {
  let a = seed;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('koloda: 36 karta, har gulda 30, jami 120 ochko', () => {
  const deck = createDeck();
  assert.equal(deck.length, 36);
  assert.equal(new Set(deck.map((c) => c.id)).size, 36);
  for (const suit of SUITS) {
    const cards = deck.filter((c) => c.suit === suit.id);
    assert.equal(cards.length, 9, suit.name);
    assert.equal(cards.reduce((s, c) => s + c.points, 0), 30, suit.name);
  }
  assert.equal(deck.reduce((s, c) => s + c.points, 0), 120);
  // Kuchi: A > 10 > K > Q > J > 9 > 8 > 7 > 6
  const order = ['A', '10', 'K', 'Q', 'J', '9', '8', '7', '6'].map((r) => C(`clubs-${r}`).strength);
  assert.deepEqual(order, [...order].sort((a, b) => b - a));
});

test('urish misollari (ko\'zir Chilli ♣)', () => {
  const trump = 'clubs';
  // 6♣ A♥ ni uradi.
  assert.equal(canBeatCard(C('clubs-6'), C('hearts-A'), trump), true);
  // 9♥ J♥ ga: Q♥ K♥ uradi.
  assert.equal(canBeatSet([C('hearts-Q'), C('hearts-K')], [C('hearts-9'), C('hearts-J')], trump), true);
  // 9♥ J♥ ga: 10♥ 6♣ uradi.
  assert.equal(canBeatSet([C('hearts-10'), C('clubs-6')], [C('hearts-9'), C('hearts-J')], trump), true);
  // 9♥ J♥ ga: 6♣ 7♣ uradi.
  assert.equal(canBeatSet([C('clubs-6'), C('clubs-7')], [C('hearts-9'), C('hearts-J')], trump), true);
  // 9♥ J♥ ga: A♠ A♦ urmaydi.
  assert.equal(canBeatSet([C('spades-A'), C('diamonds-A')], [C('hearts-9'), C('hearts-J')], trump), false);
  // Ko'zirni faqat kattaroq ko'zir uradi.
  assert.equal(canBeatCard(C('hearts-A'), C('clubs-6'), trump), false);
  assert.equal(canBeatCard(C('clubs-7'), C('clubs-6'), trump), true);
  assert.equal(canBeatCard(C('clubs-6'), C('clubs-7'), trump), false);
  // 6♣ A♥ ni faqat Chilli ko'zir bo'lganda uradi, har vaziyatda emas.
  assert.equal(canBeatCard(C('clubs-6'), C('hearts-A'), 'hearts'), false);
  assert.equal(canBeatCard(C('clubs-6'), C('hearts-A'), 'spades'), false);
  assert.equal(canBeatCard(C('clubs-6'), C('hearts-A'), 'diamonds'), false);
  // Ko'zir Chilli bo'lmasa 10♥ 6♣ ham, 6♣ 7♣ ham 9♥ J♥ ni ura olmaydi — pas.
  assert.equal(canBeatSet([C('hearts-10'), C('clubs-6')], [C('hearts-9'), C('hearts-J')], 'spades'), false);
  assert.equal(canBeatSet([C('clubs-6'), C('clubs-7')], [C('hearts-9'), C('hearts-J')], 'diamonds'), false);
  // Juftlash tartibi muhim emas: Q♥ 10♥ ham 9♥ J♥ ni uradi (Q->J, 10->9).
  assert.equal(canBeatSet([C('hearts-Q'), C('hearts-10')], [C('hearts-9'), C('hearts-J')], trump), true);
  // Hammasini ura olmasa — pas, urish hisoblanmaydi.
  assert.equal(canBeatSet([C('hearts-Q'), C('spades-A')], [C('hearts-9'), C('hearts-J')], trump), false);
});

test('birinchi raund: rang topilsa o\'z jamoasi, topilmasa raqib boshlaydi', () => {
  const deck = deckFor({ trumpCard: 'hearts-6' }); // ko'zir Olma — qizil
  const state = createMatch({ playerCount: 2, deck });

  // Tanlovdan oldin qo'l ham, ko'zir ham ko'rinmaydi.
  const before = viewForSeat(state, 0);
  assert.equal(before.phase, 'guess');
  assert.equal(before.trumpSuit, null);
  assert.equal(before.players[0].hand, undefined);

  guessTrumpColor(state, 'black'); // topmadi
  assert.equal(state.currentPlayer, 1);
  assert.equal(state.trumpSuit, 'hearts');

  // Boshqaning kartasi ko'rinishda yo'q, ko'zir kartasi esa o'rtada ochiq turadi.
  const view = viewForSeat(state, 0);
  assert.equal(view.players[0].hand.length, 4);
  assert.equal(view.players[1].hand, undefined);
  assert.equal(view.trumpCard.id, 'hearts-6');
  assert.equal(viewForSeat(state, 1).trumpCard.id, 'hearts-6');

  const state2 = createMatch({ playerCount: 4, deck: deckFor({ playerCount: 4, trumpCard: 'hearts-6' }) });
  guessTrumpColor(state2, 'red'); // topdi
  assert.equal(state2.currentPlayer, 0);
});

test('yurish bir guldan, javob aniq shuncha karta, pas ixtiyoriy kartalar bilan', () => {
  const deck = deckFor({
    hands: {
      0: ['hearts-9', 'hearts-J', 'spades-6', 'spades-7'],
      1: ['clubs-6', 'clubs-7', 'hearts-A', 'spades-A'],
    },
    trumpCard: 'clubs-10',
  });
  const state = createMatch({ playerCount: 2, deck });
  guessTrumpColor(state, 'black'); // ko'zir Chilli — qora, 1-o'yinchi boshlaydi
  assert.equal(state.currentPlayer, 0);

  // Aralash gul bilan yurib bo'lmaydi.
  assert.throws(() => playCards(state, 0, ['hearts-9', 'spades-6']), /bir guldan/);
  // Navbat boshqaniki bo'lsa ham bo'lmaydi.
  assert.throws(() => playCards(state, 1, ['clubs-6']), /navbat/);

  playCards(state, 0, ['hearts-9', 'hearts-J']);
  assert.equal(state.phase, 'response');
  assert.equal(state.currentPlayer, 1);

  // 2 ta kartaga 1 ta pas qilib bo'lmaydi — soni teng bo'lishi shart.
  assert.throws(() => playCards(state, 1, ['clubs-6']), /Aniq 2 ta/);

  // Urishi mumkin bo'lsa ham majburiy emas: o'zi tanlagan kartalarini beradi.
  // A♥ bitta kartani ursa ham, A♠ ikkinchisini urmaydi — qo'l boshlaganniki.
  playCards(state, 1, ['hearts-A', 'spades-A']);
  assert.equal(state.phase, 'trickEnd');
  assert.equal(state.trick.currentWinner, 0);
});

test('4 kishida keyingi o\'yinchi ayni paytda yutayotgan kartalarni uradi, sherikni ham urish mumkin', () => {
  const deck = deckFor({
    playerCount: 4,
    hands: {
      0: ['hearts-9', 'hearts-J', 'spades-6', 'spades-7'],
      1: ['hearts-Q', 'hearts-K', 'spades-8', 'spades-9'],
      2: ['hearts-A', 'clubs-6', 'diamonds-6', 'diamonds-7'],
      3: ['spades-J', 'spades-Q', 'diamonds-8', 'diamonds-9'],
    },
    trumpCard: 'clubs-10',
  });
  const state = createMatch({ playerCount: 4, deck });
  guessTrumpColor(state, 'black');
  playCards(state, 0, ['hearts-9', 'hearts-J']);
  playCards(state, 1, ['hearts-Q', 'hearts-K']); // urdi, endi shu yutyapti
  assert.equal(state.trick.currentWinner, 1);
  // 2-o'yinchi 0 ning sherigi, lekin urishi kerak bo'lgan kartalar — 1 niki.
  playCards(state, 2, ['hearts-A', 'clubs-6']); // Q♥ K♥ ni uradi
  assert.equal(state.trick.currentWinner, 2);
  playCards(state, 3, ['spades-J', 'spades-Q']); // pas
  assert.equal(state.phase, 'trickEnd');
  assert.equal(state.trick.currentWinner, 2);
});

test('hammasini ura olmasa pas bo\'ladi, oldingi yutuvchi qoladi va keyingi ham o\'sha kartalarni uradi', () => {
  const deck = deckFor({
    playerCount: 4,
    hands: {
      0: ['hearts-9', 'hearts-J', 'spades-6', 'spades-7'],
      1: ['hearts-Q', 'spades-A', 'spades-8', 'spades-9'],
      2: ['hearts-10', 'clubs-6', 'diamonds-6', 'diamonds-7'],
      3: ['spades-J', 'spades-Q', 'diamonds-8', 'diamonds-9'],
    },
    trumpCard: 'clubs-10',
  });
  const state = createMatch({ playerCount: 4, deck });
  guessTrumpColor(state, 'black');
  playCards(state, 0, ['hearts-9', 'hearts-J']);
  playCards(state, 1, ['hearts-Q', 'spades-A']); // hammasini ura olmadi — pas
  assert.equal(state.trick.currentWinner, 0);
  playCards(state, 2, ['hearts-10', 'clubs-6']); // 9♥ J♥ ni uradi
  assert.equal(state.trick.currentWinner, 2);
  playCards(state, 3, ['spades-J', 'spades-Q']);
  assert.equal(state.trick.currentWinner, 2);
});

test('karta olish: yutgandan boshlab bittadan soat strelkasi bo\'yicha, 4 taga to\'lguncha', () => {
  const deck = deckFor({
    hands: {
      0: ['hearts-9', 'hearts-8', 'spades-6', 'spades-7'],
      1: ['spades-9', 'spades-8', 'diamonds-J', 'diamonds-Q'],
    },
    trumpCard: 'clubs-10',
    talonTop: ['diamonds-6', 'diamonds-7', 'diamonds-8', 'diamonds-9'],
  });
  const state = createMatch({ playerCount: 2, deck });
  guessTrumpColor(state, 'black');
  playCards(state, 0, ['hearts-9', 'hearts-8']);
  playCards(state, 1, ['spades-9', 'spades-8']); // pas, 0 yutdi
  advanceAfterTrick(state);
  // Tartib: 0 oladi, 1 oladi, yana 0, yana 1 — qo'llar 4 tadan, teng.
  const hand0 = state.players[0].hand.map((c) => c.id);
  const hand1 = state.players[1].hand.map((c) => c.id);
  assert.equal(hand0.length, 4);
  assert.equal(hand1.length, 4);
  assert.ok(hand0.includes('diamonds-6') && hand0.includes('diamonds-8'));
  assert.ok(hand1.includes('diamonds-7') && hand1.includes('diamonds-9'));
  // Keyingi qo'lni yutgan boshlaydi.
  assert.equal(state.currentPlayer, 0);
  assert.equal(state.roundScores[0], 0); // 9,8,9,8 — hammasi 0 ochko
});

test('to\'rtta ko\'zir navbatni oladi va avtomatik tushadi (tarqatishda)', () => {
  const deck = deckFor({
    hands: {
      0: ['hearts-6', 'hearts-7', 'hearts-8', 'hearts-9'],
      1: ['clubs-A', 'clubs-K', 'clubs-Q', 'clubs-J'],
    },
    trumpCard: 'clubs-6',
  });
  const state = createMatch({ playerCount: 2, deck });
  guessTrumpColor(state, 'black'); // 0 boshlashi kerak edi, lekin 1 da 4 ko'zir
  assert.equal(state.phase, 'response');
  assert.equal(state.trick.leader, 1);
  assert.equal(state.trick.autoFourTrumps, true);
  assert.equal(state.trick.plays[0].cards.length, 4);
  assert.equal(state.currentPlayer, 0);
  assert.ok(state.lastEvents.some((e) => e.type === 'fourTrumps' && e.seat === 1));
});

test('to\'rtta ko\'zir karta olgandan keyin ham avtomatik tushadi', () => {
  const deck = deckFor({
    hands: {
      0: ['clubs-A', 'clubs-K', 'clubs-Q', 'hearts-6'],
      1: ['spades-6', 'spades-7', 'spades-8', 'spades-9'],
    },
    trumpCard: 'clubs-10',
    talonTop: ['clubs-J', 'diamonds-6'],
  });
  const state = createMatch({ playerCount: 2, deck });
  guessTrumpColor(state, 'black');
  playCards(state, 0, ['hearts-6']);
  playCards(state, 1, ['spades-6']); // pas
  advanceAfterTrick(state); // 0 clubs-J oladi -> 4 ko'zir -> avtomatik yurish
  assert.equal(state.trick?.autoFourTrumps, true);
  assert.equal(state.trick.leader, 0);
  assert.equal(state.currentPlayer, 1);
});

test('bir nechta o\'yinchida to\'rtta ko\'zir bo\'lsa, navbat tartibidagi birinchi boshlaydi, kattasi urib oladi', () => {
  const deck = deckFor({
    playerCount: 4,
    hands: {
      0: ['hearts-6', 'hearts-7', 'hearts-8', 'hearts-9'],
      1: ['clubs-J', 'clubs-9', 'clubs-8', 'clubs-7'],
      2: ['clubs-A', 'clubs-10', 'clubs-K', 'clubs-Q'],
      3: ['spades-6', 'spades-7', 'spades-8', 'spades-9'],
    },
    trumpCard: 'clubs-6',
  });
  const state = createMatch({ playerCount: 4, deck });
  guessTrumpColor(state, 'black'); // 0 boshlashi kerak, 1 birinchi to'rt ko'zirli
  assert.equal(state.trick.leader, 1);
  assert.equal(state.currentPlayer, 2);
  // Sherigi (2) kattaroq ko'zirlar bilan urib oladi.
  playCards(state, 2, ['clubs-A', 'clubs-10', 'clubs-K', 'clubs-Q']);
  assert.equal(state.trick.currentWinner, 2);
  playCards(state, 3, ['spades-6', 'spades-7', 'spades-8', 'spades-9']);
  playCards(state, 0, ['hearts-6', 'hearts-7', 'hearts-8', 'hearts-9']);
  assert.equal(state.phase, 'trickEnd');
  assert.equal(state.trick.currentWinner, 2);
});

test('eng oxirgi karta — yopiq ko\'zir ochilib, olgan o\'yinchiga o\'tadi', () => {
  const deck = deckFor({
    hands: {
      0: ['hearts-9', 'spades-6', 'spades-7', 'spades-8'],
      1: ['spades-9', 'diamonds-6', 'diamonds-7', 'diamonds-8'],
    },
    trumpCard: 'clubs-A',
  });
  const state = createMatch({ playerCount: 2, deck });
  guessTrumpColor(state, 'black');
  // Kalodada faqat 2 karta qoldiramiz: oddiy karta va tagidagi ko'zir.
  state.talon = [C('diamonds-9'), C('clubs-A')];
  playCards(state, 0, ['hearts-9']);
  playCards(state, 1, ['spades-9']); // pas
  const events = advanceAfterTrick(state);
  const reveal = events.find((e) => e.type === 'trumpRevealed');
  assert.ok(reveal, 'ko\'zir ochilishi kerak');
  assert.equal(reveal.card.id, 'clubs-A');
  assert.equal(reveal.seat, 1); // ikkinchi bo'lib olgan o'yinchiga tegdi
  assert.ok(state.players[1].hand.some((c) => c.id === 'clubs-A'));
  assert.equal(state.talon.length, 0);
  // Ochilgandan keyin hammaga ko'rinadi.
  assert.equal(viewForSeat(state, 0).trumpCard.id, 'clubs-A');
});

test('kaloda tugaganda qo\'llar teng bo\'lmasa ham o\'yin davom etadi', () => {
  const deck = deckFor({
    hands: {
      0: ['hearts-9', 'spades-6', 'spades-7', 'spades-8'],
      1: ['spades-9', 'diamonds-6', 'diamonds-7', 'diamonds-8'],
    },
    trumpCard: 'clubs-A',
  });
  const state = createMatch({ playerCount: 2, deck });
  guessTrumpColor(state, 'black');
  state.talon = [C('clubs-A')]; // faqat ko'zir qoldi
  playCards(state, 0, ['hearts-9']);
  playCards(state, 1, ['spades-9']);
  advanceAfterTrick(state); // 0 ko'zirni oladi: qo'llar 4 va 3
  assert.equal(state.players[0].hand.length, 4);
  assert.equal(state.players[1].hand.length, 3);
  // Yurish raqibdagi karta sonidan oshmaydi — javob soni teng qoladi.
  assert.equal(maxLeadCount(state, 0), 3);
  assert.throws(
    () => playCards(state, 0, state.players[0].hand.map((c) => c.id)),
    /ko‘pi bilan 3/,
  );
});

test('hisob: ketish pog\'onalari va durang zanjiri', () => {
  assert.deepEqual(penaltyLadder(0), [2, 4, 6]);
  assert.deepEqual(penaltyLadder(1), [4, 6, 12]);
  assert.deepEqual(penaltyLadder(2), [6, 12, 12]);
  assert.deepEqual(penaltyLadder(3), [12, 12, 12]);
  assert.deepEqual(penaltyLadder(5), [12, 12, 12]);

  // 30-59 ochko = 2, 1-29 = 4, 0 = 6.
  assert.equal(applyRoundResult({ scores: [70, 50], ketish: [0, 0], drawStreak: 0 }).penalty, 2);
  assert.equal(applyRoundResult({ scores: [100, 20], ketish: [0, 0], drawStreak: 0 }).penalty, 4);
  assert.equal(applyRoundResult({ scores: [120, 0], ketish: [0, 0], drawStreak: 0 }).penalty, 6);

  // 60:60 — hech kimga yozilmaydi, keyingi jarima oshadi.
  let r = applyRoundResult({ scores: [60, 60], ketish: [3, 5], drawStreak: 0 });
  assert.deepEqual(r.ketish, [3, 5]);
  assert.equal(r.drawStreak, 1);
  r = applyRoundResult({ scores: [60, 60], ketish: r.ketish, drawStreak: r.drawStreak });
  assert.equal(r.drawStreak, 2);
  // Ikki durangdan keyin 0 ochko bilan yutqazish = 12 ketish.
  r = applyRoundResult({ scores: [120, 0], ketish: r.ketish, drawStreak: r.drawStreak });
  assert.equal(r.penalty, 12);
  assert.equal(r.drawStreak, 0); // natijali raunddan keyin asl holatga qaytadi
});

test('12 ketishga yetgan tomon yutqazadi', () => {
  const r = applyRoundResult({ scores: [90, 30], ketish: [0, 10], drawStreak: 0 });
  assert.deepEqual(r.ketish, [0, 12]);
  assert.equal(r.matchWinnerTeam, 0);
  const r2 = applyRoundResult({ scores: [90, 30], ketish: [0, 9], drawStreak: 0 });
  assert.equal(r2.matchWinnerTeam, null);
});

function combinations(items, k) {
  if (k === 0) return [[]];
  if (items.length < k) return [];
  const [head, ...tail] = items;
  return [
    ...combinations(tail, k - 1).map((rest) => [head, ...rest]),
    ...combinations(tail, k),
  ];
}

// Tasodifiy, lekin qoidaga zid bo'lmagan yurishlar bilan to'liq o'yin.
function playFullMatch(playerCount, seed) {
  const rng = mulberry32(seed);
  const state = createMatch({ playerCount, rng });
  let rounds = 0;
  for (let guard = 0; guard < 20000; guard += 1) {
    if (state.phase === 'guess') {
      guessTrumpColor(state, rng() < 0.5 ? 'red' : 'black');
    } else if (state.phase === 'lead') {
      const seat = state.currentPlayer;
      const hand = state.players[seat].hand;
      const suits = [...new Set(hand.map((c) => c.suit))];
      const suit = suits[Math.floor(rng() * suits.length)];
      const group = hand.filter((c) => c.suit === suit);
      const count = 1 + Math.floor(rng() * Math.min(group.length, maxLeadCount(state, seat)));
      playCards(state, seat, group.slice(0, count).map((c) => c.id));
    } else if (state.phase === 'response') {
      const seat = state.currentPlayer;
      const hand = state.players[seat].hand;
      const required = Math.min(state.trick.leadCount, hand.length);
      const options = combinations(hand, required);
      const beating = options.filter((cards) =>
        canBeatSet(cards, state.trick.targetCards, state.trumpSuit));
      const pool = beating.length > 0 && rng() < 0.8 ? beating : options;
      const chosen = pool[Math.floor(rng() * pool.length)];
      playCards(state, seat, chosen.map((c) => c.id));
    } else if (state.phase === 'trickEnd') {
      advanceAfterTrick(state);
    } else if (state.phase === 'roundEnd') {
      rounds += 1;
      assert.equal(
        state.lastRoundSummary.scores[0] + state.lastRoundSummary.scores[1],
        120,
        'har raundda jami 120 ochko o\'ynalishi kerak',
      );
      startNextRound(state, { rng });
    } else if (state.phase === 'matchEnd') {
      rounds += 1;
      assert.equal(state.lastRoundSummary.scores[0] + state.lastRoundSummary.scores[1], 120);
      assert.ok(state.ketish.some((k) => k >= 12));
      return { state, rounds };
    }
    // Qo'lda hech qachon 4 tadan ko'p karta bo'lmaydi.
    for (const p of state.players) assert.ok(p.hand.length <= 4);
  }
  assert.fail('o\'yin tugamadi');
}

test('to\'liq o\'yin simulyatsiyasi: 2 kishi', () => {
  for (const seed of [1, 7, 42, 1234]) {
    const { rounds } = playFullMatch(2, seed);
    assert.ok(rounds >= 1);
  }
});

test('to\'liq o\'yin simulyatsiyasi: 4 kishi', () => {
  for (const seed of [2, 9, 99, 2026]) {
    const { rounds } = playFullMatch(4, seed);
    assert.ok(rounds >= 1);
  }
});

test('pas karta qo\'l davom etayotganda yopiq, tugaganda ochilib ko\'rinadi', () => {
  const deck = deckFor({
    playerCount: 4,
    hands: {
      0: ['hearts-9', 'spades-8', 'diamonds-7', 'hearts-7'],
      1: ['spades-6', 'diamonds-8', 'diamonds-9', 'clubs-7'],
      2: ['diamonds-6', 'hearts-8', 'spades-9', 'clubs-8'],
      3: ['spades-7', 'hearts-6', 'diamonds-10', 'clubs-9'],
    },
    trumpCard: 'clubs-10',
  });
  const state = createMatch({ playerCount: 4, deck });
  guessTrumpColor(state, 'black'); // ko'zir Chilli — qora, 0 boshlaydi
  playCards(state, 0, ['hearts-9']);
  playCards(state, 1, ['spades-6']); // pas

  // Qo'l hali tugamagan: pas karta hech kimga ko'rinmaydi.
  for (const seat of [0, 1, 2, 3]) {
    const view = viewForSeat(state, seat);
    assert.equal(view.trick.plays[0].cards[0].id, 'hearts-9');
    assert.equal(view.trick.plays[1].kind, 'pass');
    assert.deepEqual(view.trick.plays[1].cards, [{ hidden: true }]);
    assert.equal(JSON.stringify(view.trick).includes('spades-6'), false);
  }

  playCards(state, 2, ['diamonds-6']); // pas
  playCards(state, 3, ['hearts-6']); // pas — qo'l tugadi
  assert.equal(state.phase, 'trickEnd');

  // Oxirida yopiq kartalar ochilib ko'rinadi.
  const endView = viewForSeat(state, 0);
  assert.equal(endView.trick.plays[1].cards[0].id, 'spades-6');
  assert.equal(endView.trick.plays[2].cards[0].id, 'diamonds-6');
  assert.equal(endView.trick.plays[3].cards[0].id, 'hearts-6');
});

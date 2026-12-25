import test from 'node:test';
import assert from 'node:assert/strict';
import { io as ioClient } from 'socket.io-client';
import { createGameServer } from '../src/server.js';

class TestClient {
  constructor(url) {
    this.socket = ioClient(url, { transports: ['websocket'], reconnection: false });
    this.latest = null;
    this.waiters = [];
    this.socket.on('roomState', (state) => {
      this.latest = state;
      this.waiters = this.waiters.filter(({ pred, resolve }) => {
        if (pred(state)) { resolve(state); return false; }
        return true;
      });
    });
  }
  waitConnect() {
    if (this.socket.connected) return Promise.resolve();
    return new Promise((resolve, reject) => {
      this.socket.once('connect', resolve);
      this.socket.once('connect_error', reject);
    });
  }
  emit(event, payload = {}) {
    return new Promise((resolve) => this.socket.emit(event, payload, resolve));
  }
  waitFor(pred, timeoutMs = 4000) {
    if (this.latest && pred(this.latest)) return Promise.resolve(this.latest);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('roomState kutilgan holatga kelmadi')), timeoutMs);
      this.waiters.push({
        pred,
        resolve: (state) => { clearTimeout(timer); resolve(state); },
      });
    });
  }
  disconnect() { this.socket.disconnect(); }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('online: xona, taklif kodi, server tekshiruvi, maxfiylik, qayta ulanish', async (t) => {
  const app = createGameServer({ disconnectGraceMs: 350, trickDelayMs: 40 });
  const address = await app.listen(0, '127.0.0.1');
  const url = `http://127.0.0.1:${address.port}`;
  const clients = [];
  const makeClient = () => {
    const client = new TestClient(url);
    clients.push(client);
    return client;
  };
  t.after(async () => {
    clients.forEach((c) => c.disconnect());
    await app.close();
  });

  const a = makeClient();
  await a.waitConnect();
  const created = await a.emit('createRoom', { name: 'Shohrux', playerCount: 2 });
  assert.equal(created.ok, true);
  assert.match(created.code, /^[A-Z2-9]{6}$/);
  assert.equal(created.seat, 0);
  await a.waitFor((s) => s.status === 'lobby' && s.seats[0].occupied);

  // Noto'g'ri kod bilan kirib bo'lmaydi.
  const stranger = makeClient();
  await stranger.waitConnect();
  const badJoin = await stranger.emit('joinRoom', { code: 'XXXXXX', name: 'Begona' });
  assert.equal(badJoin.ok, false);

  const b = makeClient();
  await b.waitConnect();
  const joined = await b.emit('joinRoom', { code: created.code, name: 'Do\'st' });
  assert.equal(joined.ok, true);
  assert.equal(joined.seat, 1);

  // Xona to'la — uchinchi kira olmaydi.
  const full = await stranger.emit('joinRoom', { code: created.code, name: 'Uchinchi' });
  assert.equal(full.ok, false);

  // O'yinni faqat xona egasi boshlaydi.
  const bStart = await b.emit('startGame');
  assert.equal(bStart.ok, false);
  const aStart = await a.emit('startGame');
  assert.equal(aStart.ok, true);

  const aGuess = await a.waitFor((s) => s.game?.phase === 'guess');
  const bGuess = await b.waitFor((s) => s.game?.phase === 'guess');
  // Tanlovdan oldin qo'l ham, ko'zir ham yuborilmaydi.
  assert.equal(aGuess.game.trumpSuit, null);
  assert.equal(aGuess.game.players[0].hand, undefined);
  assert.equal(bGuess.game.players[1].hand, undefined);

  // Rangni faqat 1-o'yinchi tanlaydi.
  const bGuessTry = await b.emit('guess', { color: 'red' });
  assert.equal(bGuessTry.ok, false);
  const aGuessRes = await a.emit('guess', { color: 'red' });
  assert.equal(aGuessRes.ok, true);

  const aState = await a.waitFor((s) => s.game && s.game.phase !== 'guess');
  const bState = await b.waitFor((s) => s.game && s.game.phase !== 'guess');
  assert.ok(aState.game.trumpSuit);
  assert.equal(aState.game.players[0].hand.length, 4);
  assert.equal(aState.game.players[1].hand, undefined);
  assert.equal(bState.game.players[0].hand, undefined);
  assert.ok(aState.game.trumpCard?.id, 'ko\'zir kartasi hammaga ochiq turishi kerak');
  assert.equal(bState.game.trumpCard.id, aState.game.trumpCard.id);

  // Raqibning kartalari mijozga umuman yuborilmaydi.
  const room = app.rooms.get(created.code);
  const bHandIds = room.game.players[1].hand.map((c) => c.id);
  const aJson = JSON.stringify(aState);
  for (const id of bHandIds) assert.equal(aJson.includes(id), false, `raqib kartasi sizib chiqdi: ${id}`);

  // Navbati kelmagan o'yinchi yura olmaydi, soxta karta ham o'tmaydi.
  const currentSeat = aState.game.currentPlayer;
  const current = currentSeat === 0 ? a : b;
  const other = currentSeat === 0 ? b : a;
  const otherTry = await other.emit('play', { cardIds: ['clubs-A'] });
  assert.equal(otherTry.ok, false);
  const fakeTry = await current.emit('play', { cardIds: ['clubs-A', 'clubs-A'] });
  assert.equal(fakeTry.ok, false);

  // Haqiqiy yurishlar: qo'l tugaydi, server o'zi yig'ib karta tarqatadi.
  async function playTurn(client) {
    const state = await client.waitFor(
      (s) => s.game && s.game.currentPlayer === s.yourSeat
        && (s.game.phase === 'lead' || s.game.phase === 'response'),
    );
    const hand = state.game.players[state.yourSeat].hand;
    const count = state.game.phase === 'lead' ? 1 : state.game.requiredCount;
    const res = await client.emit('play', { cardIds: hand.slice(0, count).map((c) => c.id) });
    assert.equal(res.ok, true, res.error);
  }
  await playTurn(current);
  await playTurn(other);
  const afterTrick = await a.waitFor(
    (s) => s.game && s.game.talonCount < 28
      && (s.game.phase === 'lead' || s.game.phase === 'response' || s.game.phase === 'roundEnd'),
  );
  assert.ok(afterTrick.game.talonCount < 28, 'kalodadan karta olinishi kerak');

  // Uzilish: o'rin saqlanadi, tokensiz begona kira olmaydi.
  b.disconnect();
  await a.waitFor((s) => s.seats[1].occupied && !s.seats[1].connected && s.seats[1].disconnectDeadline);
  const stealTry = await stranger.emit('joinRoom', { code: created.code, name: 'Begona' });
  assert.equal(stealTry.ok, false);

  // Token bilan o'z o'rniga qayta kiradi.
  const b2 = makeClient();
  await b2.waitConnect();
  const rejoined = await b2.emit('joinRoom', { code: created.code, token: joined.token, name: 'Do\'st' });
  assert.equal(rejoined.ok, true);
  assert.equal(rejoined.seat, 1);
  const b2State = await b2.waitFor((s) => s.game && s.yourSeat === 1);
  assert.ok(b2State.game.players[1].hand.length > 0);

  // 60 soniya (testda 350ms) o'tsa o'rin bo'shaydi va yangi o'yinchi kiradi.
  b2.disconnect();
  await sleep(600);
  await a.waitFor((s) => !s.seats[1].occupied);
  const replacement = await stranger.emit('joinRoom', { code: created.code, name: 'Yangi' });
  assert.equal(replacement.ok, true);
  assert.equal(replacement.seat, 1);
});

test('online: 4 kishilik xona va sheriklar o\'rinlari', async (t) => {
  const app = createGameServer({ trickDelayMs: 40 });
  const address = await app.listen(0, '127.0.0.1');
  const url = `http://127.0.0.1:${address.port}`;
  const clients = [];
  t.after(async () => {
    clients.forEach((c) => c.disconnect());
    await app.close();
  });

  const host = new TestClient(url);
  clients.push(host);
  await host.waitConnect();
  const created = await host.emit('createRoom', { name: 'Bir', playerCount: 4 });
  assert.equal(created.ok, true);

  for (const name of ['Ikki', 'Uch', 'To\'rt']) {
    const client = new TestClient(url);
    clients.push(client);
    await client.waitConnect();
    const res = await client.emit('joinRoom', { code: created.code, name });
    assert.equal(res.ok, true);
  }
  const lobby = await host.waitFor((s) => s.seats.every((seat) => seat.occupied && seat.connected));
  // Sheriklar qarama-qarshi: 0-2 bir jamoa, 1-3 ikkinchi jamoa.
  assert.deepEqual(lobby.seats.map((s) => s.team), [0, 1, 0, 1]);

  const started = await host.emit('startGame');
  assert.equal(started.ok, true);
  const state = await host.waitFor((s) => s.game?.phase === 'guess');
  assert.equal(state.game.playerCount, 4);
  assert.equal(state.game.talonCount, 20);
});

test('online: bo\'sh o\'rinlarni kompyuter egallaydi va o\'zi yuradi', async (t) => {
  const app = createGameServer({ trickDelayMs: 40, botDelayMs: 15 });
  const address = await app.listen(0, '127.0.0.1');
  const url = `http://127.0.0.1:${address.port}`;
  const host = new TestClient(url);
  t.after(async () => {
    host.disconnect();
    await app.close();
  });
  await host.waitConnect();
  const created = await host.emit('createRoom', { name: 'Shohrux', playerCount: 4 });
  assert.equal(created.ok, true);

  // 3 ta bo'sh o'ringa kompyuter qo'yiladi.
  const added = await host.emit('addBots', { difficulty: 'medium' });
  assert.equal(added.ok, true);
  assert.equal(added.added, 3);
  const lobby = await host.waitFor((s) => s.seats.every((seat) => seat.occupied));
  assert.deepEqual(lobby.seats.map((s) => s.isBot), [false, true, true, true]);

  const started = await host.emit('startGame');
  assert.equal(started.ok, true);
  await host.waitFor((s) => s.game?.phase === 'guess');
  const guessed = await host.emit('guess', { color: 'red' });
  assert.equal(guessed.ok, true);

  // Odam navbati kelsa yuradi; kompyuterlar o'zlari yurib, ehtimol hisobini beradi.
  let botInfo = null;
  for (let i = 0; i < 8 && !botInfo; i += 1) {
    const state = await host.waitFor((s) => s.game && s.game.phase !== 'guess');
    if (state.botInfo) { botInfo = state.botInfo; break; }
    if (state.game.currentPlayer === 0
        && (state.game.phase === 'lead' || state.game.phase === 'response')) {
      const hand = state.game.players[0].hand;
      const count = state.game.phase === 'lead' ? 1 : state.game.requiredCount;
      const res = await host.emit('play', { cardIds: hand.slice(0, count).map((c) => c.id) });
      assert.equal(res.ok, true, res.error);
    }
    await sleep(250);
    if (host.latest?.botInfo) botInfo = host.latest.botInfo;
  }
  assert.ok(botInfo, 'kompyuter yurishi va ehtimol hisobi kelishi kerak');
  assert.ok(botInfo.seat >= 1 && botInfo.seat <= 3);
  assert.ok(botInfo.winProbability >= 0 && botInfo.winProbability <= 1);
});

test('tez o\'yin: 4 kishi bitta xona, keyingi 4 kishi yana bitta xona', async (t) => {
  const app = createGameServer({ trickDelayMs: 40, botDelayMs: 15 });
  const address = await app.listen(0, '127.0.0.1');
  const url = `http://127.0.0.1:${address.port}`;
  const clients = Array.from({ length: 8 }, () => new TestClient(url));
  t.after(async () => {
    clients.forEach((c) => c.disconnect());
    await app.close();
  });
  await Promise.all(clients.map((c) => c.waitConnect()));

  const matched = clients.map((c) => new Promise((resolve) => c.socket.once('matched', resolve)));
  for (let i = 0; i < 8; i += 1) {
    const res = await clients[i].emit('joinQueue', {
      name: `@oyinchi${i + 1}`,
      playerCount: 4,
      ref: i === 1 ? 'tg999' : null,
    });
    assert.equal(res.ok, true, res.error);
  }
  const results = await Promise.all(matched);
  const codes = results.map((r) => r.code);
  // Birinchi 4 tasi bitta xonada, keyingi 4 tasi boshqa xonada.
  assert.equal(new Set(codes.slice(0, 4)).size, 1);
  assert.equal(new Set(codes.slice(4)).size, 1);
  assert.notEqual(codes[0], codes[4]);
  assert.deepEqual(results.slice(0, 4).map((r) => r.seat), [0, 1, 2, 3]);
  assert.deepEqual(results.slice(4).map((r) => r.seat), [0, 1, 2, 3]);
  assert.equal(app.queues[4].length, 0);
  assert.equal(app.referrals.get('tg999'), 1);

  // O'yin avtomatik boshlangan, niknamelar ko'rinadi.
  const state = await clients[0].waitFor((s) => s.game && s.status === 'playing');
  assert.deepEqual(state.seats.map((s) => s.name), ['@oyinchi1', '@oyinchi2', '@oyinchi3', '@oyinchi4']);
  assert.deepEqual(state.seats.map((s) => s.team), [0, 1, 0, 1]);
});

test('5-o\'yinchi: xona to\'la bo\'lsa variantlar uchun ROOM_FULL qaytadi', async (t) => {
  const app = createGameServer({ trickDelayMs: 40 });
  const address = await app.listen(0, '127.0.0.1');
  const url = `http://127.0.0.1:${address.port}`;
  const clients = Array.from({ length: 5 }, () => new TestClient(url));
  t.after(async () => {
    clients.forEach((c) => c.disconnect());
    await app.close();
  });
  await Promise.all(clients.map((c) => c.waitConnect()));

  const created = await clients[0].emit('createRoom', { name: '@bir', playerCount: 4 });
  assert.equal(created.ok, true);
  for (let i = 1; i < 4; i += 1) {
    const joined = await clients[i].emit('joinRoom', { code: created.code, name: `@oyinchi${i + 1}` });
    assert.equal(joined.ok, true, joined.error);
  }
  // 5-o'yinchi referal havola bilan kelsa ham xona to'la.
  const fifth = await clients[4].emit('joinRoom', { code: created.code, name: '@beshinchi' });
  assert.equal(fifth.ok, false);
  assert.equal(fifth.code, 'ROOM_FULL');
  assert.equal(fifth.playerCount, 4);

  // Kutib turish varianti: keyingi xona navbatiga kiradi.
  const queued = await clients[4].emit('joinQueue', { name: '@beshinchi', playerCount: 4 });
  assert.equal(queued.ok, true);
  assert.equal(queued.waiting, 1);
  assert.equal(queued.needed, 4);
});

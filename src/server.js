// "4 talik" serveri: Node.js + Socket.IO.
// Server yagona haqiqat manbai — aralashtirish, navbat, urish va hisob
// shu yerda tekshiriladi. Mijozga boshqalarning kartasi
// yuborilmaydi (faqat viewForSeat ko'rinishi ketadi).
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomBytes, randomInt } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { Server } from 'socket.io';
import {
  GameError,
  createMatch,
  guessTrumpColor,
  playCards,
  advanceAfterTrick,
  startNextRound,
  rematch,
  viewForSeat,
} from './game.js';
import { BotBrain } from './bot.js';
import { startTelegramBotFromEnv } from './telegram.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const STATIC_FILES = new Map([
  ['/', { file: path.join(ROOT, '../public/index.html'), type: 'text/html; charset=utf-8' }],
  ['/index.html', { file: path.join(ROOT, '../public/index.html'), type: 'text/html; charset=utf-8' }],
  ['/styles.css', { file: path.join(ROOT, '../public/styles.css'), type: 'text/css; charset=utf-8' }],
  ['/app.js', { file: path.join(ROOT, '../public/app.js'), type: 'text/javascript; charset=utf-8' }],
  // O'yin qoidalari moduli mijozga ham beriladi: lokal rejim shu bilan ishlaydi,
  // online rejimda esa faqat urish/yurish tekshiruvi uchun ishlatiladi.
  ['/shared/game.js', { file: path.join(ROOT, 'game.js'), type: 'text/javascript; charset=utf-8' }],
  ['/shared/bot.js', { file: path.join(ROOT, 'bot.js'), type: 'text/javascript; charset=utf-8' }],
]);

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

function sanitizeName(name, fallback) {
  const clean = String(name ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 20);
  return clean || fallback;
}

function emptySeat() {
  return { name: null, token: null, socketId: null, connected: false, disconnectDeadline: null, timer: null, isBot: false, difficulty: null };
}

export function createGameServer({ disconnectGraceMs = 60_000, trickDelayMs = 2800, botDelayMs = 850 } = {}) {
  const rooms = new Map();
  // Tez o'yin navbatlari: 4 kishi yig'ilsa bitta xona ochiladi,
  // keyingi 4 kishi yana bitta xonaga tushadi.
  const queues = { 2: [], 4: [] };
  const referrals = new Map(); // ref kod -> chaqirilgan o'yinchilar soni

  const httpServer = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self' https://telegram.org; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ws: wss:",
    );
    if (url.pathname === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, rooms: rooms.size, queue2: queues[2].length, queue4: queues[4].length }));
      return;
    }
    const entry = STATIC_FILES.get(url.pathname);
    if (!entry || req.method !== 'GET') {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Topilmadi');
      return;
    }
    try {
      const body = await readFile(entry.file);
      res.writeHead(200, { 'Content-Type': entry.type, 'Cache-Control': 'no-store' });
      res.end(body);
    } catch {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Server xatosi');
    }
  });

  const io = new Server(httpServer, { maxHttpBufferSize: 16 * 1024 });

  function makeRoomCode() {
    let code;
    do {
      code = Array.from({ length: 6 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
    } while (rooms.has(code));
    return code;
  }

  function hostSeatOf(room) {
    const seat = room.seats.findIndex((s) => s.token && !s.isBot);
    return seat === -1 ? 0 : seat;
  }

  function roomView(room, yourSeat) {
    let game = null;
    if (room.game) {
      game = viewForSeat(room.game, yourSeat);
      game.players = game.players.map((p) => {
        const seat = room.seats[p.seat];
        return {
          ...p,
          name: seat.name ?? p.name,
          occupied: Boolean(seat.token),
          connected: seat.connected,
          disconnectDeadline: seat.disconnectDeadline,
          isBot: seat.isBot,
        };
      });
    }
    return {
      code: room.code,
      playerCount: room.playerCount,
      status: room.status,
      hostSeat: hostSeatOf(room),
      yourSeat,
      seats: room.seats.map((s, seat) => ({
        seat,
        name: s.name,
        occupied: Boolean(s.token),
        connected: s.connected,
        disconnectDeadline: s.disconnectDeadline,
        isBot: s.isBot,
        team: seat % 2,
      })),
      game,
      botInfo: room.botInfo ?? null,
      serverTime: Date.now(),
    };
  }

  function broadcast(room) {
    room.lastActivity = Date.now();
    room.seats.forEach((seat, index) => {
      if (seat.socketId) io.to(seat.socketId).emit('roomState', roomView(room, index));
    });
  }

  function scheduleTrickAdvance(room) {
    if (!room.game || room.game.phase !== 'trickEnd' || room.trickTimer) return;
    room.trickTimer = setTimeout(() => {
      room.trickTimer = null;
      if (!rooms.has(room.code) || !room.game || room.game.phase !== 'trickEnd') return;
      try {
        advanceAfterTrick(room.game);
      } catch {
        return;
      }
      broadcast(room);
      scheduleTrickAdvance(room);
    }, trickDelayMs);
    room.trickTimer.unref?.();
  }

  function scheduleBotMove(room) {
    if (!room.game || room.botTimer) return;
    const game = room.game;
    const actor = game.phase === 'guess' ? game.guesser : game.currentPlayer;
    if (actor === null || actor === undefined) return;
    if (!room.seats[actor]?.isBot) return;
    room.botTimer = setTimeout(() => {
      room.botTimer = null;
      if (!rooms.has(room.code) || !room.game) return;
      const brain = room.botBrains?.get(actor);
      if (!brain) return;
      try {
        const view = viewForSeat(room.game, actor);
        brain.observe(view);
        if (room.game.phase === 'guess' && room.game.guesser === actor) {
          guessTrumpColor(room.game, brain.chooseGuess());
          room.botInfo = null;
        } else if (room.game.currentPlayer === actor) {
          const decision = brain.chooseMove(view);
          if (!decision) return;
          room.botInfo = { seat: actor, ...decision };
          playCards(room.game, actor, decision.cardIds);
        } else {
          return;
        }
      } catch {
        return;
      }
      afterGameAction(room);
    }, botDelayMs);
    room.botTimer.unref?.();
  }

  function afterGameAction(room) {
    if (room.game && room.botBrains) {
      for (const [seat, brain] of room.botBrains) {
        brain.observe(viewForSeat(room.game, seat));
      }
    }
    broadcast(room);
    scheduleTrickAdvance(room);
    scheduleBotMove(room);
  }

  function freeSeat(room, seatIndex) {
    const seat = room.seats[seatIndex];
    if (seat.timer) clearTimeout(seat.timer);
    room.seats[seatIndex] = emptySeat();
    if (room.seats.every((s) => !s.token || s.isBot)) {
      if (room.trickTimer) clearTimeout(room.trickTimer);
      if (room.botTimer) clearTimeout(room.botTimer);
      rooms.delete(room.code);
      return;
    }
    broadcast(room);
  }

  function attachSocket(socket, room, seatIndex) {
    const seat = room.seats[seatIndex];
    const oldSocketId = seat.socketId;
    seat.socketId = socket.id;
    seat.connected = true;
    seat.disconnectDeadline = null;
    if (seat.timer) {
      clearTimeout(seat.timer);
      seat.timer = null;
    }
    socket.data.code = room.code;
    socket.data.seat = seatIndex;
    if (oldSocketId && oldSocketId !== socket.id) {
      io.sockets.sockets.get(oldSocketId)?.disconnect(true);
    }
  }

  function createRoomRecord(playerCount) {
    const room = {
      code: makeRoomCode(),
      playerCount,
      seats: Array.from({ length: playerCount }, emptySeat),
      status: 'lobby',
      game: null,
      trickTimer: null,
      botTimer: null,
      botBrains: new Map(),
      botInfo: null,
      createdAt: Date.now(),
      lastActivity: Date.now(),
    };
    rooms.set(room.code, room);
    return room;
  }

  function startRoomGame(room) {
    room.botBrains = new Map(
      room.seats
        .map((s, seat) => (s.isBot ? [seat, new BotBrain({ difficulty: s.difficulty ?? 'hard' })] : null))
        .filter(Boolean),
    );
    room.botInfo = null;
    room.game = createMatch({
      playerCount: room.playerCount,
      names: room.seats.map((s) => s.name),
    });
    room.status = 'playing';
    afterGameAction(room);
  }

  function queueState(playerCount) {
    return {
      playerCount,
      waiting: queues[playerCount].length,
      needed: playerCount,
    };
  }

  function broadcastQueue(playerCount) {
    for (const entry of queues[playerCount]) {
      entry.socket.emit('queueState', queueState(playerCount));
    }
  }

  function removeFromQueues(socket) {
    for (const playerCount of [2, 4]) {
      const before = queues[playerCount].length;
      queues[playerCount] = queues[playerCount].filter((e) => e.socket.id !== socket.id);
      if (queues[playerCount].length !== before) broadcastQueue(playerCount);
    }
  }

  // Navbat to'lsa xona ochib, o'yinni avtomatik boshlaydi.
  function tryMatch(playerCount) {
    while (queues[playerCount].length >= playerCount) {
      const group = queues[playerCount].splice(0, playerCount);
      const room = createRoomRecord(playerCount);
      group.forEach((entry, seatIndex) => {
        room.seats[seatIndex].name = entry.name;
        room.seats[seatIndex].token = randomBytes(24).toString('hex');
        attachSocket(entry.socket, room, seatIndex);
        entry.socket.emit('matched', {
          code: room.code,
          seat: seatIndex,
          token: room.seats[seatIndex].token,
          playerCount,
        });
      });
      startRoomGame(room);
    }
    broadcastQueue(playerCount);
  }

  function detachFromRoom(socket) {
    const { code, seat: seatIndex } = socket.data;
    socket.data.code = null;
    socket.data.seat = null;
    if (!code) return;
    const room = rooms.get(code);
    if (!room) return;
    const seat = room.seats[seatIndex];
    if (!seat || seat.socketId !== socket.id) return;
    seat.socketId = null;
    seat.connected = false;
    // Uzilgan o'yinchi 60 soniya ichida o'z o'rniga qayta kirishi mumkin.
    seat.disconnectDeadline = Date.now() + disconnectGraceMs;
    if (seat.timer) clearTimeout(seat.timer);
    seat.timer = setTimeout(() => freeSeat(room, seatIndex), disconnectGraceMs);
    seat.timer.unref?.();
    broadcast(room);
  }

  function ackOk(ack, data = {}) {
    if (typeof ack === 'function') ack({ ok: true, ...data });
  }
  function ackError(ack, message, extra = {}) {
    if (typeof ack === 'function') ack({ ok: false, error: message, ...extra });
  }

  io.on('connection', (socket) => {
    const actionTimes = [];
    function rateLimited() {
      const now = Date.now();
      while (actionTimes.length && actionTimes[0] < now - 60_000) actionTimes.shift();
      actionTimes.push(now);
      return actionTimes.length > 240;
    }

    socket.on('joinQueue', (payload, ack) => {
      try {
        if (rateLimited()) return ackError(ack, 'Juda ko‘p so‘rov. Biroz kuting.');
        if (socket.data.code) return ackError(ack, 'Siz allaqachon xonadasiz.');
        const playerCount = payload?.playerCount === 2 ? 2 : 4;
        removeFromQueues(socket);
        const name = sanitizeName(payload?.name, "O'yinchi");
        // Referal orqali kelgan bo'lsa hisobga olinadi.
        const ref = String(payload?.ref ?? '').trim().slice(0, 32);
        if (ref) referrals.set(ref, (referrals.get(ref) ?? 0) + 1);
        queues[playerCount].push({ socket, name, ref: ref || null, joinedAt: Date.now() });
        ackOk(ack, { queued: true, ...queueState(playerCount) });
        broadcastQueue(playerCount);
        tryMatch(playerCount);
      } catch {
        ackError(ack, 'Navbatga qo‘shilib bo‘lmadi.');
      }
    });

    socket.on('leaveQueue', (_payload, ack) => {
      removeFromQueues(socket);
      ackOk(ack);
    });

    socket.on('createRoom', (payload, ack) => {
      try {
        if (rateLimited()) return ackError(ack, 'Juda ko‘p so‘rov. Biroz kuting.');
        const playerCount = payload?.playerCount === 4 ? 4 : 2;
        const room = createRoomRecord(playerCount);
        room.seats[0].name = sanitizeName(payload?.name, "O'yinchi 1");
        room.seats[0].token = randomBytes(24).toString('hex');
        attachSocket(socket, room, 0);
        ackOk(ack, { code: room.code, seat: 0, token: room.seats[0].token });
        broadcast(room);
      } catch {
        ackError(ack, 'Xona ochib bo‘lmadi.');
      }
    });

    socket.on('joinRoom', (payload, ack) => {
      try {
        if (rateLimited()) return ackError(ack, 'Juda ko‘p so‘rov. Biroz kuting.');
        const code = String(payload?.code ?? '').trim().toUpperCase();
        const room = rooms.get(code);
        if (!room) return ackError(ack, 'Bunday kodli xona topilmadi.');

        let seatIndex = -1;
        if (payload?.token) {
          seatIndex = room.seats.findIndex((s) => s.token && s.token === payload.token);
        }
        if (seatIndex === -1) {
          seatIndex = room.seats.findIndex((s) => !s.token);
          if (seatIndex === -1) {
            return ackError(ack, 'Xona to‘la.', { code: 'ROOM_FULL', playerCount: room.playerCount, roomCode: room.code });
          }
          room.seats[seatIndex].token = randomBytes(24).toString('hex');
          room.seats[seatIndex].name = sanitizeName(payload?.name, `O'yinchi ${seatIndex + 1}`);
          if (room.game) room.game.players[seatIndex].name = room.seats[seatIndex].name;
        } else if (payload?.name) {
          room.seats[seatIndex].name = sanitizeName(payload.name, room.seats[seatIndex].name);
          if (room.game) room.game.players[seatIndex].name = room.seats[seatIndex].name;
        }
        attachSocket(socket, room, seatIndex);
        ackOk(ack, { code: room.code, seat: seatIndex, token: room.seats[seatIndex].token });
        broadcast(room);
      } catch {
        ackError(ack, 'Xonaga kirib bo‘lmadi.');
      }
    });

    function currentRoom() {
      const room = rooms.get(socket.data.code);
      if (!room || socket.data.seat === null || socket.data.seat === undefined) return null;
      if (room.seats[socket.data.seat]?.socketId !== socket.id) return null;
      return room;
    }

    socket.on('addBots', (payload, ack) => {
      const room = currentRoom();
      if (!room) return ackError(ack, 'Avval xonaga kiring.');
      if (room.status !== 'lobby') return ackError(ack, 'Kompyuter faqat o‘yin boshlanishidan oldin qo‘shiladi.');
      if (socket.data.seat !== hostSeatOf(room)) return ackError(ack, 'Kompyuterni xona egasi qo‘shadi.');
      const difficulty = ['easy', 'medium', 'hard'].includes(payload?.difficulty)
        ? payload.difficulty : 'hard';
      let added = 0;
      room.seats.forEach((seat, index) => {
        if (!seat.token) {
          seat.name = room.playerCount === 4 ? `Kompyuter ${index}` : 'Kompyuter';
          seat.token = randomBytes(24).toString('hex');
          seat.connected = true;
          seat.isBot = true;
          seat.difficulty = difficulty;
          added += 1;
        }
      });
      if (added === 0) return ackError(ack, 'Bo‘sh o‘rin yo‘q.');
      ackOk(ack, { added });
      broadcast(room);
    });

    socket.on('removeBots', (_payload, ack) => {
      const room = currentRoom();
      if (!room) return ackError(ack, 'Avval xonaga kiring.');
      if (room.status !== 'lobby') return ackError(ack, 'O‘yin boshlanganidan keyin kompyuterni olib bo‘lmaydi.');
      if (socket.data.seat !== hostSeatOf(room)) return ackError(ack, 'Kompyuterni xona egasi oladi.');
      room.seats = room.seats.map((s) => (s.isBot ? emptySeat() : s));
      ackOk(ack);
      broadcast(room);
    });

    socket.on('startGame', (_payload, ack) => {
      const room = currentRoom();
      if (!room) return ackError(ack, 'Avval xonaga kiring.');
      if (room.status !== 'lobby') return ackError(ack, 'O‘yin allaqachon boshlangan.');
      if (socket.data.seat !== hostSeatOf(room)) return ackError(ack, 'O‘yinni xona egasi boshlaydi.');
      if (room.seats.some((s) => !s.token)) return ackError(ack, 'Barcha o‘rinlar to‘lishi kerak.');
      if (room.seats.some((s) => !s.connected && !s.isBot)) return ackError(ack, 'Barcha o‘yinchilar ulanishi kerak.');
      ackOk(ack);
      startRoomGame(room);
    });

    function gameAction(ack, fn) {
      const room = currentRoom();
      if (!room || !room.game) return ackError(ack, 'O‘yin boshlanmagan.');
      if (rateLimited()) return ackError(ack, 'Juda ko‘p so‘rov. Biroz kuting.');
      try {
        fn(room, socket.data.seat);
      } catch (err) {
        if (err instanceof GameError) return ackError(ack, err.message);
        return ackError(ack, 'Harakat bajarilmadi.');
      }
      ackOk(ack);
      afterGameAction(room);
    }

    socket.on('guess', (payload, ack) => {
      gameAction(ack, (room, seat) => {
        if (seat !== room.game.guesser) throw new GameError('NOT_GUESSER', 'Rangni 1-o‘yinchi tanlaydi.');
        guessTrumpColor(room.game, payload?.color);
      });
    });

    socket.on('play', (payload, ack) => {
      gameAction(ack, (room, seat) => {
        const cardIds = Array.isArray(payload?.cardIds)
          ? payload.cardIds.filter((id) => typeof id === 'string').slice(0, 4)
          : [];
        playCards(room.game, seat, cardIds);
      });
    });

    socket.on('nextRound', (_payload, ack) => {
      gameAction(ack, (room) => { room.botInfo = null; startNextRound(room.game); });
    });

    socket.on('rematch', (_payload, ack) => {
      gameAction(ack, (room) => { room.botInfo = null; rematch(room.game); });
    });

    socket.on('leaveRoom', (_payload, ack) => {
      const room = currentRoom();
      if (room) {
        const seatIndex = socket.data.seat;
        socket.data.code = null;
        socket.data.seat = null;
        freeSeat(room, seatIndex);
      }
      ackOk(ack);
    });

    socket.on('disconnect', () => {
      removeFromQueues(socket);
      detachFromRoom(socket);
    });
  });

  // Uzoq vaqt harakatsiz qolgan bo'sh xonalarni tozalash.
  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const room of [...rooms.values()]) {
      const anyConnected = room.seats.some((s) => s.connected);
      if (!anyConnected && now - room.lastActivity > 6 * 60 * 60 * 1000) {
        room.seats.forEach((s) => s.timer && clearTimeout(s.timer));
        if (room.trickTimer) clearTimeout(room.trickTimer);
        if (room.botTimer) clearTimeout(room.botTimer);
        rooms.delete(room.code);
      }
    }
  }, 10 * 60 * 1000);
  cleanup.unref?.();

  return {
    httpServer,
    io,
    rooms,
    queues,
    referrals,
    listen(port = 3000, host = '0.0.0.0') {
      return new Promise((resolve) => {
        httpServer.listen(port, host, () => resolve(httpServer.address()));
      });
    },
    async close() {
      clearInterval(cleanup);
      for (const room of rooms.values()) {
        room.seats.forEach((s) => s.timer && clearTimeout(s.timer));
        if (room.trickTimer) clearTimeout(room.trickTimer);
        if (room.botTimer) clearTimeout(room.botTimer);
      }
      await new Promise((resolve) => io.close(() => resolve()));
      if (httpServer.listening) {
        await new Promise((resolve) => httpServer.close(() => resolve()));
      }
    },
  };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const port = Number(process.env.PORT) || 3000;
  const app = createGameServer();
  app.listen(port).then((address) => {
    console.log(`"4 talik" serveri ishga tushdi: http://localhost:${address.port}`);
    // TELEGRAM_BOT_TOKEN va WEBAPP_URL berilgan bo'lsa, bot ham ishga tushadi.
    startTelegramBotFromEnv();
  });
}

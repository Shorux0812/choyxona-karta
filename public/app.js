import {
  SUIT_BY_ID,
  canBeatCard,
  canBeatSet,
  createMatch,
  guessTrumpColor,
  playCards,
  advanceAfterTrick,
  startNextRound,
  rematch,
  viewForSeat,
} from '/shared/game.js';
import { BotBrain } from '/shared/bot.js';

const SINGLE_FILE = globalThis.__TORT_TALIK_SINGLE__ === true;

const app = document.getElementById('app');
const overlay = document.getElementById('overlay');
const toastEl = document.getElementById('toast');

const storage = {
  get(key) { try { return localStorage.getItem(key); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, value); } catch { /* e'tiborsiz */ } },
  remove(key) { try { localStorage.removeItem(key); } catch { /* e'tiborsiz */ } },
};

const urlParams = new URLSearchParams(location.search);
const tg = globalThis.Telegram?.WebApp ?? null;
const tgUser = tg?.initDataUnsafe?.user ?? null;
const tgStartParam = tg?.initDataUnsafe?.start_param ?? urlParams.get('startapp') ?? '';
if (tg) {
  try { tg.ready(); tg.expand(); } catch { /* Telegram tashqarisida */ }
}
// Nikname: Telegram username bo'lsa @nik, bo'lmasa ism.
const tgNickname = tgUser
  ? (tgUser.username ? `@${tgUser.username}` : [tgUser.first_name, tgUser.last_name].filter(Boolean).join(' '))
  : '';
const startRoom = tgStartParam.startsWith('room_') ? tgStartParam.slice(5).toUpperCase() : '';
const urlRoom = (urlParams.get('room')?.toUpperCase() ?? '') || startRoom;
const invitedByRef = tgStartParam.startsWith('ref_')
  ? tgStartParam.slice(4)
  : (urlParams.get('ref') ?? '');
function ownRefCode() {
  if (tgUser?.id) return `tg${tgUser.id}`;
  let code = storage.get('torttalik-ref');
  if (!code) {
    code = Math.random().toString(36).slice(2, 9);
    storage.set('torttalik-ref', code);
  }
  return code;
}

const ui = {
  screen: 'home', // home | online | local
  tab: SINGLE_FILE ? 'computer' : 'online',
  onlineCount: 4,
  queueState: null,
  fullRoom: null,
  soundOn: storage.get('torttalik-sound') !== 'off',
  lastTurnKey: null,
  invitedByRef,
  localCount: 2,
  computerCount: 2,
  difficulty: 'hard',
  localSeatTypes: ['human', 'human', 'human', 'human'],
  myName: tgNickname || (storage.get('torttalik-name') ?? ''),
  joinCode: urlRoom,
  localNames: ['', '', '', ''],
  showRules: false,
  selected: new Set(),
  selectionKey: '',
  socket: null,
  socketConnected: false,
  roomState: null,
  storedRoom: JSON.parse(storage.get('torttalik-room') ?? 'null'),
  local: null, // { game, viewerSeat, passSeat, passNote, timer }
  seenEventIds: new Set(),
  firstGameState: true,
  lastAnimatedDealId: 0,
};

function esc(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

let toastTimer = null;
function toast(message) {
  toastEl.textContent = message;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2600);
}

const bannerQueue = [];
let bannerShowing = false;
function showBanner(html, duration = 1900) {
  bannerQueue.push({ html, duration });
  if (!bannerShowing) nextBanner();
}
function nextBanner() {
  const item = bannerQueue.shift();
  if (!item) { bannerShowing = false; overlay.innerHTML = ''; return; }
  bannerShowing = true;
  overlay.innerHTML = `<div class="event-banner">${item.html}</div>`;
  setTimeout(() => {
    overlay.firstElementChild?.classList.add('leaving');
    setTimeout(nextBanner, 320);
  }, item.duration);
}

function suitLabel(suitId) {
  const suit = SUIT_BY_ID[suitId];
  return suit ? `${suit.name} ${suit.symbol}` : '—';
}

// J/Q/K: o'zbekona milliy libosdagi original SVG tasvirlar.
function faceSvg(rank, suit) {
  const c = suit.color === 'red' ? '#9E2B25' : '#263238';
  const gold = '#D9A441';
  const skin = '#E8B98A';
  const head = rank === 'K'
    ? `<path d="M22 30 Q35 8 48 30 L44 36 Q35 28 26 36 Z" fill="${gold}"/><circle cx="35" cy="18" r="4" fill="#7A1F2B"/>`
    : rank === 'Q'
      ? `<path d="M20 44 Q18 16 35 14 Q52 16 50 44 L42 40 Q44 24 35 23 Q26 24 28 40 Z" fill="#7A1F2B"/><circle cx="35" cy="16" r="3.5" fill="${gold}"/>`
      : `<path d="M23 32 Q35 20 47 32 L45 38 Q35 31 25 38 Z" fill="#1F4D3A"/><path d="M27 31 Q35 25 43 31" stroke="${gold}" stroke-width="2.4" fill="none"/>`;
  const robe = rank === 'Q'
    ? `<path d="M35 52 L20 92 L50 92 Z" fill="#7A1F2B"/><path d="M35 52 L27 92 M35 52 L43 92" stroke="${gold}" stroke-width="2"/>`
    : `<path d="M22 92 L26 56 Q35 50 44 56 L48 92 Z" fill="${c}"/><path d="M35 54 L35 92" stroke="${gold}" stroke-width="2.4"/><path d="M26 62 L44 62" stroke="${gold}" stroke-width="2"/>`;
  return `<svg class="face-art" viewBox="0 0 70 100" aria-hidden="true">${robe}<circle cx="35" cy="42" r="10" fill="${skin}"/>${head}<text x="35" y="84" text-anchor="middle" font-size="17" fill="${gold}">${suit.symbol}</text></svg>`;
}

function cardHtml(card, { trumpSuit = null, selected = false, action = false, index = 0, extraClass = '' } = {}) {
  const suit = SUIT_BY_ID[card.suit];
  const classes = [
    'card',
    card.color === 'red' ? 'red' : 'black',
    card.suit === trumpSuit ? 'trump-card' : '',
    selected ? 'selected' : '',
    extraClass,
  ].join(' ');
  const inner = `
    <span class="corner"><span class="rank">${esc(card.rank)}</span><span class="suit">${suit.symbol}</span></span>
    ${card.points ? `<span class="points-badge">${card.points}</span>` : ''}
    ${['J', 'Q', 'K'].includes(card.rank) ? faceSvg(card.rank, suit) : `<span class="pip">${suit.symbol}</span>`}
    <span class="suit-name">${esc(suit.name)}</span>
    <span class="corner bottom"><span class="rank">${esc(card.rank)}</span><span class="suit">${suit.symbol}</span></span>`;
  if (action) {
    return `<button type="button" class="${classes}" style="--i:${index}" data-fan="${index}" data-action="toggle-card" data-card="${card.id}" aria-pressed="${selected}" aria-label="${esc(card.rank)} ${esc(suit.name)}">${inner}</button>`;
  }
  return `<div class="${classes}" style="--i:${index}">${inner}</div>`;
}

let audioCtx = null;
function playSound(kind) {
  if (!ui.soundOn) return;
  try {
    audioCtx ??= new (window.AudioContext || window.webkitAudioContext)();
    const t = audioCtx.currentTime;
    const tone = (freq, start, dur, type = 'sine', gain = 0.08) => {
      const osc = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      osc.type = type; osc.frequency.value = freq;
      g.gain.setValueAtTime(gain, t + start);
      g.gain.exponentialRampToValueAtTime(0.0001, t + start + dur);
      osc.connect(g).connect(audioCtx.destination);
      osc.start(t + start); osc.stop(t + start + dur);
    };
    if (kind === 'card') { tone(900, 0, 0.07, 'triangle', 0.04); tone(620, 0.05, 0.08, 'triangle', 0.035); }
    else if (kind === 'beat') { tone(220, 0, 0.14, 'square', 0.05); tone(440, 0.07, 0.16, 'triangle', 0.07); }
    else if (kind === 'win') { [523, 659, 784, 1046].forEach((f, i) => tone(f, i * 0.13, 0.3, 'triangle', 0.08)); }
    else if (kind === 'trump') { tone(392, 0, 0.35, 'sine', 0.07); tone(587, 0.18, 0.4, 'sine', 0.06); }
  } catch { /* ovoz qo'llanmasa jim o'tadi */ }
}

function processEvents(view) {
  if (!view) return;
  const events = view.lastEvents ?? [];
  if (ui.firstGameState) {
    events.forEach((e) => ui.seenEventIds.add(e.id));
    ui.firstGameState = false;
    return;
  }
  for (const event of events) {
    if (ui.seenEventIds.has(event.id)) continue;
    ui.seenEventIds.add(event.id);
    const nameOf = (seat) => esc(view.players[seat]?.name ?? `O'yinchi ${seat + 1}`);
    if (event.type === 'guessResult') {
      playSound('trump');
      showBanner(`
        <h3>Ko'zir: ${esc(suitLabel(event.trumpSuit))}</h3>
        <p>${event.correct ? 'Rang topildi!' : 'Rang topilmadi.'}
        ${nameOf(event.leaderSeat)} boshlaydi.</p>`, 2100);
    } else if (event.type === 'fourTrumps') {
      playSound('beat');
      showBanner(`
        <h3>To'rtta ko'zir!</h3>
        <p>${nameOf(event.seat)} navbatni olib, ko'zirlarini avtomatik yurdi.</p>`, 1900);
    } else if (event.type === 'trumpRevealed') {
      playSound('trump');
      showBanner(`
        <h3>Ko'zir karta olindi</h3>
        ${cardHtml(event.card, { trumpSuit: view.trumpSuit })}
        <p>${esc(event.card.rank)} ${esc(suitLabel(event.card.suit))} — ${nameOf(event.seat)} oldi.
        O'yin shu ko'zir bilan davom etadi.</p>`, 2600);
    } else if (event.type === 'trickWon') {
      playSound(event.seat === view.viewerSeat ? 'win' : 'card');
      toast(`Qo'lni ${view.players[event.seat]?.name ?? ''} oldi (+${event.points} ochko)`);
    }
  }
}

/* ---------------- Bosh sahifa ---------------- */

function renderHome() {
  const stored = ui.storedRoom;
  const localNameInputs = Array.from({ length: ui.localCount }, (_, i) => `
    <div class="field">
      <label>${i + 1}-o'yinchi${ui.localCount === 4 ? ` (${i % 2 === 0 ? '1' : '2'}-jamoa)` : ''}</label>
      <input data-field="localName${i}" maxlength="20" placeholder="${ui.localSeatTypes[i] === 'bot' ? 'Kompyuter' : `O'yinchi ${i + 1}`}" value="${esc(ui.localNames[i])}">
      <div class="segmented mini">
        <button data-action="seat-type" data-seat="${i}" data-value="human" class="${ui.localSeatTypes[i] === 'human' ? 'active' : ''}">Odam</button>
        <button data-action="seat-type" data-seat="${i}" data-value="bot" class="${ui.localSeatTypes[i] === 'bot' ? 'active' : ''}">Kompyuter</button>
      </div>
    </div>`).join('');

  app.innerHTML = `
  <div class="home">
    <div class="logo">
      <div class="logo-cards"><span>♣</span><span>♥</span><span>♠</span></div>
      <h1><em>4</em> talik</h1>
      <p>36 kartali o'yin — do'stlar bilan online o'ynang</p>
    </div>

    <div class="segmented" role="tablist">
      ${SINGLE_FILE ? '' : `<button data-action="tab" data-value="online" class="${ui.tab === 'online' ? 'active' : ''}">Online</button>`}
      <button data-action="tab" data-value="computer" class="${ui.tab === 'computer' ? 'active' : ''}">Kompyuter</button>
      <button data-action="tab" data-value="friends" class="${ui.tab === 'friends' ? 'active' : ''}">Do'stlar orqali</button>
    </div>

    ${ui.tab === 'computer' ? `
    <section class="panel">
      <div class="field">
        <label>Ismingiz</label>
        <input data-field="myName" maxlength="20" placeholder="Masalan: Shohrux" value="${esc(ui.myName)}">
      </div>
      <div class="segmented">
        <button data-action="count" data-scope="computer" data-value="2" class="${ui.computerCount === 2 ? 'active' : ''}">2 kishi · 1 ga 1</button>
        <button data-action="count" data-scope="computer" data-value="4" class="${ui.computerCount === 4 ? 'active' : ''}">4 kishi · 2 ga 2</button>
      </div>
      <div class="field">
        <label>Kompyuter kuchi</label>
        <div class="segmented">
          <button data-action="difficulty" data-value="easy" class="${ui.difficulty === 'easy' ? 'active' : ''}">Oson</button>
          <button data-action="difficulty" data-value="medium" class="${ui.difficulty === 'medium' ? 'active' : ''}">O'rta</button>
          <button data-action="difficulty" data-value="hard" class="${ui.difficulty === 'hard' ? 'active' : ''}">Kuchli</button>
        </div>
      </div>
      <button class="btn big" data-action="start-computer">Kompyuterga qarshi o'ynash</button>
      <p class="note">Yetishmagan 1, 2 yoki 3 o'yinchining o'rnini kompyuter egallaydi. U barcha qonuniy yurishlarni sanab, ko'rinmagan kartalarning ehtimoliy taqsimotini simulyatsiya qilib, eng foydali yurishni tanlaydi. Sizning kartalaringizni ko'rmaydi.</p>
    </section>` : ui.tab === 'online' && !SINGLE_FILE ? `
    <section class="panel">
      <div class="field">
        <label>Ism / nikname${tgUser ? ' · Telegramdan olindi' : ''}</label>
        <input data-field="myName" maxlength="20" placeholder="Masalan: Shohrux yoki @nikname" value="${esc(ui.myName)}">
      </div>
      <button class="btn big" data-action="quick-queue" data-count="4">♣ Tez o'yin — 4 kishi (2 ga 2)</button>
      <button class="btn secondary" data-action="quick-queue" data-count="2">Tez o'yin — 2 kishi (1 ga 1)</button>
      <p class="note">Tez o'yinda 4 kishi yig'ilsa bitta xona ochilib, o'yin avtomatik boshlanadi. Keyingi 4 kishi yana alohida xonaga tushadi.</p>
      <div class="divider">yoki do'stlar bilan xona</div>
      <div class="segmented">
        <button data-action="count" data-scope="online" data-value="2" class="${ui.onlineCount === 2 ? 'active' : ''}">2 kishi · 1 ga 1</button>
        <button data-action="count" data-scope="online" data-value="4" class="${ui.onlineCount === 4 ? 'active' : ''}">4 kishi · 2 ga 2</button>
      </div>
      <button class="btn big" data-action="create-room">Xona ochish</button>
      <button class="btn secondary" data-action="share-referral">♥ Sherik chaqirish (referal havola)</button>
      <div class="divider">yoki kod bilan kirish</div>
      <div class="join-row">
        <div class="field">
          <input data-field="joinCode" maxlength="6" placeholder="KOD" value="${esc(ui.joinCode)}" autocomplete="off">
        </div>
        <button class="btn secondary" data-action="join-room">Kirish</button>
      </div>
      ${stored?.code ? `<button class="btn secondary" data-action="return-room">Oldingi xonaga qaytish (${esc(stored.code)})</button>` : ''}
      <p class="note">Xona ochsangiz kod va taklif havolasi beriladi. Sheriklar qarama-qarshi o'tiradi. Ulanish uzilsa, 60 soniya ichida o'z o'rningizga qayta kirasiz.</p>
    </section>` : `
    <section class="panel">
      <h3 style="margin:0">Do'stlar orqali o'ynang</h3>
      <p class="note">Referal havolangizni do'stlaringizga yuboring. Ular havola bilan botga kirib, siz bilan birga o'ynaydi. 4 kishi yig'ilsa bitta xona ochiladi, 5-o'yinchi kelsa unga kutib turish yoki onlineda boshqalar bilan o'ynash variantlari chiqadi.</p>
      <div class="field">
        <label>Sizning referal havolangiz</label>
        <input readonly value="${esc(botReferralLink())}" onclick="this.select()">
      </div>
      <button class="btn big" data-action="share-referral">♥ Do'stga yuborish (referal havola)</button>
      <button class="btn secondary" data-action="copy-referral">Havolani nusxalash</button>
      ${SINGLE_FILE ? '' : `<button class="btn secondary" data-action="quick-queue" data-count="4">♣ Tez o'yin — 4 kishi (2 ga 2)</button>`}
    </section>`}

    <div class="home-foot">
      <button class="btn secondary" data-action="rules">Qoidalar</button>
    </div>
  </div>
  ${ui.showRules ? rulesModalHtml() : ''}`;
}

function rulesModalHtml() {
  return `
  <div class="modal-backdrop" data-action="close-rules">
    <div class="modal" role="dialog" aria-label="Qoidalar">
      <h2>Qoidalar</h2>
      <div class="rules-text">
        <ul>
          <li>Gullar: Chilli ♣, Olma ♥, Qarg'a ♠, Kirpi ♦ — har birida 9 karta. Kuchi: A &gt; 10 &gt; K &gt; Q &gt; J &gt; 9 &gt; 8 &gt; 7 &gt; 6.</li>
          <li>Ochko: A=11, 10=10, K=4, Q=3, J=2, qolganlari 0. Jami 120 ochko.</li>
          <li>Har kimga 4 karta. Kaloda tagidagi karta ko'zir bo'ladi: o'yin payti o'rtada ochiq turadi (masalan, 7♥ Olma), lekin eng oxirida olinadi.</li>
          <li>1-raundda 1-o'yinchi ko'zir e'lon qilinishidan oldin «Qizil» yoki «Qora»ni tanlaydi. Topsa uning jamoasi, topmasa raqib boshlaydi. Keyingi raundlarni oxirgi qo'lni yutgan boshlaydi.</li>
          <li>Yurish: bir guldan 1–4 karta. Qolganlar ham aniq shuncha karta tashlaydi — o'zi tanlagan kartalarini.</li>
          <li>Urish: har bir kartaga alohida, o'z gulidan kattaroq karta yoki ko'zir. Ko'zirni faqat kattaroq ko'zir uradi. Urish majburiy emas — xohlasangiz pas qilasiz, sherikni ham urish mumkin. Yurilgan 1, 2, 3 yoki 4 kartaning hammasini ursa — urish, hammasini ura olmasa — pas. Masalan, 6♣ A♥ ni faqat Chilli ko'zir bo'lganda uradi.</li>
          <li>Yutgan jamoa stoldagi barcha ochkoni oladi. Keyin yutgandan boshlab bittadan, 4 taga to'lguncha karta olinadi.</li>
          <li>Qo'lida 4 ta ko'zir yig'ilgan o'yinchi navbatni oladi va ular avtomatik yurish bo'lib tushadi.</li>
          <li>60 dan ko'p ochko olgan tomon yutadi. Yutqazganga: 30–59 ochko = 2, 1–29 = 4, 0 = 6 ketish. 60:60 bo'lsa hech kimga yozilmaydi, keyingi jarima bir pog'ona oshadi (eng yuqorisi 12). 12 ketishga yetgan tomon yutqazadi.</li>
        </ul>
      </div>
      <div class="actions"><button class="btn" data-action="close-rules">Tushunarli</button></div>
    </div>
  </div>`;
}

/* ---------------- Lobbi ---------------- */

function inviteLink(code) {
  return `${location.origin}${location.pathname}?room=${code}&ref=${ownRefCode()}`;
}

function referralLink() {
  return `${location.origin}${location.pathname}?ref=${ownRefCode()}`;
}

function botReferralLink() {
  return `https://t.me/choyxona_karta_bot?start=ref_${ownRefCode()}`;
}

function renderLobby(room) {
  const isHost = room.yourSeat === room.hostSeat;
  const full = room.seats.every((s) => s.occupied);
  const allConnected = room.seats.every((s) => s.connected);
  const seats = room.seats.map((seat) => `
    <div class="seat-row ${seat.occupied ? '' : 'empty'}">
      <div class="avatar team${seat.team}">${esc((seat.name ?? '?').slice(0, 1).toUpperCase())}</div>
      <div class="grow">
        <div class="name">${seat.occupied ? esc(seat.name) : "Bo'sh o'rin"}${seat.seat === room.yourSeat ? ' (siz)' : ''}</div>
        <div class="sub">${seat.seat + 1}-o'rin · ${seat.team + 1}-jamoa${seat.isBot ? ' · kompyuter' : ''}${seat.seat === room.hostSeat && seat.occupied ? ' · xona egasi' : ''}${seat.occupied && !seat.connected ? ' · ulanish uzilgan' : ''}</div>
      </div>
      <span class="dot ${seat.connected ? 'on' : seat.occupied ? 'off' : ''}"></span>
    </div>`).join('');

  app.innerHTML = `
  <div class="lobby">
    <h2>Xona kodi</h2>
    <div class="room-code">${esc(room.code)}</div>
    <div class="invite-row">
      <input id="invite-link" readonly value="${esc(inviteLink(room.code))}">
      <button class="btn small secondary" data-action="copy-invite">Nusxa</button>
      <button class="btn small secondary" data-action="share-invite">Ulashish</button>
    </div>
    <button class="btn secondary" data-action="share-invite">♥ Sherikni chaqirish</button>
    <div class="seat-list">${seats}</div>
    ${isHost ? `<div class="home-foot">
      <button class="btn secondary" data-action="add-bots" ${full ? 'disabled' : ''}>Bo'sh o'rinlarga kompyuter</button>
      <button class="btn secondary" data-action="remove-bots" ${room.seats.some((s) => s.isBot) ? '' : 'disabled'}>Kompyuterlarni olish</button>
    </div>` : ''}
    ${isHost
      ? `<button class="btn big" data-action="start-game" ${full && allConnected ? '' : 'disabled'}>
           ${full ? (allConnected ? "O'yinni boshlash" : 'Hamma ulanishi kutilmoqda…') : `O'yinchilar kutilmoqda (${room.seats.filter((s) => s.occupied).length}/${room.playerCount})`}
         </button>`
      : `<p class="note" style="text-align:center">Xona egasi o'yinni boshlashi kutilmoqda…</p>`}
    <button class="btn secondary" data-action="leave-room">Xonadan chiqish</button>
  </div>
  ${ui.showRules ? rulesModalHtml() : ''}`;
}

function renderQueue() {
  const q = ui.queueState;
  const dots = Array.from({ length: q.needed }, (_, i) =>
    `<span class="queue-dot ${i < q.waiting ? 'filled' : ''}">${i < q.waiting ? '●' : '·'}</span>`).join('');
  app.innerHTML = `
  <div class="lobby">
    <h2>♣ Tez o'yin — ${q.playerCount} kishi</h2>
    <div class="queue-dots">${dots}</div>
    <p class="queue-status">${q.waiting}/${q.needed} o'yinchi yig'ildi</p>
    <p class="note" style="text-align:center">${q.playerCount} kishi to'lganda xona ochilib, o'yin avtomatik boshlanadi.
      ${q.playerCount === 4 ? 'Sheriklar qarama-qarshi o\'tiradi (2 ga 2).' : ''}</p>
    <p class="note" style="text-align:center">⏳ Kutib turing — o'yinchilar yig'ilishi bilan o'yin o'zi boshlanadi.</p>
    <button class="btn secondary" data-action="share-referral">♥ Sherik chaqirish (referal havola)</button>
    <button class="btn secondary" data-action="queue-computer">♠ Kutmasdan kompyuter bilan o'ynash</button>
    <button class="btn secondary" data-action="leave-queue">Navbatdan chiqish</button>
  </div>
  ${ui.showRules ? rulesModalHtml() : ''}`;
}

// 5-o'yinchi kelganda: xona to'la bo'lsa variantlar chiqadi.
function renderFullRoom() {
  const { code, playerCount } = ui.fullRoom;
  app.innerHTML = `
  <div class="lobby">
    <h2>Xona to'la</h2>
    <p class="queue-status">${playerCount} kishi o'ynayapti — sen ${playerCount + 1}-o'yinchisan</p>
    <p class="note" style="text-align:center">${esc(code)} xonasida bo'sh o'rin qolmadi. Qaysi variantni tanlaysan?</p>
    <button class="btn big" data-action="full-wait">⏳ Kutib turaman — keyingi xonaga navbat</button>
    <button class="btn secondary" data-action="full-online">♦ Onlineda boshqalar bilan o'ynayman</button>
    <button class="btn secondary" data-action="full-new-room">♥ Yangi xona ochib, do'stlarni chaqiraman</button>
    <button class="btn secondary" data-action="full-computer">♠ Kompyuter bilan hozir o'ynayman</button>
    <button class="btn secondary" data-action="full-home">Bosh sahifaga qaytish</button>
  </div>
  ${ui.showRules ? rulesModalHtml() : ''}`;
}

/* ---------------- O'yin ekrani ---------------- */

function positionClass(view, seat) {
  const rel = (seat - view.viewerSeat + view.playerCount) % view.playerCount;
  if (view.playerCount === 2) return rel === 0 ? 'pos-bottom' : 'pos-top';
  return ['pos-bottom', 'pos-left', 'pos-top', 'pos-right'][rel];
}

function teamLabel(view, team) {
  return view.players.filter((p) => p.team === team).map((p) => p.name).join(' + ');
}

function selectionInfo(view) {
  const me = view.players[view.viewerSeat];
  const hand = me.hand ?? [];
  const cards = hand.filter((c) => ui.selected.has(c.id));
  const isMyTurn = view.currentPlayer === view.viewerSeat;
  let valid = false;
  let beats = null;
  let hint = '';
  if (view.phase === 'lead' && isMyTurn) {
    const sameSuit = cards.length > 0 && new Set(cards.map((c) => c.suit)).size === 1;
    valid = cards.length >= 1 && cards.length <= (view.maxLeadCount ?? 4) && sameSuit;
    if (cards.length === 0) {
      hint = `Yurishingiz: bir guldan xohlagancha tanlang — 1, 2, 3 yoki ${view.maxLeadCount} ta. `
        + 'Masalan, 3 ta Qarg\'a bo\'lsa, 1, 2 yoki 3 tasini tanlab «Yurish»ni bosing.';
    } else if (!sameSuit) {
      hint = '<span class="bad">Yurishda barcha kartalar bir guldan bo\'lishi kerak</span>';
    } else {
      const suitName = SUIT_BY_ID[cards[0].suit].name;
      const canAddMore = cards.length < (view.maxLeadCount ?? 4)
        && hand.some((c) => c.suit === cards[0].suit && !ui.selected.has(c.id));
      hint = `<span class="good">${cards.length} ta ${esc(suitName)} tanlandi</span>`
        + (canAddMore ? ` — yana shu guldan qo'shishingiz yoki «Yurish»ni bosishingiz mumkin` : ' — «Yurish»ni bosing');
    }
  } else if (view.phase === 'response' && isMyTurn) {
    const required = view.requiredCount ?? 0;
    valid = cards.length === required;
    if (valid) {
      beats = canBeatSet(cards, view.trick.targetCards, view.trumpSuit);
      hint = beats
        ? '<span class="good">Bu kartalar yutayotgan kartalarni uradi</span>'
        : 'Bu kartalar urmaydi — pas bo\'lib tushadi (ruxsat etilgan)';
    } else {
      hint = `Aniq ${required} ta karta tanlang (${cards.length}/${required})`;
    }
  }
  return { cards, valid, beats, hint, isMyTurn };
}

function turnText(view) {
  const name = (seat) => view.players[seat]?.name ?? '';
  if (view.phase === 'guess') return `${name(view.guesser)} rang tanlayapti…`;
  if (view.phase === 'lead') {
    return view.currentPlayer === view.viewerSeat
      ? 'Sizning navbatingiz — yuring'
      : `Navbat: ${name(view.currentPlayer)} yuradi`;
  }
  if (view.phase === 'response') {
    return view.currentPlayer === view.viewerSeat
      ? `Sizning navbatingiz — ${view.requiredCount} ta karta tashlang`
      : `Navbat: ${name(view.currentPlayer)} javob beradi`;
  }
  if (view.phase === 'trickEnd') return `Qo'lni ${name(view.trick.currentWinner)} oldi — yig'ilmoqda…`;
  if (view.phase === 'roundEnd') return 'Raund tugadi';
  if (view.phase === 'matchEnd') return 'O\'yin tugadi';
  return '';
}

function summaryModalHtml(view) {
  const s = view.lastRoundSummary;
  if (!s) return '';
  const draw = s.winnerTeam === null;
  const matchOver = view.phase === 'matchEnd';
  const title = matchOver
    ? `${esc(teamLabel(view, s.matchWinnerTeam))} g'olib!`
    : draw ? 'Durang — 60 : 60' : `${esc(teamLabel(view, s.winnerTeam))} raundni yutdi`;
  const detail = draw
    ? `Hech kimga ketish yozilmadi. Keyingi raund jarimasi oshdi: 30–59 → ${view.penaltyLadder[0]}, 1–29 → ${view.penaltyLadder[1]}, 0 → ${view.penaltyLadder[2]}.`
    : `${esc(teamLabel(view, s.loserTeam))} ${s.scores[s.loserTeam]} ochko bilan ${s.penalty} ketish oldi.`;
  return `
  <div class="modal-backdrop">
    <div class="modal" role="dialog" aria-label="Raund natijasi">
      <h2>${title}</h2>
      <div class="big-score">${s.scores[0]}<span class="sep">:</span>${s.scores[1]}</div>
      <p>${detail}</p>
      <p>Umumiy ketish: <b>${esc(teamLabel(view, 0))}</b> — ${s.ketish[0]}/12 ·
         <b>${esc(teamLabel(view, 1))}</b> — ${s.ketish[1]}/12</p>
      <div class="actions">
        ${matchOver
          ? '<button class="btn big" data-action="rematch">Yana o\'ynash</button>'
          : '<button class="btn big" data-action="next-round">Keyingi raund</button>'}
        <button class="btn secondary" data-action="leave-game">Chiqish</button>
      </div>
    </div>
  </div>`;
}


function cardShort(card) {
  return `${card.rank}${SUIT_BY_ID[card.suit].symbol}`;
}

// Qaysi karta qaysi kartani urganini topadi (juftlash).
function beatPairing(cards, targetCards, trumpSuit) {
  const used = new Set();
  const pairs = [];
  const assign = (i) => {
    if (i === cards.length) return true;
    for (let j = 0; j < targetCards.length; j += 1) {
      if (used.has(j)) continue;
      if (!canBeatCard(cards[i], targetCards[j], trumpSuit)) continue;
      used.add(j);
      pairs.push([cards[i], targetCards[j]]);
      if (assign(i + 1)) return true;
      pairs.pop();
      used.delete(j);
    }
    return false;
  };
  return assign(0) ? pairs : null;
}

// Har bir tashlashning holati: yurdi / urdi / pas, va urgan juftliklar.
function trickPlayStates(view) {
  const states = [];
  let target = null;
  let targetSeat = null;
  for (const play of view.trick.plays) {
    if (target === null) {
      states.push({ play, kind: 'lead', pairs: null, beatenSeat: null });
      target = play.cards;
      targetSeat = play.seat;
    } else if (play.kind === 'pass') {
      // Pas kartalar yopiq keladi — nima pas qilingani ko'rinmaydi.
      states.push({ play, kind: 'pass', pairs: null, beatenSeat: null });
    } else {
      const pairs = beatPairing(play.cards, target, view.trumpSuit);
      if (pairs) {
        states.push({ play, kind: 'beat', pairs, beatenSeat: play.beatenSeat ?? targetSeat });
        target = play.cards;
        targetSeat = play.seat;
      } else {
        states.push({ play, kind: 'pass', pairs: null, beatenSeat: null });
      }
    }
  }
  return states;
}

// O'yinchining sizga nisbatan kimligi: sen / sheriging / raqib.
function relationOf(view, seat) {
  if (seat === view.viewerSeat) return 'Sen';
  return view.players[seat].team === view.players[view.viewerSeat].team
    ? 'Sheriging' : 'Raqib';
}

function whoLabel(view, seat) {
  return `${relationOf(view, seat)} — ${view.players[seat].name}`;
}

function pairingText(pairs) {
  return pairs.map(([a, b]) => `${cardShort(a)} urdi ${cardShort(b)}`).join(' · ');
}

function renderGame(view, { isLocal = false, room = null, botSeats = null, botInfo = null } = {}) {
  const me = view.players[view.viewerSeat];
  const turnKey = `${view.roundNumber}:${view.phase}:${view.currentPlayer}:${view.trick?.plays.length ?? 0}`;
  if (view.currentPlayer === view.viewerSeat && ui.lastTurnKey !== turnKey
      && (view.phase === 'lead' || view.phase === 'response')) {
    ui.lastTurnKey = turnKey;
    navigator.vibrate?.(60);
  }
  const info = selectionInfo(view);
  const trump = view.trumpSuit ? SUIT_BY_ID[view.trumpSuit] : null;
  const dealEvent = (view.lastEvents ?? []).find(
    (e) => ['cardsDrawn', 'guessResult', 'roundStarted'].includes(e.type) && e.id > ui.lastAnimatedDealId,
  );
  if (dealEvent) ui.lastAnimatedDealId = dealEvent.id;

  const opponents = view.players
    .filter((p) => p.seat !== view.viewerSeat)
    .map((p) => {
      const isTurn = view.currentPlayer === p.seat;
      const winning = view.trick && view.trick.currentWinner === p.seat
        && (view.phase === 'response' || view.phase === 'trickEnd');
      const isBot = p.isBot || botSeats?.has(p.seat);
      let status = '';
      if (isTurn && isBot) status = '<span class="status">o\'ylayapti…</span>';
      else if (p.occupied === false) status = '<span class="status offline">bo\'sh o\'rin</span>';
      else if (p.connected === false) {
        status = `<span class="status offline">uzildi · <span data-deadline="${p.disconnectDeadline ?? ''}">60</span>s</span>`;
      } else if (winning) status = '<span class="status winning">★ yutyapti</span>';
      else if (isTurn) status = '<span class="status">navbat</span>';
      return `
      <div class="opponent ${positionClass(view, p.seat)} ${isTurn ? 'turn' : ''}">
        <div class="who">
          <span class="avatar team${p.team}">${esc(p.name.slice(0, 1).toUpperCase())}</span>
          <span class="name">${esc(p.name)}</span>
        </div>
        <div class="mini-backs">${'<i></i>'.repeat(p.handCount)}</div>
        ${status}
      </div>`;
    }).join('');

  // O'rtada: ko'zir kartasi ochiq turadi, ostida yutayotgan kartalar katta,
  // urilgan va pas kartalar pastda kichikroq ko'rinadi.
  const trumpCenter = view.trumpCard ? `
    <div class="trump-center">
      <div class="deck-stack"><div class="card-back small"></div><span>${view.talonCount}</span></div>
      <div class="trump-center-card">${cardHtml(view.trumpCard, { trumpSuit: view.trumpSuit })}</div>
      <div class="trump-center-text">
        <span class="trump-center-label">Ko'zir</span>
        <b>${esc(view.trumpCard.rank)} ${trump.symbol} ${esc(trump.name)}</b>
        <small>${view.talonCount > 0
          ? `Kaloda: ${view.talonCount} · ko'zir eng oxirida olinadi`
          : 'Ko\'zir karta olingan'}</small>
      </div>
    </div>` : `
    <div class="trump-center unknown">
      <div class="trump-center-card"><div class="card-back">?</div></div>
      <div class="trump-center-text">
        <span class="trump-center-label">Ko'zir</span>
        <b>hali e'lon qilinmadi</b>
        <small>Rang tanlangandan keyin o'rtada ochiladi</small>
      </div>
    </div>`;

  let trickStage = '';
  if (view.trick && view.trick.plays.length > 0) {
    const states = trickPlayStates(view);
    const winnerState = states.find((st) => st.play.seat === view.trick.currentWinner);
    const others = states.filter((st) => st !== winnerState);
    const winnerWho = whoLabel(view, winnerState.play.seat);
    const winnerLabel = view.phase === 'trickEnd'
      ? `${winnerWho} qo\'lni oldi ★`
      : winnerState.kind === 'lead'
        ? `${winnerWho} yurdi · ★ yutyapti`
        : `${winnerWho} urdi · ★ yutyapti`;
    trickStage = `
    <div class="trick-stage ${view.phase === 'trickEnd' ? 'collecting' : ''}">
      <div class="stage-winner">
        <div class="stage-cards">${winnerState.play.cards
          .map((c, i) => cardHtml(c, { trumpSuit: view.trumpSuit, index: i })).join('')}</div>
        <div class="stage-label winner">${esc(winnerLabel)}</div>
        ${winnerState.pairs ? `<div class="pairing">${esc(view.players[winnerState.play.seat].name)} ${esc(view.players[winnerState.beatenSeat].name)}ni urdi: ${esc(pairingText(winnerState.pairs))}</div>` : ''}
      </div>
      ${others.length ? `<div class="stage-others">${others.map((st) => `
        <div class="stage-other ${st.kind}">
          <div class="stage-cards small">${st.play.cards
            .map((c, i) => (c.hidden
              ? '<div class="card-back small">?</div>'
              : cardHtml(c, { trumpSuit: view.trumpSuit, index: i }))).join('')}</div>
          <div class="stage-label ${st.kind}">${esc(whoLabel(view, st.play.seat))} — ${
            st.kind === 'lead' ? 'yurdi, urildi' : st.kind === 'beat' ? 'urdi, keyin urildi' : (st.play.cards[0]?.hidden ? 'pas qildi · karta yopiq' : 'pas qilgan edi')}</div>
          ${st.pairs ? `<div class="pairing">${esc(view.players[st.play.seat].name)} ${esc(view.players[st.beatenSeat].name)}ni urdi: ${esc(pairingText(st.pairs))}</div>` : ''}
        </div>`).join('')}</div>` : ''}
    </div>`;
  } else if (view.phase !== 'guess') {
    trickStage = '<div class="stage-waiting">Yurish kutilmoqda…</div>';
  }
  const center = `<div class="center-stage">${trumpCenter}${trickStage}</div>`;

  const disconnected = view.players.filter((p) => p.connected === false && p.occupied !== false);
  const emptySeats = view.players.filter((p) => p.occupied === false);
  let waitBanner = '';
  if (room && emptySeats.length > 0) {
    waitBanner = `<div class="wait-banner">Bo'sh o'rin kutilmoqda — taklif havolasini yuboring.
      <button class="btn small secondary" data-action="copy-invite">Havolani nusxalash</button></div>`;
  } else if (room && disconnected.length > 0) {
    waitBanner = `<div class="wait-banner">${disconnected.map((p) => `${esc(p.name)} uzildi, qaytishi kutilmoqda (<span data-deadline="${p.disconnectDeadline ?? ''}">60</span>s)`).join(' · ')}</div>`;
  } else if (room && !ui.socketConnected) {
    waitBanner = '<div class="wait-banner">Ulanish uzildi — qayta ulanmoqda…</div>';
  }

  let handZone = '';
  if (view.phase === 'guess') {
    handZone = view.viewerSeat === view.guesser ? `
      <div class="guess-panel">
        <h3>Ko'zir rangi qanday?</h3>
        <p>Kartalar hali ko'rinmaydi. Topsangiz sizning jamoangiz, topmasangiz raqib boshlaydi.</p>
        <div class="guess-buttons">
          <button class="guess-btn red" data-action="guess" data-color="red"><span class="symbols">♥ ♦</span>Qizil</button>
          <button class="guess-btn black" data-action="guess" data-color="black"><span class="symbols">♣ ♠</span>Qora</button>
        </div>
      </div>` : `
      <div class="guess-panel">
        <h3>${esc(view.players[view.guesser].name)} rang tanlayapti…</h3>
        <p>Ko'zir guli tanlovdan keyin e'lon qilinadi.</p>
      </div>`;
  } else {
    const suitOrder = { clubs: 0, hearts: 1, spades: 2, diamonds: 3 };
    const strength = { A: 9, 10: 8, K: 7, Q: 6, J: 5, 9: 4, 8: 3, 7: 2, 6: 1 };
    const hand = [...(me.hand ?? [])].sort((a, b) =>
      (suitOrder[a.suit] - suitOrder[b.suit]) || (strength[b.rank] - strength[a.rank]));
    const canSelect = info.isMyTurn && (view.phase === 'lead' || view.phase === 'response');
    const actionLabel = view.phase === 'lead'
      ? (info.cards.length ? `Tashlash (${info.cards.length} ta)` : 'Tashlash')
      : info.beats === true ? `Urish (${info.cards.length} ta)`
        : info.beats === false ? `Tashlash — pas (${info.cards.length} ta)` : 'Tashlash';
    handZone = `
      <div class="hand-head">
        <span>${esc(me.name)}${isLocal ? '' : ' (siz)'}</span>
        <span class="team-tag team${me.team}">${me.team + 1}-jamoa</span>
        ${view.trick && view.trick.currentWinner === view.viewerSeat && view.phase !== 'lead'
          ? '<span style="color:var(--gold)">★ yutyapsiz</span>' : ''}
      </div>
      <div class="hand ${dealEvent ? '' : 'no-anim'}">
        ${hand.length
          ? hand.map((c, i) => {
              const selectedSuit = info.cards.length === 1 || (info.cards.length > 0
                && new Set(info.cards.map((x) => x.suit)).size === 1)
                ? info.cards[0]?.suit : null;
              const extraClass = view.phase === 'lead' && canSelect && selectedSuit && !ui.selected.has(c.id)
                ? (c.suit === selectedSuit ? 'can-add' : 'dimmed') : '';
              return cardHtml(c, {
                trumpSuit: view.trumpSuit,
                selected: ui.selected.has(c.id),
                action: canSelect,
                index: i,
                extraClass,
              });
            }).join('')
          : '<div class="hand-empty">Qo\'lingizda karta qolmadi</div>'}
      </div>
      <div class="hint">${info.hint}</div>
      <div class="controls">
        <button class="btn secondary" data-action="clear-selection" ${ui.selected.size ? '' : 'disabled'}>Tozalash</button>
        <button class="btn" data-action="play" ${info.valid ? '' : 'disabled'}>${actionLabel}</button>
      </div>`;
  }

  app.innerHTML = `
  <div class="game">
    <div class="hud">
      <span class="chip">${view.roundNumber}-raund</span>
      <span class="chip trump-chip">${trump
        ? `Ko'zir: <span class="suit-${trump.color}">${trump.symbol}</span> ${esc(trump.name)}`
        : "Ko'zir: ?"}</span>
      <span class="chip">Kaloda: ${view.talonCount}</span>
      <span class="spacer"></span>
      ${room ? `<span class="chip">${esc(room.code)}</span>` : ''}
      <button class="icon-btn" data-action="toggle-sound" aria-label="Ovoz">${ui.soundOn ? '♪' : '—'}</button>
      <button class="icon-btn" data-action="rules" aria-label="Qoidalar">?</button>
      <button class="icon-btn" data-action="leave-game" aria-label="Chiqish">✕</button>
    </div>

    ${trump ? `<div class="trump-banner trump-${trump.color}">
      <span class="trump-banner-label">Ko'zir</span>
      <span class="trump-banner-suit">${trump.symbol}</span>
      <span class="trump-banner-name">${esc(trump.name)}</span>
    </div>` : `<div class="trump-banner trump-unknown">
      <span class="trump-banner-label">Ko'zir</span>
      <span class="trump-banner-name">hali e'lon qilinmadi</span>
    </div>`}

    <div class="scoreboard">
      ${[0, 1].map((team) => `
      <div class="team-score team${team}">
        <div class="label">${esc(teamLabel(view, team))}</div>
        <div class="points">${view.roundScores[team]}</div>
        <div class="stones" aria-label="Ketish ${view.ketish[team]} / 12">${Array.from({ length: 12 }, (_, i) =>
          `<i class="${i < view.ketish[team] ? 'filled' : ''}"></i>`).join('')}</div>
        <div class="ketish">ketish ${view.ketish[team]}/12</div>
        <div class="score-line"><i style="width:${Math.min(100, (view.roundScores[team] / 120) * 100)}%"></i><em></em></div>
      </div>${team === 0 ? `
      <div class="penalty-box">
        <b>Jarima${view.drawStreak ? ` · durang ×${view.drawStreak}` : ''}</b>
        <span>30–59 → ${view.penaltyLadder[0]}</span>
        <span>1–29 → ${view.penaltyLadder[1]}</span>
        <span>0 → ${view.penaltyLadder[2]}</span>
      </div>` : ''}`).join('')}
    </div>

    <div>
      <div class="turn-banner ${info.isMyTurn && view.phase !== 'trickEnd' ? 'mine' : ''}">${esc(turnText(view))}</div>
      ${botInfo && botInfo.winProbability !== null && botInfo.winProbability !== undefined ? `
      <div class="bot-info">${esc(view.players[botInfo.seat]?.name ?? 'Kompyuter')} hisobi:
        qo'lni yutish ehtimoli <b>${Math.round(botInfo.winProbability * 100)}%</b>,
        kutilgan ochko farqi <b>${botInfo.expectedPoints >= 0 ? '+' : ''}${botInfo.expectedPoints.toFixed(1)}</b>
        (${botInfo.samples} simulyatsiya)</div>` : ''}
      ${waitBanner}
    </div>

    <section class="table" aria-label="O'yin stoli">
      ${opponents}
      ${center}
    </section>

    <section class="hand-zone">${handZone}</section>
  </div>
  ${(view.phase === 'roundEnd' || view.phase === 'matchEnd') ? summaryModalHtml(view) : ''}
  ${ui.showRules ? rulesModalHtml() : ''}`;
  updateCountdowns();
}

function renderPassScreen() {
  const { game, passSeat, passNote } = ui.local;
  const player = game.players[passSeat];
  app.innerHTML = `
  <div class="pass-screen">
    <div class="avatar team${player.team}">${esc(player.name.slice(0, 1).toUpperCase())}</div>
    <h2>Telefonni ${esc(player.name)}ga bering</h2>
    <p>${esc(passNote ?? 'Navbat almashdi, kartalar yashirildi.')}</p>
    <button class="btn big" data-action="pass-ready">Men ${esc(player.name)}man — tayyorman</button>
    <button class="btn secondary" data-action="leave-game">O'yindan chiqish</button>
  </div>`;
}

function render() {
  if (ui.fullRoom) {
    renderFullRoom();
  } else if (ui.queueState) {
    renderQueue();
  } else if (ui.screen === 'online' && ui.roomState) {
    if (ui.roomState.status === 'lobby') renderLobby(ui.roomState);
    else if (ui.roomState.game) renderGame(ui.roomState.game, { room: ui.roomState, botInfo: ui.roomState.botInfo });
    else renderHome();
  } else if (ui.screen === 'local' && ui.local) {
    if (ui.local.passSeat !== null) renderPassScreen();
    else renderGame(viewForSeat(ui.local.game, ui.local.viewerSeat), {
      isLocal: true, botSeats: ui.local.botSeats, botInfo: ui.local.botInfo,
    });
  } else {
    renderHome();
  }
}

function updateCountdowns() {
  document.querySelectorAll('[data-deadline]').forEach((el) => {
    const deadline = Number(el.dataset.deadline);
    if (deadline) el.textContent = String(Math.max(0, Math.ceil((deadline - Date.now()) / 1000)));
  });
}
setInterval(updateCountdowns, 500);

/* ---------------- Online ---------------- */

function ensureSocket() {
  if (ui.socket) return ui.socket;
  const socket = io({ reconnectionDelay: 800, reconnectionDelayMax: 4000 });
  ui.socket = socket;
  socket.on('connect', () => {
    ui.socketConnected = true;
    if (ui.screen === 'online' && ui.storedRoom?.code && ui.storedRoom?.token) {
      socket.emit('joinRoom', {
        code: ui.storedRoom.code,
        token: ui.storedRoom.token,
        name: ui.myName,
      }, (res) => {
        if (!res?.ok) {
          toast(res?.error ?? 'Xonaga qayta kirib bo\'lmadi.');
          ui.storedRoom = null;
          storage.remove('torttalik-room');
          ui.roomState = null;
          ui.screen = 'home';
          history.replaceState(null, '', location.pathname);
          render();
        }
      });
    }
    render();
  });
  socket.on('disconnect', () => {
    ui.socketConnected = false;
    render();
  });
  socket.on('queueState', (state) => {
    if (ui.queueState) {
      ui.queueState = state;
      render();
    }
  });
  socket.on('matched', (data) => {
    ui.queueState = null;
    ui.firstGameState = true;
    ui.seenEventIds.clear();
    rememberRoom(data.code, data.token);
    ui.screen = 'online';
    toast('O\'yinchilar yig\'ildi — o\'yin boshlanmoqda!');
    render();
  });
  socket.on('roomState', (state) => {
    const prevKey = ui.selectionKey;
    ui.roomState = state;
    if (state.game) {
      const key = `${state.game.roundNumber}-${state.game.phase}-${state.game.currentPlayer}-${state.game.trick?.plays.length ?? 0}`;
      if (key !== prevKey) {
        ui.selectionKey = key;
        ui.selected.clear();
      }
      processEvents(state.game);
    }
    render();
  });
  return socket;
}

function rememberRoom(code, token) {
  ui.storedRoom = { code, token };
  storage.set('torttalik-room', JSON.stringify(ui.storedRoom));
  history.replaceState(null, '', `?room=${code}`);
}

function onlineAction(event, payload = {}) {
  const socket = ensureSocket();
  socket.emit(event, payload, (res) => {
    if (!res?.ok) toast(res?.error ?? 'Harakat bajarilmadi.');
  });
}

function createRoom() {
  if (!ui.myName.trim()) { toast('Avval ismingizni yozing.'); return; }
  storage.set('torttalik-name', ui.myName.trim());
  ui.firstGameState = true;
  ui.seenEventIds.clear();
  ensureSocket().emit('createRoom', { name: ui.myName.trim(), playerCount: ui.onlineCount }, (res) => {
    if (!res?.ok) { toast(res?.error ?? 'Xona ochib bo\'lmadi.'); return; }
    rememberRoom(res.code, res.token);
    ui.screen = 'online';
    render();
  });
}

function joinRoom(code, token = null) {
  if (!ui.myName.trim() && !token) { toast('Avval ismingizni yozing.'); return; }
  if (!code) { toast('Xona kodini yozing.'); return; }
  storage.set('torttalik-name', ui.myName.trim());
  ui.firstGameState = true;
  ui.seenEventIds.clear();
  ensureSocket().emit('joinRoom', { code, token, name: ui.myName.trim() }, (res) => {
    if (!res?.ok) {
      if (res?.code === 'ROOM_FULL') {
        ui.fullRoom = { code: res.roomCode ?? code, playerCount: res.playerCount ?? 4 };
        render();
        return;
      }
      toast(res?.error ?? 'Xonaga kirib bo\'lmadi.');
      return;
    }
    rememberRoom(res.code, res.token);
    ui.screen = 'online';
    render();
  });
}

function joinQueue(playerCount) {
  if (!ui.myName.trim()) { toast('Avval ism yoki nikname yozing.'); return; }
  storage.set('torttalik-name', ui.myName.trim());
  ensureSocket().emit('joinQueue', {
    name: ui.myName.trim(),
    playerCount,
    ref: ui.invitedByRef || null,
  }, (res) => {
    if (!res?.ok) { toast(res?.error ?? 'Navbatga qo\'shilib bo\'lmadi.'); return; }
    if (!ui.roomState) {
      ui.queueState = { playerCount: res.playerCount, waiting: res.waiting, needed: res.needed };
    }
    render();
  });
}

function leaveQueue() {
  if (ui.socket) ui.socket.emit('leaveQueue', {}, () => {});
  ui.queueState = null;
  render();
}

function leaveOnline() {
  if (ui.socket && ui.screen === 'online') ui.socket.emit('leaveRoom', {}, () => {});
  ui.roomState = null;
  ui.storedRoom = null;
  storage.remove('torttalik-room');
  ui.screen = 'home';
  ui.selected.clear();
  history.replaceState(null, '', location.pathname);
  render();
}

async function copyInvite() {
  const code = ui.roomState?.code;
  if (!code) return;
  const link = inviteLink(code);
  try {
    await navigator.clipboard.writeText(link);
    toast('Taklif havolasi nusxalandi.');
  } catch {
    const input = document.getElementById('invite-link');
    if (input) { input.select(); document.execCommand?.('copy'); }
    toast(`Havola: ${link}`);
  }
}

function telegramShare(link, text) {
  const shareUrl = `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(text)}`;
  if (tg?.openTelegramLink) {
    tg.openTelegramLink(shareUrl);
    return true;
  }
  return false;
}

async function shareReferral() {
  const link = botReferralLink();
  const text = '«4 talik» o\'ynaymizmi? Havolani ochib, tez o\'yinga kir!';
  if (telegramShare(link, text)) return;
  if (navigator.share) {
    try {
      await navigator.share({ title: '4 talik', text, url: link });
      return;
    } catch { /* bekor qilindi */ }
  }
  try {
    await navigator.clipboard.writeText(link);
    toast('Referal havola nusxalandi.');
  } catch {
    toast(`Havola: ${link}`);
  }
}

async function shareInvite() {
  const code = ui.roomState?.code;
  if (!code) return;
  const link = inviteLink(code);
  if (telegramShare(link, `«4 talik» o'ynaymizmi? Mening xonamga kir, kod: ${code}`)) return;
  if (navigator.share) {
    try {
      await navigator.share({ title: '4 talik', text: `«4 talik» o'ynaymizmi? Xona kodi: ${code}`, url: link });
      return;
    } catch { /* bekor qilindi */ }
  }
  copyInvite();
}

/* ---------------- Lokal va kompyuterga qarshi ---------------- */

function localView() {
  return viewForSeat(ui.local.game, ui.local.viewerSeat);
}

function isBotSeat(seat) {
  return ui.local.botSeats.has(seat);
}

// Har bir harakatdan keyin holatni sinxronlaydi: qo'l yig'ish taymeri,
// kompyuter navbati yoki keyingi odamga telefonni berish ekrani.
function localSync(passNote) {
  const local = ui.local;
  const { game } = local;
  ui.selected.clear();
  processEvents(localView());

  if (game.phase === 'trickEnd') {
    render();
    clearTimeout(local.timer);
    local.timer = setTimeout(() => {
      try { advanceAfterTrick(game); } catch { return; }
      local.botInfo = null;
      localSync('Yangi qo\'l boshlanadi. Kartalar yashirildi.');
    }, 2800);
    return;
  }

  const actor = game.phase === 'guess' ? game.guesser : game.currentPlayer;
  if ((game.phase === 'guess' || game.phase === 'lead' || game.phase === 'response')
      && actor !== null && actor !== undefined) {
    if (isBotSeat(actor)) {
      scheduleBotMove(actor);
    } else if (actor !== local.viewerSeat) {
      local.passSeat = actor;
      local.passNote = passNote ?? 'Navbat almashdi, kartalar yashirildi.';
    }
  }
  render();
}

function scheduleBotMove(seat) {
  const local = ui.local;
  if (local.botTimer) return;
  local.botTimer = setTimeout(() => {
    local.botTimer = null;
    if (!ui.local || ui.local !== local) return;
    const { game } = local;
    const brain = local.brains.get(seat);
    try {
      const view = viewForSeat(game, seat);
      brain.observe(view);
      if (game.phase === 'guess' && game.guesser === seat) {
        guessTrumpColor(game, brain.chooseGuess());
        local.botInfo = null;
      } else if (game.currentPlayer === seat) {
        const decision = brain.chooseMove(view);
        if (!decision) return;
        local.botInfo = { seat, ...decision };
        playCards(game, seat, decision.cardIds);
      } else {
        return;
      }
    } catch (err) {
      toast(err.message);
      return;
    }
    localSync();
  }, 800);
}

function startLocalGame({ playerCount, names, botSeats }) {
  const firstHuman = names.findIndex((_, seat) => !botSeats.has(seat));
  if (firstHuman === -1) {
    toast('Kamida bitta odam o\'yinchi kerak.');
    return;
  }
  const brains = new Map();
  for (const [seat, difficulty] of botSeats) {
    brains.set(seat, new BotBrain({ difficulty }));
  }
  ui.local = {
    game: createMatch({ playerCount, names }),
    viewerSeat: firstHuman,
    passSeat: null,
    passNote: '',
    timer: null,
    botTimer: null,
    botSeats,
    brains,
    botInfo: null,
  };
  ui.screen = 'local';
  ui.firstGameState = true;
  ui.seenEventIds.clear();
  ui.selected.clear();
  localSync();
}

function startLocal() {
  const names = Array.from({ length: ui.localCount }, (_, i) =>
    ui.localNames[i].trim()
    || (ui.localSeatTypes[i] === 'bot' ? 'Kompyuter' : `O'yinchi ${i + 1}`));
  const botSeats = new Map();
  for (let seat = 0; seat < ui.localCount; seat += 1) {
    if (ui.localSeatTypes[seat] === 'bot') botSeats.set(seat, ui.difficulty);
  }
  startLocalGame({ playerCount: ui.localCount, names, botSeats });
}

function startComputer() {
  const names = Array.from({ length: ui.computerCount }, (_, seat) =>
    seat === 0 ? (ui.myName.trim() || 'Siz') : `Kompyuter${ui.computerCount === 4 ? ` ${seat}` : ''}`);
  const botSeats = new Map();
  for (let seat = 1; seat < ui.computerCount; seat += 1) {
    botSeats.set(seat, ui.difficulty);
  }
  storage.set('torttalik-name', ui.myName.trim());
  startLocalGame({ playerCount: ui.computerCount, names, botSeats });
}

function leaveLocal() {
  if (ui.local?.timer) clearTimeout(ui.local.timer);
  if (ui.local?.botTimer) clearTimeout(ui.local.botTimer);
  ui.local = null;
  ui.screen = 'home';
  ui.selected.clear();
  render();
}

/* ---------------- Hodisalar ---------------- */

app.addEventListener('input', (event) => {
  const field = event.target.dataset?.field;
  if (!field) return;
  if (field === 'myName') ui.myName = event.target.value;
  else if (field === 'joinCode') ui.joinCode = event.target.value.toUpperCase();
  else if (field.startsWith('localName')) ui.localNames[Number(field.slice(9))] = event.target.value;
});

app.addEventListener('click', (event) => {
  const target = event.target.closest('[data-action]');
  if (!target) return;
  const action = target.dataset.action;

  if (action === 'tab') { ui.tab = target.dataset.value; render(); }
  else if (action === 'count') {
    if (target.dataset.scope === 'online') ui.onlineCount = Number(target.dataset.value);
    else if (target.dataset.scope === 'computer') ui.computerCount = Number(target.dataset.value);
    else ui.localCount = Number(target.dataset.value);
    render();
  }
  else if (action === 'toggle-sound') {
    ui.soundOn = !ui.soundOn;
    storage.set('torttalik-sound', ui.soundOn ? 'on' : 'off');
    if (ui.soundOn) playSound('card');
    render();
  }
  else if (action === 'rules') { ui.showRules = true; render(); }
  else if (action === 'close-rules') {
    if (event.target === target || target.tagName === 'BUTTON') { ui.showRules = false; render(); }
  }
  else if (action === 'full-wait') {
    const count = ui.fullRoom.playerCount;
    ui.fullRoom = null;
    joinQueue(count);
  }
  else if (action === 'full-online') {
    ui.fullRoom = null;
    joinQueue(4);
  }
  else if (action === 'full-new-room') {
    ui.onlineCount = ui.fullRoom.playerCount;
    ui.fullRoom = null;
    createRoom();
  }
  else if (action === 'full-computer') {
    ui.computerCount = ui.fullRoom.playerCount;
    ui.fullRoom = null;
    startComputer();
  }
  else if (action === 'full-home') { ui.fullRoom = null; render(); }
  else if (action === 'queue-computer') {
    ui.computerCount = ui.queueState?.playerCount ?? 4;
    if (ui.socket) ui.socket.emit('leaveQueue', {}, () => {});
    ui.queueState = null;
    startComputer();
  }
  else if (action === 'quick-queue') joinQueue(Number(target.dataset.count));
  else if (action === 'leave-queue') leaveQueue();
  else if (action === 'share-referral') shareReferral();
  else if (action === 'copy-referral') {
    navigator.clipboard?.writeText(botReferralLink())
      .then(() => toast('Referal havola nusxalandi.'))
      .catch(() => toast(`Havola: ${botReferralLink()}`));
  }
  else if (action === 'create-room') createRoom();
  else if (action === 'join-room') {
    const code = ui.joinCode.trim().toUpperCase();
    const token = ui.storedRoom?.code === code ? ui.storedRoom.token : null;
    joinRoom(code, token);
  }
  else if (action === 'return-room') joinRoom(ui.storedRoom.code, ui.storedRoom.token);
  else if (action === 'start-local') startLocal();
  else if (action === 'start-computer') startComputer();
  else if (action === 'difficulty') { ui.difficulty = target.dataset.value; render(); }
  else if (action === 'seat-type') {
    ui.localSeatTypes[Number(target.dataset.seat)] = target.dataset.value;
    render();
  }
  else if (action === 'add-bots') onlineAction('addBots', { difficulty: ui.difficulty });
  else if (action === 'remove-bots') onlineAction('removeBots');
  else if (action === 'copy-invite') copyInvite();
  else if (action === 'share-invite') shareInvite();
  else if (action === 'start-game') onlineAction('startGame');
  else if (action === 'leave-room') leaveOnline();
  else if (action === 'leave-game') {
    if (ui.screen === 'local') leaveLocal();
    else leaveOnline();
  }
  else if (action === 'guess') {
    const color = target.dataset.color;
    if (ui.screen === 'local') {
      try {
        guessTrumpColor(ui.local.game, color);
        localSync('Ko\'zir e\'lon qilindi. Kartalar yashirildi.');
      } catch (err) { toast(err.message); }
    } else {
      onlineAction('guess', { color });
    }
  }
  else if (action === 'toggle-card') {
    const view = ui.screen === 'local' ? localView() : ui.roomState?.game;
    if (!view) return;
    const id = target.dataset.card;
    if (ui.selected.has(id)) ui.selected.delete(id);
    else {
      const maxSelect = view.phase === 'lead' ? (view.maxLeadCount ?? 4) : (view.requiredCount ?? 0);
      if (ui.selected.size >= maxSelect) {
        toast(`Ko'pi bilan ${maxSelect} ta karta tanlanadi.`);
        return;
      }
      ui.selected.add(id);
    }
    render();
  }
  else if (action === 'clear-selection') { ui.selected.clear(); render(); }
  else if (action === 'play') {
    playSound('card');
    const cardIds = [...ui.selected];
    if (ui.screen === 'local') {
      try {
        playCards(ui.local.game, ui.local.viewerSeat, cardIds);
        localSync();
      } catch (err) { toast(err.message); }
    } else {
      onlineAction('play', { cardIds });
      ui.selected.clear();
    }
  }
  else if (action === 'next-round') {
    if (ui.screen === 'local') {
      try {
        startNextRound(ui.local.game);
        ui.firstGameState = false;
        ui.local.botInfo = null;
        localSync('Yangi raund boshlanadi. Kartalar yashirildi.');
      } catch (err) { toast(err.message); }
    } else onlineAction('nextRound');
  }
  else if (action === 'rematch') {
    if (ui.screen === 'local') {
      try {
        rematch(ui.local.game);
        ui.local.botInfo = null;
        localSync('Yangi o\'yin: rangni 1-o\'yinchi tanlaydi.');
      } catch (err) { toast(err.message); }
    } else onlineAction('rematch');
  }
  else if (action === 'pass-ready') {
    ui.local.viewerSeat = ui.local.passSeat;
    ui.local.passSeat = null;
    ui.selected.clear();
    render();
  }
});

// Taklif havolasi bilan kelingan bo'lsa va o'rin saqlangan bo'lsa — avtomatik qaytish.
if (!SINGLE_FILE && urlRoom && ui.storedRoom?.code === urlRoom && ui.storedRoom?.token) {
  ui.screen = 'online';
  ensureSocket();
} else if (!SINGLE_FILE && tgStartParam === 'queue4' && ui.myName.trim()) {
  joinQueue(4);
} else if (!SINGLE_FILE && urlRoom && ui.myName.trim()) {
  joinRoom(urlRoom);
}
render();

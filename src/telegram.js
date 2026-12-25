// "4 talik" Telegram boti: /start, tez o'yin, referal orqali sherik chaqirish.
// O'yinning o'zi Telegram Mini App (WebApp) ichida ochiladi — shu serverning
// veb sahifasi. Ishga tushirish uchun muhit o'zgaruvchilari kerak:
//   TELEGRAM_BOT_TOKEN  BotFather bergan token
//   WEBAPP_URL          O'yin sahifasining HTTPS manzili (masalan, https://...onrender.com)
//   BOT_USERNAME        Ixtiyoriy: bot username (@ siz). Berilmasa getMe dan olinadi.

export function referralCodeForUser(userId) {
  return `tg${userId}`;
}

export function parseStartParam(param) {
  const value = String(param ?? '').trim();
  if (value.startsWith('ref_')) return { type: 'ref', ref: value.slice(4) };
  if (value.startsWith('room_')) return { type: 'room', code: value.slice(5).toUpperCase() };
  if (value === 'queue4') return { type: 'queue', playerCount: 4 };
  return { type: 'none' };
}

export function nicknameOf(user) {
  if (!user) return "O'yinchi";
  if (user.username) return `@${user.username}`;
  return [user.first_name, user.last_name].filter(Boolean).join(' ') || "O'yinchi";
}

export function referralLink(botUsername, userId) {
  return `https://t.me/${botUsername}?start=ref_${referralCodeForUser(userId)}`;
}

export function webAppUrl(baseUrl, startParam) {
  const url = new URL(baseUrl);
  if (startParam) url.searchParams.set('startapp', startParam);
  return url.toString();
}

export const RULES_TEXT = [
  '📖 «4 talik» qoidalari',
  '',
  '• 36 karta: Chilli ♣, Olma ♥, Qarg‘a ♠, Kirpi ♦. Kuchi: A > 10 > K > Q > J > 9 > 8 > 7 > 6.',
  '• Ochko: A=11, 10=10, K=4, Q=3, J=2, qolganlari 0. Jami 120.',
  '• Har kimga 4 karta. Ko‘zir kartasi o‘rtada ochiq turadi, eng oxirida olinadi.',
  '• Yurish: bir guldan 1–4 karta. Qolganlar aniq shuncha tashlaydi.',
  '• Yurilgan kartalarning hammasini ursa — urish, ura olmasa — pas. Urish majburiy emas.',
  '• Qo‘lda 4 ta ko‘zir yig‘ilsa, avtomatik yurish bo‘ladi.',
  '• 60 dan ko‘p ochko yutadi. 12 ketishga yetgan tomon yutqazadi.',
].join('\n');

export function startMessage(user, param, { webAppBaseUrl, botUsername }) {
  const parsed = parseStartParam(param);
  const name = nicknameOf(user);
  const refLink = botUsername && user?.id ? referralLink(botUsername, user.id) : null;

  let text = `Salom, ${name}! 🃏\n\n«4 talik» — 36 kartali o‘yin. Tez o‘yinda 4 kishi yig‘ilsa bitta xona ochiladi, keyingi 4 kishi yana alohida xonaga tushadi.`;
  let playParam = 'queue4';
  let playLabel = '⚡ Tez o‘yin — 4 kishi';
  if (parsed.type === 'room') {
    text = `Salom, ${name}! 🃏\n\nSizni ${parsed.code} xonasiga chaqirishdi. Tugmani bosing — to‘g‘ri o‘sha xonaga kirasiz.`;
    playParam = `room_${parsed.code}`;
    playLabel = `🎮 ${parsed.code} xonasiga kirish`;
  } else if (parsed.type === 'ref') {
    text = `Salom, ${name}! 🃏\n\nDo‘stingiz sizni «4 talik»ka chaqirdi. Tez o‘yinga kiring — 4 kishi yig‘ilsa o‘yin avtomatik boshlanadi.`;
    playParam = `ref_${parsed.ref}`;
  }

  const buttons = [
    [{ text: playLabel, web_app: { url: webAppUrl(webAppBaseUrl, playParam) } }],
    [{ text: '🎮 O‘yinni ochish', web_app: { url: webAppUrl(webAppBaseUrl) } }],
  ];
  if (refLink) {
    buttons.push([{
      text: '👥 Sherik chaqirish (referal)',
      url: `https://t.me/share/url?url=${encodeURIComponent(refLink)}&text=${encodeURIComponent('«4 talik» o‘ynaymizmi? Havolani ochib, tez o‘yinga kir!')}`,
    }]);
  }
  buttons.push([{ text: '📖 Qoidalar', callback_data: 'rules' }]);

  return { text, reply_markup: { inline_keyboard: buttons }, refLink };
}

export class TelegramBot {
  constructor({ token, webAppBaseUrl, botUsername = null, fetchFn = fetch }) {
    this.token = token;
    this.webAppBaseUrl = webAppBaseUrl;
    this.botUsername = botUsername;
    this.fetchFn = fetchFn;
    this.offset = 0;
    this.running = false;
  }

  async api(method, payload = {}) {
    const res = await this.fetchFn(`https://api.telegram.org/bot${this.token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!data.ok) throw new Error(`Telegram ${method}: ${data.description ?? res.status}`);
    return data.result;
  }

  async start() {
    if (!this.botUsername) {
      const me = await this.api('getMe');
      this.botUsername = me.username;
    }
    await this.api('setMyCommands', {
      commands: [
        { command: 'start', description: 'O‘yinni boshlash' },
        { command: 'play', description: 'Tez o‘yin — 4 kishi' },
        { command: 'invite', description: 'Sherik chaqirish (referal)' },
        { command: 'rules', description: 'Qoidalar' },
      ],
    }).catch(() => {});
    this.running = true;
    console.log(`Telegram bot ishga tushdi: @${this.botUsername}`);
    this.poll();
  }

  stop() {
    this.running = false;
  }

  async poll() {
    while (this.running) {
      try {
        const updates = await this.api('getUpdates', {
          offset: this.offset,
          timeout: 25,
          allowed_updates: ['message', 'callback_query'],
        });
        for (const update of updates) {
          this.offset = update.update_id + 1;
          await this.handleUpdate(update).catch((err) => console.error('Telegram update xatosi:', err.message));
        }
      } catch (err) {
        if (!this.running) return;
        console.error('Telegram polling xatosi:', err.message);
        await new Promise((resolve) => setTimeout(resolve, 3000));
      }
    }
  }

  async handleUpdate(update) {
    if (update.callback_query) {
      const query = update.callback_query;
      if (query.data === 'rules') {
        await this.api('sendMessage', { chat_id: query.message.chat.id, text: RULES_TEXT });
      }
      await this.api('answerCallbackQuery', { callback_query_id: query.id }).catch(() => {});
      return;
    }
    const message = update.message;
    if (!message?.text) return;
    const [command, param] = message.text.trim().split(/\s+/, 2);
    const chatId = message.chat.id;
    const user = message.from;

    if (command === '/start' || command === '/play') {
      const { text, reply_markup } = startMessage(user, command === '/play' ? 'queue4' : param, {
        webAppBaseUrl: this.webAppBaseUrl,
        botUsername: this.botUsername,
      });
      await this.api('sendMessage', { chat_id: chatId, text, reply_markup });
    } else if (command === '/invite') {
      const link = referralLink(this.botUsername, user.id);
      await this.api('sendMessage', {
        chat_id: chatId,
        text: `👥 Sherik chaqirish havolangiz:\n${link}\n\nDo‘stingiz shu havola bilan kirsa, sizning referalingiz hisoblanadi.`,
        reply_markup: {
          inline_keyboard: [[{
            text: '📤 Do‘stlarga yuborish',
            url: `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent('«4 talik» o‘ynaymizmi? Havolani ochib, tez o‘yinga kir!')}`,
          }]],
        },
      });
    } else if (command === '/rules') {
      await this.api('sendMessage', { chat_id: chatId, text: RULES_TEXT });
    } else if (command === '/help') {
      await this.api('sendMessage', {
        chat_id: chatId,
        text: '/play — tez o‘yin (4 kishi)\n/invite — sherik chaqirish\n/rules — qoidalar',
      });
    }
  }
}

export function startTelegramBotFromEnv(env = process.env) {
  const token = env.TELEGRAM_BOT_TOKEN;
  const webAppBaseUrl = env.WEBAPP_URL;
  if (!token || !webAppBaseUrl) return null;
  const bot = new TelegramBot({
    token,
    webAppBaseUrl,
    botUsername: env.BOT_USERNAME || null,
  });
  bot.start().catch((err) => console.error('Telegram bot ishga tushmadi:', err.message));
  return bot;
}

# 4 talik

36 kartali «4 talik» o'yinining to'liq ishlaydigan veb-ilovasi. Interfeys o'zbekcha, vertikal telefon ekraniga (360px dan) moslangan.

- **Online:** Node.js + Socket.IO, xona kodi va taklif havolasi, 2 kishi (1 ga 1) yoki 4 kishi (2 ga 2, sheriklar qarama-qarshi).
- **Tez o'yin:** navbatga kirsangiz, 4 kishi yig'ilsa bitta xona ochilib o'yin avtomatik boshlanadi, keyingi 4 kishi yana alohida xonaga tushadi.
- **Telegram:** Mini App sifatida ochiladi, nikname Telegramdan avtomatik olinadi, referal havola orqali sherik chaqiriladi. Bot: `/start`, `/play`, `/invite`, `/rules`.
- **Lokal:** bitta telefonda navbatma-navbat, navbat almashganda kartalar yashiriladi. Har bir o'rinni odam yoki kompyuter egallashi mumkin.
- **Kompyuterga qarshi:** yetishmagan 1, 2 yoki 3 o'yinchining o'rnini kompyuter egallaydi (online xonada ham bo'sh o'rinlarga kompyuter qo'shish mumkin). Uch qiyinlik: Oson, O'rta, Kuchli.
- **Server yagona haqiqat manbai:** aralashtirish, navbat, urish va hisob serverda tekshiriladi. Mijozga boshqalarning kartasi yuborilmaydi; ko'zir kartasi o'yin payti o'rtada ochiq turadi va eng oxirida olinadi.
- **Qayta ulanish:** uzilgan o'yinchi 60 soniya ichida token orqali o'z o'rniga qaytadi; muddat o'tsa o'rin bo'shaydi va taklif havolasi bilan yangi o'yinchi kirishi mumkin.

## Loyiha tuzilishi

```text
src/game.js        O'yin mantig'i (interfeysdan alohida, sof modul)
src/bot.js         Kompyuter o'yinchisi: barcha yurishlar + ehtimollar hisobi
src/server.js      HTTP + Socket.IO server, xonalar, tez o'yin navbati, qayta ulanish
src/telegram.js    Telegram bot: /start, /play, referal, Mini App tugmalari
public/index.html  Sahifa skeleti
public/styles.css  Mobil interfeys va animatsiyalar
public/app.js      Mijoz: online + lokal rejim
test/game.test.js  Qoidalar testlari
test/server.test.js Online oqim testlari
test/bot.test.js   Kompyuter o'yinchisi testlari
scripts/build-single.mjs  Bitta faylli (serversiz) versiyani yig'adi
```

O'yin mantig'i bitta modulda: server ham, lokal rejim ham shu `src/game.js` dan foydalanadi, shuning uchun qoidalar ikki joyda farq qilmaydi.

## Kompyuter qanday o'ynaydi

Bot faqat o'ziga ko'rinadigan ma'lumotdan foydalanadi: o'z qo'li, stoldagi kartalar, ochilgan ko'zir, hisob va o'zi eslab qolgan o'ynalgan kartalar. Sizning kartalaringizni ko'rmaydi.

Har yurishda u barcha qonuniy variantlarni sanab chiqadi, ko'rinmagan kartalarni (raqib qo'llari + kaloda) tasodifiy taqsimlab ko'p marta simulyatsiya qiladi (Kuchli rejimda 520 ta), o'rtada ochiq turgan ko'zir kartasini ham hisobga oladi. Har bir yurish uchun qo'lni yutish ehtimoli va kutilgan ochko farqi hisoblanadi; interfeysda kompyuterning shu hisobi ko'rinib turadi.

## Bitta faylli versiya (brauzerda, serversiz)

Kompyuterga qarshi va lokal rejim bitta HTML faylga yig'iladi — ochish kifoya:

```bash
npm run build:single   # dist/4-talik.html yaratiladi
```

## Ishga tushirish (lokal)

Talab: Node.js 20 yoki undan yuqori.

```bash
npm install
npm start
```

Brauzerda oching: <http://localhost:3000>

Boshqa port kerak bo'lsa:

```bash
PORT=8080 npm start
```

Xuddi shu Wi-Fi dagi telefondan kirish uchun kompyuterning lokal IP manzilini oching, masalan `http://192.168.1.10:3000` (server `0.0.0.0` da tinglaydi).

## Testlar

```bash
npm test
```

Testlar qamrab oladi: koloda va 120 ochko, urish misollari, rang tanlash, aniq sonli pas, sherikni urish, hammasini ura olmasa pas bo'lishi, karta olish tartibi, to'rtta ko'zir (tarqatishda, karta olgandan keyin, bir nechta o'yinchida), ko'zir kartasining o'rtada ochiq turishi va eng oxirida olinishi, kaloda tugaganda o'yinning davom etishi, durang zanjiri, 12 ketishga yetish, 2 va 4 kishilik to'liq o'yin simulyatsiyasi, online xona/maxfiylik/qayta ulanish.

## Telegram botga ulash

1. Telegramda **@BotFather** ga yozing: `/newbot`, bot nomi va username tanlang. BotFather token beradi.
2. O'yinni HTTPS manzilga joylang (pastdagi Render/Railway yo'riqnomasi).
3. Server muhit o'zgaruvchilariga yozing:
   - `TELEGRAM_BOT_TOKEN` — BotFather bergan token (hech kimga yubormang).
   - `WEBAPP_URL` — o'yin manzili, masalan `https://tort-talik.onrender.com`.
   - `BOT_USERNAME` — ixtiyoriy, masalan `tort_talik_bot`.
4. Serverni qayta ishga tushiring — bot o'zi ishga tushadi. BotFather da `/setmenubutton` orqali menyu tugmasiga ham shu `WEBAPP_URL` ni qo'ysangiz, o'yin bot ichidan bir bosishda ochiladi.

O'yinchilar botga `/start` yozadi, nikname Telegramdan olinadi. «Tez o'yin — 4 kishi» tugmasi navbatga qo'yadi; «Sherik chaqirish» referal havolani ulashadi, do'st shu havola bilan kirsa referal hisoblanadi.

## Internetga joylash

Ilova bitta Node.js jarayoni sifatida ishlaydi va `PORT` muhit o'zgaruvchisini o'qiydi. Xonalar xotirada saqlanadi, shuning uchun **bitta instance** bilan ishga tushiring (server qayta ishga tushsa, ochiq xonalar yopiladi).

### Render

1. Loyihani GitHub ga yuklang.
2. Render da **New → Web Service**, repozitoriyni tanlang.
3. Sozlamalar: Build Command — `npm install`, Start Command — `npm start`, Instance — 1.
4. Deploy tugagach berilgan `https://...onrender.com` havolani oching va do'stlarga xona havolasini yuboring.

### Railway

1. **New Project → Deploy from GitHub repo** ni tanlang.
2. Railway `package.json` dagi `start` skriptini o'zi topadi. Domen uchun **Settings → Networking → Generate Domain** ni bosing.

### Fly.io

```bash
fly launch --no-deploy   # ilova nomi va mintaqani tanlang
fly deploy
```

Loyihadagi `Dockerfile` avtomatik ishlatiladi. `fly.toml` da bitta mashina qoldiring:

```toml
[http_service]
  internal_port = 3000
  force_https = true
```

### O'z serveringiz (VPS, Docker bilan)

```bash
docker build -t tort-talik .
docker run -d --name tort-talik --restart unless-stopped -p 3000:3000 tort-talik
```

Keyin domen uchun nginx/Caddy orqali `localhost:3000` ga reverse-proxy qiling. WebSocket (Socket.IO) o'tishi uchun nginx da quyidagilar bo'lsin:

```nginx
location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
}
```

HTTPS ni Caddy yoki certbot bilan yoqing — taklif havolalari va nusxa olish tugmasi HTTPS da eng yaxshi ishlaydi.

Sog'liq tekshiruvi: `GET /healthz` → `{"ok":true,"rooms":N}`.

## Qoidalar bo'yicha aniqlashtirilgan joylar

- Yopiq ko'zir eng oxirgi karta sifatida olinayotgan paytda hammaga ochib ko'rsatiladi, keyin olgan o'yinchining qo'liga o'tadi va o'yin shu ko'zir bilan davom etadi.
- Urish majburiy emas, sherikni ham urish mumkin. Pas qilganda o'yinchi o'zi tanlagan kartalarini beradi, lekin soni aniq teng bo'ladi: 2 ta yurilsa 2 ta, 3 ta yurilsa 3 ta.
- Urish yoki pas — ikkitadan biri: yurilgan 1, 2, 3 yoki 4 kartaning hammasini ursa urish, hammasini ura olmasa pas bo'ladi va oldingi yutuvchi qoladi. Masalan, 6♣ A♥ ni faqat Chilli ko'zir bo'lganda uradi.
- Karta olish yutgan o'yinchidan boshlab bittadan soat strelkasi bo'yicha, 4 taga to'lguncha; qo'llar 4 tadan oshmaydi.
- Bir nechta o'yinchida to'rtta ko'zir bo'lsa, navbat tartibida birinchi uchragani avtomatik yuradi, qolganlari kattaroq ko'zirlar bilan urib olishi mumkin.
- Kaloda tugashiga yaqin qo'llardagi karta soni teng bo'lmasa ham o'yin davom etadi: oddiy yurish eng kam kartali o'yinchining sonidan oshmaydi, shuning uchun javob soni teng qoladi; kartasi tugagan o'yinchi shu qo'lda qatnashmaydi.
- 1-o'yinchi rangni kartalarini ham, ko'zirni ham ko'rmasdan tanlaydi.
- Durangdan keyingi jarima: bir durangda 4/6/12, ikki durangda 6/12/12, uch va undan ko'pda 12/12/12.

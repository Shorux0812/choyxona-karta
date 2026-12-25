// Bitta faylli versiya: kompyuterga qarshi va lokal rejim bitta HTML ichida.
// Brauzerda ochish kifoya — server kerak emas. Online rejim to'liq
// versiyada (Node.js + Socket.IO) qoladi.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const [css, game, bot, app] = await Promise.all([
  readFile(path.join(root, 'public/styles.css'), 'utf8'),
  readFile(path.join(root, 'src/game.js'), 'utf8'),
  readFile(path.join(root, 'src/bot.js'), 'utf8'),
  readFile(path.join(root, 'public/app.js'), 'utf8'),
]);

const stripExports = (code) => code.replace(/^export\s+/gm, '');
const stripImports = (code) => code.replace(/^import[\s\S]*?from\s+'[^']+';\s*$/gm, '');

const bundle = [
  stripExports(game),
  stripExports(stripImports(bot)),
  stripImports(app),
].join('\n').replaceAll('</script', '<\\/script');

const html = `<!doctype html>
<html lang="uz">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="theme-color" content="#0b5d3b">
  <title>4 talik — kompyuterga qarshi</title>
  <link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'%3E%3Crect x='8' y='8' width='84' height='84' rx='18' fill='%230b5d3b'/%3E%3Ctext x='50' y='68' font-size='52' text-anchor='middle' fill='%23f5c542' font-family='Georgia'%3E4%3C/text%3E%3C/svg%3E">
  <style>${css}</style>
</head>
<body>
  <main id="app" aria-live="polite"></main>
  <div id="overlay"></div>
  <div id="toast" role="status"></div>
  <script>globalThis.__TORT_TALIK_SINGLE__ = true;</script>
  <script type="module">
${bundle}
  </script>
</body>
</html>
`;

await mkdir(path.join(root, 'dist'), { recursive: true });
const out = path.join(root, 'dist/4-talik.html');
await writeFile(out, html);
console.log(`Yaratildi: ${out} (${Math.round(html.length / 1024)} KB)`);

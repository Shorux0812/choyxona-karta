import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseStartParam,
  nicknameOf,
  referralLink,
  startMessage,
} from '../src/telegram.js';

test('telegram: start parametrlari (referal, xona, tez o\'yin)', () => {
  assert.deepEqual(parseStartParam('ref_tg123'), { type: 'ref', ref: 'tg123' });
  assert.deepEqual(parseStartParam('room_abc123'), { type: 'room', code: 'ABC123' });
  assert.deepEqual(parseStartParam('queue4'), { type: 'queue', playerCount: 4 });
  assert.deepEqual(parseStartParam(''), { type: 'none' });
});

test('telegram: nikname va referal havola', () => {
  assert.equal(nicknameOf({ username: 'shohrux', first_name: 'Shohrux' }), '@shohrux');
  assert.equal(nicknameOf({ first_name: 'Shohrux', last_name: 'T' }), 'Shohrux T');
  assert.equal(referralLink('tort_talik_bot', 123), 'https://t.me/tort_talik_bot?start=ref_tg123');
});

test('telegram: /start xabari tugmalari (tez o\'yin, sherik chaqirish)', () => {
  const { text, reply_markup, refLink } = startMessage(
    { id: 123, username: 'shohrux' },
    '',
    { webAppBaseUrl: 'https://example.com/', botUsername: 'tort_talik_bot' },
  );
  assert.match(text, /@shohrux/);
  const buttons = reply_markup.inline_keyboard.flat();
  assert.ok(buttons.some((b) => b.web_app?.url.includes('startapp=queue4')));
  assert.ok(buttons.some((b) => b.url?.includes('t.me/share/url')));
  assert.equal(refLink, 'https://t.me/tort_talik_bot?start=ref_tg123');

  const roomMsg = startMessage(
    { id: 5, first_name: 'Ali' },
    'room_xyz789',
    { webAppBaseUrl: 'https://example.com/', botUsername: 'tort_talik_bot' },
  );
  assert.match(roomMsg.text, /XYZ789/);
  assert.ok(roomMsg.reply_markup.inline_keyboard.flat()
    .some((b) => b.web_app?.url.includes('startapp=room_XYZ789')));
});

// Подсказка «поверни телефон»: только тач-устройство в портрете.
// Регрессия: десктоп в узком окне / с DevTools не должен её видеть.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shouldShowRotateHint } from '../js/mobile.js';

test('десктоп, обычное окно — подсказки нет', () => {
  assert.equal(shouldShowRotateHint(false, false), false);
});

test('десктоп, узкое окно или открытый DevTools — подсказки нет', () => {
  assert.equal(shouldShowRotateHint(false, true), false);
});

test('телефон в портретной ориентации — подсказка есть', () => {
  assert.equal(shouldShowRotateHint(true, true), true);
});

test('телефон в ландшафтной ориентации — подсказки нет', () => {
  assert.equal(shouldShowRotateHint(true, false), false);
});

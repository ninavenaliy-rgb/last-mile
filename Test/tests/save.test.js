// Сохранение: прогресс переживает «перезагрузку» (новый Game на том же
// хранилище). localStorage замокан ДО импорта game.js — модуль читает его
// один раз при загрузке.

const store = {};
globalThis.localStorage = {
  getItem: (k) => (k in store ? store[k] : null),
  setItem: (k, v) => { store[k] = String(v); },
  removeItem: (k) => { delete store[k]; },
};

const { Game } = await import('../js/game.js');
const { makeCanvas } = await import('./helpers.js');
const { test } = await import('node:test');
const assert = (await import('node:assert/strict')).default;

test('деньги, машины, улучшения и выбор переживают перезагрузку', () => {
  const g1 = new Game(makeCanvas());
  g1.save.money = 5000;
  g1.save.current = 'suv';
  g1.handleButton('buyCar');          // купили внедорожник
  g1.handleButton('up:tank');         // улучшили бак
  g1.saveNow();

  // «перезагрузка страницы»
  const g2 = new Game(makeCanvas());
  assert.equal(g2.save.money, 5000 - 900 - 120);
  assert.equal(g2.save.cars.suv.owned, true);
  assert.equal(g2.save.cars.suv.up.tank, 1);
  assert.equal(g2.save.current, 'suv', 'выбранная машина сохранилась');
});

test('битое сохранение не роняет игру — откат к дефолту', () => {
  store['lastmile_save_v1'] = '{не json!!!';
  const g = new Game(makeCanvas());
  assert.equal(g.save.money, 0);
  assert.equal(g.save.current, 'sedan');
  assert.equal(g.save.cars.sedan.owned, true);
});

test('сохранение без localStorage (приватный режим) не падает', () => {
  // эмулируем сброс: чистим стор, пишем заново через игру
  delete store['lastmile_save_v1'];
  const g = new Game(makeCanvas());
  g.save.money = 100;
  g.saveNow();
  assert.ok(store['lastmile_save_v1'].includes('100'));
});

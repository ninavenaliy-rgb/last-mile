// Безопасность экономики: заезд на некупленной машине невозможен
// (регрессия на баг, найденный при ревью: серая кнопка «Старт» кликалась).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../js/game.js';
import { makeCanvas } from './helpers.js';

test('старт на некупленной машине не запускает заезд (handleButton)', () => {
  const g = new Game(makeCanvas());
  for (const id of ['suv', 'buggy', 'tank']) {
    g.save.current = id;
    g.handleButton('start');
    assert.equal(g.scene, 'garage', `${id}: заезд не должен начаться`);
  }
});

test('старт на некупленной машине не работает и кликом по кнопке', () => {
  const g = new Game(makeCanvas());
  g.save.current = 'tank';
  // рендер нужен, чтобы кнопки появились; используем стаб-контекст
  const gradient = { addColorStop() {} };
  g.ctx = new Proxy({}, {
    get(t, p) {
      if (p === 'createLinearGradient' || p === 'createRadialGradient') return () => gradient;
      return t[p] ??= () => {};
    },
    set() { return true; },
  });
  g.render();
  const btn = g.buttons.find((b) => b.id === 'start');
  g.click(btn.x + btn.w / 2, btn.y + btn.h / 2);
  assert.equal(g.scene, 'garage');
});

test('старт на купленной машине работает', () => {
  const g = new Game(makeCanvas());
  g.handleButton('start'); // седан куплен по умолчанию
  assert.equal(g.scene, 'run');
});

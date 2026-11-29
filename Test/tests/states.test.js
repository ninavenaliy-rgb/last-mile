// Игровые состояния: топливо, выкатывание, конец заезда, награда один раз,
// страховка от переворота.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../js/game.js';
import { makeCanvas } from './helpers.js';

const DT = 1 / 60;

function runSeconds(g, seconds, keys = {}) {
  for (let t = 0; t < seconds; t += DT) g.update(DT, keys);
}

test('топливо не тратится без газа', () => {
  const g = new Game(makeCanvas());
  g.startRun();
  runSeconds(g, 2, {});
  assert.equal(g.fuel, g.car.fuelMax);
});

test('топливо тратится при газе', () => {
  const g = new Game(makeCanvas());
  g.startRun();
  runSeconds(g, 2, { ArrowRight: true });
  assert.ok(g.fuel < g.car.fuelMax);
});

test('конец топлива → выкатывание → конец заезда', () => {
  const g = new Game(makeCanvas());
  g.startRun();
  g.chaseX = -1e6; // убираем погоню, чтобы не мешала
  g.fuel = 0.05;   // почти пустой бак
  runSeconds(g, 1, { ArrowRight: true });
  assert.equal(g.state, 'coast', 'после конца топлива — выкатывание');
  runSeconds(g, 3.2, { ArrowRight: true });
  assert.equal(g.state, 'done', 'через 3 секунды — заезд завершён');
});

test('награда начисляется ровно один раз', () => {
  const g = new Game(makeCanvas());
  g.startRun();
  g.chaseX = -1e6;
  runSeconds(g, 3, { ArrowRight: true }); // сначала едем — есть дистанция и зомби
  g.fuel = 0.05;                          // затем топливо кончается
  runSeconds(g, 5, { ArrowRight: true });
  assert.equal(g.state, 'done');
  const moneyAfterDone = g.save.money;
  assert.ok(g.lastReward.total > 0, 'награда должна быть ненулевой');
  runSeconds(g, 2); // дальнейшие кадры не должны менять баланс
  assert.equal(g.save.money, moneyAfterDone);
});

test('страховка от переворота срабатывает через 2 секунды', () => {
  const g = new Game(makeCanvas());
  g.startRun();
  g.chaseX = -1e6;
  g.car.angle = Math.PI; // вверх дном
  g.car.vx = 0;
  g.car.vy = 0;
  runSeconds(g, 1.5);
  assert.equal(g.flipWarn, false, 'раньше 2с подсказки нет');
  runSeconds(g, 1);
  assert.equal(g.flipWarn, true, 'после 2с — подсказка о рестарте');
});

test('финиш засчитывается при пересечении флага', () => {
  const g = new Game(makeCanvas());
  g.startRun();
  g.car.x = 7901;
  g.update(DT, {});
  assert.equal(g.state, 'win');
  assert.ok(g.lastReward.total > 0);
});

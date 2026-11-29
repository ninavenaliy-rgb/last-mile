// Экономика: формула награды, цены, покупки улучшений и машин.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../js/game.js';
import { UPGRADES } from '../js/car.js';
import { makeCanvas } from './helpers.js';

test('формула награды: дистанция/10 + 5 за зомби + 10 за препятствие', () => {
  const g = new Game(makeCanvas());
  g.startRun();
  g.car.x = 80 + 5000; // 5000px → 500 денег
  g.zombiesKilled = 3;  // 15
  g.propsSmashed = 2;   // 20
  const before = g.save.money;
  g.finishRun();
  assert.deepEqual(g.lastReward, { distMoney: 500, zombieMoney: 15, propMoney: 20, total: 535 });
  assert.equal(g.save.money, before + 535);
});

test('цены улучшений растут с уровнем', () => {
  for (const u of Object.values(UPGRADES)) {
    assert.equal(u.prices.length, 2);
    assert.ok(u.prices[1] > u.prices[0], u.name);
  }
});

test('покупка улучшения списывает деньги и поднимает уровень', () => {
  const g = new Game(makeCanvas());
  g.save.money = 1000;
  g.handleButton('up:tank');
  assert.equal(g.save.cars.sedan.up.tank, 1);
  assert.equal(g.save.money, 1000 - UPGRADES.tank.prices[0]);
});

test('при нехватке денег покупка отклоняется', () => {
  const g = new Game(makeCanvas());
  g.save.money = 10;
  g.handleButton('up:engine');
  assert.equal(g.save.cars.sedan.up.engine, 0);
  assert.equal(g.save.money, 10);
});

test('выше 2-го уровня улучшение не покупается', () => {
  const g = new Game(makeCanvas());
  g.save.money = 100000;
  g.handleButton('up:wheels');
  g.handleButton('up:wheels');
  g.handleButton('up:wheels'); // лишний клик
  assert.equal(g.save.cars.sedan.up.wheels, 2);
});

test('покупка машины ставит owned и списывает цену', () => {
  const g = new Game(makeCanvas());
  g.save.money = 900;
  g.save.current = 'suv';
  g.handleButton('buyCar');
  assert.equal(g.save.cars.suv.owned, true);
  assert.equal(g.save.money, 0);
});

test('покупка машины без денег отклоняется', () => {
  const g = new Game(makeCanvas());
  g.save.money = 100;
  g.save.current = 'tank';
  g.handleButton('buyCar');
  assert.equal(g.save.cars.tank.owned, false);
  assert.equal(g.save.money, 100);
});

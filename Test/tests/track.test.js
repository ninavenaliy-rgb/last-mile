// Трасса: валидность захардкоженных данных.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TRACK, ZOMBIES, PROPS, BLOCKS, heightAt, slopeAt } from '../js/track.js';

test('финиш существует и находится внутри трассы', () => {
  assert.ok(TRACK.finishX > 0);
  assert.ok(TRACK.finishX < TRACK.length);
  assert.ok(Number.isFinite(heightAt(TRACK.finishX)));
});

test('точки трассы строго упорядочены по x', () => {
  const pts = TRACK.points;
  for (let i = 1; i < pts.length; i++) {
    assert.ok(pts[i][0] > pts[i - 1][0], `точка ${i}: x=${pts[i][0]} <= ${pts[i - 1][0]}`);
  }
});

test('heightAt/slopeAt конечны на всей трассе', () => {
  for (let x = 0; x <= TRACK.length; x += 100) {
    assert.ok(Number.isFinite(heightAt(x)), `heightAt(${x})`);
    assert.ok(Number.isFinite(slopeAt(x)), `slopeAt(${x})`);
  }
});

test('зомби и препятствия в пределах трассы', () => {
  for (const z of ZOMBIES) {
    assert.ok(z.x > 0 && z.x < TRACK.finishX, `зомби x=${z.x}`);
  }
  for (const p of PROPS) {
    assert.ok(p.x > 0 && p.x < TRACK.finishX, `препятствие x=${p.x}`);
    assert.ok(p.type === 'crate' || p.type === 'barrel', `тип ${p.type}`);
  }
  for (const b of BLOCKS) {
    assert.ok(b.x > 0 && b.x < TRACK.finishX, `блок x=${b.x}`);
  }
});

test('нет наложений препятствий (регрессия: ящик и блок на x=4400)', () => {
  const xs = [...PROPS.map((p) => p.x), ...BLOCKS.map((b) => b.x)];
  for (let i = 0; i < xs.length; i++) {
    for (let j = i + 1; j < xs.length; j++) {
      assert.ok(Math.abs(xs[i] - xs[j]) > 30, `наложение: x=${xs[i]} и x=${xs[j]}`);
    }
  }
});

test('зомби заданы корректно (walk >= 0)', () => {
  assert.ok(ZOMBIES.length >= 25, 'зомби должно быть достаточно много');
  for (const z of ZOMBIES) assert.ok(z.walk >= 0);
});

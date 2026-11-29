// Точка входа: canvas, ввод (клавиатура + мышь + тач), игровой цикл
// с фиксированным шагом физики. Логическое разрешение фиксированное,
// на экран подгоняется с сохранением пропорций (letterbox).

import { Game } from './game.js';
import { shouldShowRotateHint } from './mobile.js';

const canvas = document.getElementById('game');
const game = new Game(canvas);

const LOGICAL_W = 1280;
const LOGICAL_H = 720;

const keys = {};

addEventListener('keydown', (e) => {
  if (e.key.startsWith('Arrow')) e.preventDefault();
  keys[e.key] = true;
  if (e.key === 'r' || e.key === 'R' || e.key === 'к' || e.key === 'К') game.retry();
  if (e.key === 'Enter') game.confirm();
  if (e.key === ' ') { e.preventDefault(); game.fire(); }
  if (e.key === 'Escape') game.scene = 'garage';
});
addEventListener('keyup', (e) => {
  keys[e.key] = false;
});

// сброс клавиш и тач-кнопок при потере фокуса — иначе газ «залипает»
addEventListener('blur', () => {
  for (const k of Object.keys(keys)) keys[k] = false;
  game.clearTouch();
});

// канвас масштабируется через CSS — экранные координаты переводим в логические
function toCanvas(cx, cy) {
  const r = canvas.getBoundingClientRect();
  return {
    x: (cx - r.left) * (canvas.width / r.width),
    y: (cy - r.top) * (canvas.height / r.height),
  };
}

canvas.addEventListener('click', (e) => {
  const p = toCanvas(e.clientX, e.clientY);
  game.click(p.x, p.y);
});

// тач: мультитач — каждый палец держит свою кнопку (газ + наклон одновременно);
// тап вне hold-кнопок работает как клик (гараж, результат, «ОГОНЬ»)
const activeTouches = new Map(); // identifier → id hold-кнопки

canvas.addEventListener('touchstart', (e) => {
  e.preventDefault(); // страница не скроллится и не зумится
  for (const t of e.changedTouches) {
    const p = toCanvas(t.clientX, t.clientY);
    const hold = game.pressTouchButton(p.x, p.y);
    if (hold) activeTouches.set(t.identifier, hold);
    else game.click(p.x, p.y);
  }
}, { passive: false });

canvas.addEventListener('touchmove', (e) => {
  e.preventDefault();
}, { passive: false });

const endTouch = (e) => {
  e.preventDefault();
  for (const t of e.changedTouches) {
    const id = activeTouches.get(t.identifier);
    if (id) {
      game.releaseTouchButton(id);
      activeTouches.delete(t.identifier);
    }
  }
};
canvas.addEventListener('touchend', endTouch, { passive: false });
canvas.addEventListener('touchcancel', endTouch, { passive: false });

function resize() {
  canvas.width = LOGICAL_W;
  canvas.height = LOGICAL_H;
  const scale = Math.min(innerWidth / LOGICAL_W, innerHeight / LOGICAL_H);
  canvas.style.width = `${Math.floor(LOGICAL_W * scale)}px`;
  canvas.style.height = `${Math.floor(LOGICAL_H * scale)}px`;
  // подсказка «поверни телефон»: только тач-устройство + портретная ориентация
  const isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
  const isPortrait = matchMedia('(orientation: portrait)').matches;
  game.portrait = shouldShowRotateHint(isTouch, isPortrait);
}
addEventListener('resize', resize);
addEventListener('orientationchange', resize);
resize();

const DT = 1 / 60;
let last = performance.now();
let acc = 0;

function frame(now) {
  acc += Math.min(0.1, (now - last) / 1000);
  last = now;
  while (acc >= DT) {
    game.update(DT, keys);
    acc -= DT;
  }
  game.render();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

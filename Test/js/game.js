// Игровое состояние: гараж / заезд / результат, экономика, сохранения,
// зомби, погоня, препятствия, частицы, камера, рендер. Дневная силуэтная палитра.

import { Car, CAR_TYPES, UPGRADES } from './car.js';
import { TRACK, ZOMBIES, PROPS, BLOCKS, SIZES, heightAt } from './track.js';

const PX_PER_M = 50;
const FUEL_DRAIN = 7.5;  // в секунду при газе
const COAST_TIME = 3;    // секунды выкатывания после конца топлива
const START_X = 80;

const ZOMBIE_SLOW = 0.95; // множитель скорости при наезде на зомби
const PROP_SLOW = 0.92;   // при разрушении ящика/бочки
const BLOCK_SLOW = 0.65;  // при ударе о бетонный блок

const CHASE_OFFSET = 300; // стартовый отступ погони
const CHASE_BASE = 150;   // стартовая скорость толпы, px/s
const CHASE_RAMP = 16;    // ускорение толпы, px/s за секунду
const CHASE_MAX = 520;

const MONEY_PER_PX = 0.1;   // дистанция/10
const MONEY_PER_ZOMBIE = 5;
const MONEY_PER_PROP = 10;

const CANNON_CD = 1.5;    // перезарядка пушки танка, сек
const CANNON_RANGE = 700; // максимальная дальность снаряда

const CAR_ORDER = ['sedan', 'suv', 'buggy', 'tank'];
const SAVE_KEY = 'lastmile_save_v1';

const PARTICLE_CAP = 500;

const SILHOUETTE = '#2b2118'; // основной цвет силуэтов (тёмно-коричневый)
const TEXT_DARK = '#2b2118';

const storage = typeof localStorage !== 'undefined' ? localStorage : null;

function hash(n) {
  const s = Math.sin(n * 127.1) * 43758.5453;
  return s - Math.floor(s);
}

export class Game {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.save = this.loadSave();
    this.scene = 'garage'; // garage | run
    this.state = 'run';
    this.buttons = [];
    this.time = 0;
    this.particles = [];
    this.shake = 0;
    this.camX = 0;
    this.camY = 0;
    this.lastReward = null;
    this.touch = { gas: false, brake: false, tiltUp: false, tiltDown: false };
    this.touchButtons = [];
    this.portrait = false;
    this.startRun();
    this.scene = 'garage';
  }

  // --- сохранение ---

  defaultSave() {
    const cars = {};
    for (const id of CAR_ORDER) {
      cars[id] = { owned: id === 'sedan', up: { tank: 0, engine: 0, wheels: 0 } };
    }
    return { money: 0, current: 'sedan', cars };
  }

  loadSave() {
    if (!storage) return this.defaultSave();
    try {
      const raw = storage.getItem(SAVE_KEY);
      if (!raw) return this.defaultSave();
      const data = JSON.parse(raw);
      const def = this.defaultSave();
      const save = { money: Math.max(0, data.money | 0), current: def.current, cars: def.cars };
      if (CAR_TYPES[data.current]) save.current = data.current;
      for (const id of CAR_ORDER) {
        if (data.cars && data.cars[id]) {
          save.cars[id].owned = !!data.cars[id].owned;
          for (const k of Object.keys(UPGRADES)) {
            const lvl = data.cars[id].up ? data.cars[id].up[k] | 0 : 0;
            save.cars[id].up[k] = Math.max(0, Math.min(2, lvl));
          }
        }
      }
      if (!save.cars[save.current].owned) save.current = 'sedan';
      return save;
    } catch {
      return this.defaultSave();
    }
  }

  saveNow() {
    if (!storage) return;
    try {
      storage.setItem(SAVE_KEY, JSON.stringify(this.save));
    } catch { /* хранилище недоступно — играем без сохранения */ }
  }

  // уровень внешнего вида: 2-й открывается при сумме улучшений >= 3
  visualLevel(carId) {
    const up = this.save.cars[carId].up;
    return up.tank + up.engine + up.wheels >= 3 ? 2 : 1;
  }

  // --- заезд ---

  startRun() {
    const id = this.save.current;
    this.car = new Car(START_X, heightAt(START_X) + 70, id, this.save.cars[id].up);
    this.fuel = this.car.fuelMax;
    this.distance = 0;
    this.state = 'run'; // run | coast | done | win | caught
    this.coastTimer = COAST_TIME;
    this.camX = 0;
    this.camY = this.car.y;
    this.time = 0;

    this.zombies = ZOMBIES.map((z, i) => ({
      x: z.x, walk: z.walk, alive: true, phase: hash(i) * Math.PI * 2,
    }));
    this.props = PROPS.map((p) => ({ ...p, alive: true }));
    this.blocks = BLOCKS.map((b) => ({ ...b, cooldown: 0, alive: true }));
    this.zombiesKilled = 0;
    this.propsSmashed = 0;

    this.chaseX = START_X - CHASE_OFFSET;
    this.chaseSpeed = CHASE_BASE;

    this.particles = [];
    this.shake = 0;
    this.wheelSpin = 0;

    this.flipTimer = 0;
    this.flipWarn = false;
    this.lastReward = null;

    this.bloodStains = [];   // пятна крови на трассе
    this.screenSplats = [];  // брызги на экране камеры
    this.fuelShown = this.car.fuelMax; // плавная полоса топлива

    this.projectiles = [];   // снаряды пушки
    this.explosions = [];    // взрывы
    this.cannonCd = 0;       // перезарядка
    this.recoil = 0;         // отдача дула

    this.touch = { gas: false, brake: false, tiltUp: false, tiltDown: false };

    this.scene = 'run';
  }

  finishRun() {
    const distPx = Math.max(0, this.car.x - START_X);
    const distMoney = Math.floor(distPx * MONEY_PER_PX);
    const zombieMoney = this.zombiesKilled * MONEY_PER_ZOMBIE;
    const propMoney = this.propsSmashed * MONEY_PER_PROP;
    this.lastReward = {
      distMoney, zombieMoney, propMoney,
      total: distMoney + zombieMoney + propMoney,
    };
    this.save.money += this.lastReward.total;
    this.saveNow();
  }

  // --- ввод ---

  confirm() {
    if (this.scene === 'garage') this.startRun();
    else if (this.state !== 'run' && this.state !== 'coast') this.scene = 'garage';
  }

  retry() {
    if (this.scene === 'run') this.startRun();
  }

  click(cx, cy) {
    for (const b of this.buttons) {
      if (cx >= b.x && cx <= b.x + b.w && cy >= b.y && cy <= b.y + b.h) {
        this.handleButton(b.id);
        return;
      }
    }
  }

  // экранные hold-кнопки (газ/тормоз/наклон): зажал — работает, отпустил — нет.
  // Возвращает id кнопки, если палец попал на неё, иначе null (тогда это тап).
  pressTouchButton(x, y) {
    if (this.scene !== 'run') return null;
    for (const b of this.touchButtons) {
      if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) {
        this.touch[b.id] = true;
        return b.id;
      }
    }
    return null;
  }

  releaseTouchButton(id) {
    if (id in this.touch) this.touch[id] = false;
  }

  clearTouch() {
    for (const k of Object.keys(this.touch)) this.touch[k] = false;
  }

  handleButton(id) {
    if (id === 'fire') { this.fire(); return; }
    if (id === 'start') {
      if (this.save.cars[this.save.current].owned) this.startRun();
      return;
    }
    if (id === 'toGarage') { this.scene = 'garage'; return; }
    if (id === 'prevCar' || id === 'nextCar') {
      let i = CAR_ORDER.indexOf(this.save.current);
      i = (i + (id === 'nextCar' ? 1 : CAR_ORDER.length - 1)) % CAR_ORDER.length;
      this.save.current = CAR_ORDER[i];
      this.saveNow(); // выбор машины переживает перезагрузку
      return;
    }
    if (id === 'buyCar') {
      const t = CAR_TYPES[this.save.current];
      const c = this.save.cars[this.save.current];
      if (!c.owned && this.save.money >= t.price) {
        this.save.money -= t.price;
        c.owned = true;
        this.saveNow();
      }
      return;
    }
    if (id.startsWith('up:')) {
      const key = id.slice(3);
      const c = this.save.cars[this.save.current];
      const lvl = c.up[key];
      if (lvl < 2) {
        const price = UPGRADES[key].prices[lvl];
        if (this.save.money >= price) {
          this.save.money -= price;
          c.up[key] = lvl + 1;
          this.saveNow();
        }
      }
    }
  }

  // --- обновление ---

  update(dt, keys) {
    if (this.scene === 'garage') {
      this.time += dt;
      return;
    }
    if (this.state === 'caught') return; // толпа накрыла — стоп кадр

    const running = this.state === 'run' || this.state === 'coast';
    const gas = !!keys['ArrowRight'] || this.touch.gas;
    const brake = !!keys['ArrowLeft'] || this.touch.brake;
    const throttle = running && this.state === 'run' && this.fuel > 0 && gas;

    if (throttle) this.fuel = Math.max(0, this.fuel - FUEL_DRAIN * dt);
    if (this.fuel === 0 && this.state === 'run') this.state = 'coast';

    this.car.update(dt, {
      throttle,
      brake,
      tiltUp: !!keys['ArrowUp'] || this.touch.tiltUp,
      tiltDown: !!keys['ArrowDown'] || this.touch.tiltDown,
    });
    this.time += dt;
    this.wheelSpin += (this.car.vx / this.car.wheelRadius) * dt;

    this.distance = Math.max(this.distance, (this.car.x - START_X) / PX_PER_M);

    if (this.car.x >= TRACK.finishX && this.state !== 'win') {
      this.state = 'win';
      this.finishRun();
    }
    if (this.state === 'coast') {
      this.coastTimer -= dt;
      if (this.coastTimer <= 0) {
        this.state = 'done';
        this.finishRun();
      }
    }

    // страховка от переворота: вверх дном и почти не движется 2 секунды
    if (running) {
      const upsideDown = Math.cos(this.car.angle) < -0.3;
      const stuck = Math.abs(this.car.vx) + Math.abs(this.car.vy) < 60;
      if (upsideDown && stuck) {
        this.flipTimer += dt;
        if (this.flipTimer >= 2) this.flipWarn = true;
      } else {
        this.flipTimer = 0;
        this.flipWarn = false;
      }
    }

    if (running) {
      this.updateZombies(dt);
      this.updateCollisions(dt, throttle);
      this.updateChase(dt);
      this.updateProjectiles(dt);
      this.updateEmitters(throttle, brake);
    }
    this.updateParticles(dt);
    this.cannonCd = Math.max(0, this.cannonCd - dt);
    this.recoil *= 1 - Math.min(1, 8 * dt);
    for (let i = this.explosions.length - 1; i >= 0; i--) {
      this.explosions[i].life -= dt;
      if (this.explosions[i].life <= 0) this.explosions.splice(i, 1);
    }

    // тряска затухает (мягко)
    this.shake *= 1 - Math.min(1, 4 * dt);
    for (const b of this.blocks) b.cooldown = Math.max(0, b.cooldown - dt);

    // плавная полоса топлива и затухание брызг на экране
    this.fuelShown += (this.fuel - this.fuelShown) * Math.min(1, 8 * dt);
    for (let i = this.screenSplats.length - 1; i >= 0; i--) {
      this.screenSplats[i].life -= dt;
      if (this.screenSplats[i].life <= 0) this.screenSplats.splice(i, 1);
    }

    // камера плавно следует за машиной
    const targetX = this.car.x - this.canvas.width * 0.35;
    this.camX += (targetX - this.camX) * Math.min(1, 4 * dt);
    this.camY += (this.car.y - this.camY) * Math.min(1, 3 * dt);
    if (this.camX < 0) this.camX = 0;
  }

  updateZombies(dt) {
    for (const z of this.zombies) {
      if (z.alive && z.walk > 0) z.x -= z.walk * dt; // бредут навстречу
    }
  }

  updateCollisions(dt, throttle) {
    const car = this.car;
    const hitHeight = car.clearance + 25;

    for (const z of this.zombies) {
      if (!z.alive) continue;
      if (Math.abs(z.x - car.x) > 50) continue;
      const gy = heightAt(z.x);
      if (car.y - gy > hitHeight) continue; // пролетает высоко
      z.alive = false;
      this.zombiesKilled++;
      car.vx *= car.crushZombie ?? ZOMBIE_SLOW;
      this.shake = Math.min(20, this.shake + 4);
      this.spawnZombieBurst(z.x, gy + SIZES.zombie.h / 2, car.vx);
      // пятно крови остаётся на трассе
      this.bloodStains.push({ x: z.x, gy, w: 16 + Math.random() * 14 });
      // близкое раздавливание — брызги на экране камеры
      if (Math.abs(z.x - car.x) < 120) {
        for (let k = 0; k < 3; k++) {
          this.screenSplats.push({
            x: this.canvas.width * (0.3 + Math.random() * 0.4),
            y: this.canvas.height * (0.15 + Math.random() * 0.35),
            r: 6 + Math.random() * 16,
            life: 0.9, maxLife: 0.9,
          });
        }
      }
    }

    for (const p of this.props) {
      if (!p.alive) continue;
      if (Math.abs(p.x - car.x) > 45) continue;
      const gy = heightAt(p.x);
      if (car.y - gy > hitHeight) continue;
      p.alive = false;
      this.propsSmashed++;
      car.vx *= car.crushProp ?? PROP_SLOW;
      this.shake = Math.min(20, this.shake + 5);
      this.spawnPropBurst(p.x, gy + 12, car.vx);
    }

    const bs = SIZES.block;
    for (const b of this.blocks) {
      if (!b.alive) continue;
      const gy = heightAt(b.x);
      const top = gy + bs.h;
      const overlapX = car.x + car.halfW > b.x - bs.w / 2 && car.x - car.halfW < b.x + bs.w / 2;
      if (!overlapX) continue;
      // танк давит бетонные блоки почти без замедления
      if (car.crushBlocks) {
        b.alive = false;
        car.vx *= 0.97;
        this.shake = Math.min(20, this.shake + 8);
        this.spawnPropBurst(b.x, top, Math.abs(car.vx) + 200);
        continue;
      }
      const wheelBottom = car.y - car.clearance; // низ колёс
      if (wheelBottom > top + 12) continue; // пролетает высоко
      if (wheelBottom >= top - 2) {
        // едем по верху блока: тяга работает, но трение сильное
        if (throttle) car.vx += 220 * dt;
        car.vx *= 1 - Math.min(1, 0.6 * dt);
        continue;
      }
      if (Math.abs(car.vx) < 200 && car.vy <= 80) {
        // медленный подъезд: карабкаемся на блок, сильное трение
        car.y = Math.min(top + car.clearance, car.y + 140 * dt);
        car.vy = Math.max(car.vy, 0);
        car.vx *= 1 - Math.min(1, 1.5 * dt);
        continue;
      }
      // быстрый фронтальный удар: умеренные торможение и подброс
      if (b.cooldown === 0) {
        b.cooldown = 0.4;
        car.vx *= BLOCK_SLOW;
        car.vy = Math.max(car.vy, 160);
        car.angVel += car.x < b.x ? 0.6 : -0.6;
        this.shake = Math.min(20, this.shake + 10);
        this.spawnPropBurst(b.x, top, Math.abs(car.vx) + 200);
      }
    }
  }

  updateChase(dt) {
    this.chaseSpeed = Math.min(CHASE_MAX, CHASE_BASE + CHASE_RAMP * this.time);
    this.chaseX += this.chaseSpeed * dt;
    if (this.chaseX >= this.car.x - this.car.halfW - 5) {
      this.state = 'caught';
      this.finishRun();
    }
  }

  updateEmitters(throttle, brake) {
    const car = this.car;
    // пыль из-под колёс при езде и торможении
    for (const w of car.wheels) {
      if (w.contact && (throttle || brake || Math.abs(car.vx) > 250)) {
        this.spawnParticle({
          x: w.x - 6, y: w.y - car.wheelRadius + 2,
          vx: -car.vx * 0.25 - 20 - Math.random() * 30, vy: 30 + Math.random() * 50,
          size: 2 + Math.random() * 3, life: 0.5, color: [150, 125, 95], shape: 'circle', gravity: true,
        });
      }
    }
    // дым из выхлопа при газе
    if (throttle) {
      const cos = Math.cos(car.angle);
      const sin = Math.sin(car.angle);
      const rear = car.halfW + 6;
      for (let k = 0; k < 2; k++) {
        this.spawnParticle({
          x: car.x - rear * cos, y: car.y - rear * sin - 6,
          vx: -car.vx * 0.15 - 25 - Math.random() * 20, vy: 25 + Math.random() * 35,
          size: 3 + Math.random() * 4, life: 0.5, color: [90, 85, 80], shape: 'circle', gravity: false,
        });
      }
    }
  }

  // --- пушка танка ---

  fire() {
    if (this.scene !== 'run' || this.state !== 'run') return;
    const car = this.car;
    if (car.typeId !== 'tank' || this.cannonCd > 0) return;
    this.cannonCd = CANNON_CD;
    this.recoil = 1;
    const cos = Math.cos(car.angle);
    const sin = Math.sin(car.angle);
    // дульный срез в мировых координатах (конец дула)
    const mx = car.x + (car.halfW + 38) * cos - 17 * sin;
    const my = car.y + (car.halfW + 38) * sin + 17 * cos;
    this.projectiles.push({
      x: mx, y: my,
      vx: car.vx + cos * 700, vy: sin * 700 + 150, // снаряд летит по дуге
    });
    // отдача и дым из ствола
    car.vx -= 35 * cos;
    car.angVel -= 0.1;
    this.shake = Math.min(20, this.shake + 4);
    for (let i = 0; i < 5; i++) {
      this.spawnParticle({
        x: mx, y: my, vx: cos * 80 + (Math.random() - 0.5) * 60, vy: 40 + Math.random() * 50,
        size: 3 + Math.random() * 4, life: 0.6, color: [120, 115, 110], shape: 'circle', gravity: false,
      });
    }
  }

  updateProjectiles(dt) {
    if (!this.projectiles) return;
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.vy -= 900 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      let boom = p.y <= heightAt(p.x) + 3; // попал в землю
      if (!boom) {
        for (const z of this.zombies) {
          if (!z.alive || Math.abs(z.x - p.x) > 20) continue;
          const gy = heightAt(z.x);
          if (p.y > gy - 10 && p.y < gy + 45) { boom = true; break; }
        }
      }
      if (!boom) {
        for (const pr of this.props) {
          if (!pr.alive || Math.abs(pr.x - p.x) > 20) continue;
          const gy = heightAt(pr.x);
          if (p.y > gy - 10 && p.y < gy + 35) { boom = true; break; }
        }
      }
      if (boom) {
        this.explodeAt(p.x, p.y);
        this.projectiles.splice(i, 1);
      } else if (p.x > this.car.x + CANNON_RANGE || p.x < this.chaseX) {
        this.projectiles.splice(i, 1); // улетел
      }
    }
  }

  explodeAt(x, y) {
    this.explosions.push({ x, y, life: 0.4, maxLife: 0.4 });
    this.shake = Math.min(24, this.shake + 12);
    const R = 95; // радиус поражения
    for (const z of this.zombies) {
      if (!z.alive) continue;
      const gy = heightAt(z.x);
      if (Math.hypot(z.x - x, gy + 15 - y) < R) {
        z.alive = false;
        this.zombiesKilled++;
        this.bloodStains.push({ x: z.x, gy, w: 16 + Math.random() * 14 });
      }
    }
    for (const pr of this.props) {
      if (!pr.alive) continue;
      const gy = heightAt(pr.x);
      if (Math.hypot(pr.x - x, gy + 12 - y) < R) {
        pr.alive = false;
        this.propsSmashed++;
      }
    }
    // вспышка и дым
    for (let i = 0; i < 16; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 120 + Math.random() * 260;
      this.spawnParticle({
        x, y, vx: Math.cos(a) * sp, vy: Math.abs(Math.sin(a)) * sp,
        size: 3 + Math.random() * 5, life: 0.4 + Math.random() * 0.3,
        color: [255, 140 + Math.floor(Math.random() * 60), 40], shape: 'circle', gravity: true,
      });
    }
    for (let i = 0; i < 10; i++) {
      this.spawnParticle({
        x, y, vx: (Math.random() - 0.5) * 120, vy: 40 + Math.random() * 120,
        size: 5 + Math.random() * 6, life: 0.8 + Math.random() * 0.5,
        color: [80, 75, 70], shape: 'circle', gravity: false,
      });
    }
  }

  renderProjectiles() {
    const { ctx } = this;
    ctx.fillStyle = '#1d150e';
    for (const p of this.projectiles) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  renderExplosions() {
    const { ctx } = this;
    for (const e of this.explosions) {
      const t = 1 - e.life / e.maxLife;
      const r = 15 + t * 70;
      ctx.fillStyle = `rgba(255, 180, 60, ${0.8 * (1 - t)})`;
      ctx.beginPath();
      ctx.arc(e.x, e.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = `rgba(255, 240, 200, ${0.9 * (1 - t)})`;
      ctx.beginPath();
      ctx.arc(e.x, e.y, r * 0.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  spawnParticle(p) {
    if (this.particles.length >= PARTICLE_CAP) this.particles.shift();
    this.particles.push({
      rot: Math.random() * Math.PI * 2, vr: (Math.random() - 0.5) * 12,
      maxLife: p.life, ...p,
    });
  }

  spawnZombieBurst(x, y, carVx) {
    for (let i = 0; i < 9; i++) {
      this.spawnParticle({
        x, y, vx: carVx * 0.4 + (Math.random() - 0.3) * 220, vy: 60 + Math.random() * 200,
        size: 2 + Math.random() * 4, life: 0.6 + Math.random() * 0.5,
        color: [50, 35, 25], shape: 'rect', gravity: true,
      });
    }
    // кровь: красные брызги с гравитацией
    for (let i = 0; i < 14; i++) {
      this.spawnParticle({
        x, y, vx: carVx * 0.3 + (Math.random() - 0.5) * 200, vy: 40 + Math.random() * 220,
        size: 2 + Math.random() * 3.5, life: 0.5 + Math.random() * 0.6,
        color: [175, 22, 22], shape: 'circle', gravity: true,
      });
    }
  }

  spawnPropBurst(x, y, speed) {
    // обломки: щепки разного размера и формы
    for (let i = 0; i < 16; i++) {
      this.spawnParticle({
        x, y, vx: speed * 0.35 + (Math.random() - 0.5) * 280, vy: 60 + Math.random() * 260,
        size: 2 + Math.random() * 6, life: 0.7 + Math.random() * 0.7,
        color: i % 3 === 0 ? [110, 80, 45] : [70, 50, 30],
        shape: i % 3 === 0 ? 'circle' : 'rect', gravity: true,
      });
    }
  }

  updateParticles(dt) {
    const g = 900;
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      if (p.gravity) p.vy -= g * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vr * dt;
      p.life -= dt;
      if (p.life <= 0) this.particles.splice(i, 1);
    }
  }

  // --- рендер ---

  render() {
    this.buttons = [];
    if (this.scene === 'garage') {
      this.renderGarage();
    } else {
      this.renderRun();
    }
    // в портретной ориентации — подсказка повернуть телефон
    if (this.portrait) {
      const { ctx, canvas } = this;
      ctx.fillStyle = 'rgba(30, 22, 15, 0.55)';
      ctx.fillRect(0, canvas.height / 2 - 40, canvas.width, 80);
      ctx.fillStyle = '#ffd070';
      ctx.font = 'bold 28px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Поверни телефон — в ландшафте удобнее', canvas.width / 2, canvas.height / 2 + 10);
    }
  }

  renderBackground() {
    const { ctx, canvas } = this;
    const W = canvas.width;
    const H = canvas.height;

    // дневное небо — голубой градиент к тёплому горизонту
    const sky = ctx.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, '#3d8fd1');
    sky.addColorStop(0.6, '#7ab8e2');
    sky.addColorStop(1, '#e8d8b0');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, W, H);

    // солнце
    const sunX = W * 0.72 - this.camX * 0.02;
    const sunY = H * 0.2;
    const glow = ctx.createRadialGradient(sunX, sunY, 20, sunX, sunY, 160);
    glow.addColorStop(0, 'rgba(255, 245, 200, 0.7)');
    glow.addColorStop(1, 'rgba(255, 245, 200, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(sunX - 160, sunY - 160, 320, 320);
    ctx.fillStyle = '#fff3c4';
    ctx.beginPath();
    ctx.arc(sunX, sunY, 60, 0, Math.PI * 2);
    ctx.fill();

    // облака (параллакс 0.15, медленный дрейф)
    ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
    const cOff = this.camX * 0.15 + this.time * 3;
    const cFirst = Math.floor(cOff / 300) - 1;
    for (let i = cFirst; i * 300 < cOff + W + 300; i++) {
      const cx = i * 300 - cOff + hash(i) * 120;
      const cy = H * (0.1 + hash(i + 0.3) * 0.22);
      const s = 30 + hash(i + 0.6) * 40;
      ctx.beginPath();
      ctx.ellipse(cx, cy, s, s * 0.4, 0, 0, Math.PI * 2);
      ctx.ellipse(cx - s * 0.7, cy + s * 0.15, s * 0.55, s * 0.3, 0, 0, Math.PI * 2);
      ctx.ellipse(cx + s * 0.7, cy + s * 0.15, s * 0.6, s * 0.32, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // слой 2: далёкие холмы (параллакс 0.3), светлые от дымки
    ctx.fillStyle = '#b3a58c';
    ctx.beginPath();
    ctx.moveTo(0, H);
    for (let sx = 0; sx <= W; sx += 40) {
      const wx = sx + this.camX * 0.3;
      const y = H * 0.62 - (Math.sin(wx * 0.006) * 30 + Math.sin(wx * 0.017 + 2) * 18);
      ctx.lineTo(sx, y);
    }
    ctx.lineTo(W, H);
    ctx.closePath();
    ctx.fill();

    // слой 3: руины города (параллакс 0.55)
    ctx.fillStyle = '#8d7f6a';
    const base = H * 0.72;
    const offset = this.camX * 0.55;
    const first = Math.floor(offset / 90) - 1;
    for (let i = first; i * 90 < offset + W + 90; i++) {
      const bx = i * 90 - offset;
      const bw = 46 + hash(i) * 34;
      const bh = 50 + hash(i + 0.5) * 130;
      ctx.fillRect(bx, base - bh, bw, bh + H - base);
      if (hash(i + 0.25) > 0.55) { // антенна
        ctx.fillRect(bx + bw / 2 - 1.5, base - bh - 26 - hash(i + 0.75) * 20, 3, 30);
      }
      if (hash(i + 0.8) > 0.7) { // скол на крыше
        ctx.clearRect(bx + bw * 0.3, base - bh, bw * 0.25, 10);
      }
    }
  }

  renderRun() {
    const { ctx, canvas } = this;
    const W = canvas.width;
    const H = canvas.height;

    this.renderBackground();

    // мировые координаты: y вверх, плюс тряска камеры
    ctx.save();
    const shX = (Math.random() - 0.5) * this.shake;
    const shY = (Math.random() - 0.5) * this.shake;
    ctx.setTransform(1, 0, 0, -1, -this.camX + shX, H * 0.65 + this.camY + shY);
    this.renderGround();
    this.renderBloodStains();
    this.renderFinish();
    this.renderProps();
    this.renderZombies();
    this.renderChase();
    this.renderCar(this.car, this.wheelSpin, 1);
    this.renderProjectiles();
    this.renderExplosions();
    this.renderParticles();
    ctx.restore();

    this.renderScreenSplats();
    this.renderHud();
    if (this.state === 'done' || this.state === 'win' || this.state === 'caught') {
      this.renderResult();
    }
  }

  renderGround() {
    const { ctx, canvas } = this;
    const x0 = this.camX - 100;
    const x1 = this.camX + canvas.width + 100;
    const bottom = this.camY - canvas.height;
    ctx.fillStyle = '#3a2c1d';
    ctx.beginPath();
    ctx.moveTo(x0, bottom);
    ctx.lineTo(x0, heightAt(x0));
    for (let x = x0 + 20; x < x1; x += 20) ctx.lineTo(x, heightAt(x));
    ctx.lineTo(x1, heightAt(x1));
    ctx.lineTo(x1, bottom);
    ctx.closePath();
    ctx.fill();
  }

  // пятна крови на трассе (мировые координаты)
  renderBloodStains() {
    const { ctx } = this;
    ctx.fillStyle = 'rgba(120, 15, 15, 0.8)';
    for (const s of this.bloodStains) {
      if (s.x < this.camX - 60 || s.x > this.camX + this.canvas.width + 60) continue;
      ctx.beginPath();
      ctx.ellipse(s.x, s.gy + 2, s.w, 4, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // брызги на «камере» (экранные координаты)
  renderScreenSplats() {
    const { ctx } = this;
    for (const s of this.screenSplats) {
      const a = Math.max(0, s.life / s.maxLife) * 0.55;
      ctx.fillStyle = `rgba(150, 18, 18, ${a})`;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(s.x + s.r * 0.9, s.y + s.r * 0.4, s.r * 0.4, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  renderFinish() {
    const { ctx } = this;
    const x = TRACK.finishX;
    const g = heightAt(x);
    ctx.fillStyle = SILHOUETTE;
    ctx.fillRect(x - 4, g, 8, 130);
    ctx.fillRect(x + 56, g, 8, 130);
    ctx.fillRect(x - 4, g + 122, 68, 8);
    ctx.beginPath();
    ctx.moveTo(x + 4, g + 130);
    ctx.lineTo(x + 44, g + 112);
    ctx.lineTo(x + 4, g + 96);
    ctx.closePath();
    ctx.fillStyle = '#e06000';
    ctx.fill();
  }

  renderProps() {
    const { ctx } = this;
    for (const p of this.props) {
      if (!p.alive) continue;
      const gy = heightAt(p.x);
      const s = SIZES[p.type];
      ctx.fillStyle = SILHOUETTE;
      if (p.type === 'crate') {
        ctx.fillRect(p.x - s.w / 2, gy, s.w, s.h);
        // планки ящика
        ctx.strokeStyle = 'rgba(160, 120, 70, 0.6)';
        ctx.lineWidth = 2;
        ctx.strokeRect(p.x - s.w / 2 + 2, gy + 2, s.w - 4, s.h - 4);
        ctx.beginPath();
        ctx.moveTo(p.x - s.w / 2 + 2, gy + 2);
        ctx.lineTo(p.x + s.w / 2 - 2, gy + s.h - 2);
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.ellipse(p.x, gy + s.h / 2, s.w / 2, s.h / 2, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(160, 120, 70, 0.6)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(p.x - s.w / 2 + 2, gy + s.h * 0.35);
        ctx.lineTo(p.x + s.w / 2 - 2, gy + s.h * 0.35);
        ctx.moveTo(p.x - s.w / 2 + 2, gy + s.h * 0.65);
        ctx.lineTo(p.x + s.w / 2 - 2, gy + s.h * 0.65);
        ctx.stroke();
      }
    }
    // бетонные блоки — серые, не разрушаются (кроме танка)
    const bs = SIZES.block;
    for (const b of this.blocks) {
      if (!b.alive) continue;
      const gy = heightAt(b.x);
      ctx.fillStyle = '#5a5a60';
      ctx.fillRect(b.x - bs.w / 2, gy, bs.w, bs.h);
      ctx.strokeStyle = 'rgba(30, 30, 35, 0.7)';
      ctx.lineWidth = 2;
      ctx.strokeRect(b.x - bs.w / 2 + 1, gy + 1, bs.w - 2, bs.h - 2);
    }
  }

  renderZombies() {
    const { ctx } = this;
    const s = SIZES.zombie;
    for (const z of this.zombies) {
      if (!z.alive) continue;
      if (z.x < this.camX - 60 || z.x > this.camX + this.canvas.width + 60) continue;
      const gy = heightAt(z.x);
      const bob = Math.sin(this.time * 4 + z.phase) * 2;
      const lean = z.walk > 0 ? 0.15 : 0;
      ctx.save();
      ctx.translate(z.x, gy);
      ctx.rotate(lean);
      ctx.fillStyle = SILHOUETTE;
      // тело
      ctx.fillRect(-s.w / 2, 0, s.w, s.h - 8 + bob);
      // голова
      ctx.beginPath();
      ctx.arc(1, s.h - 4 + bob, 6, 0, Math.PI * 2);
      ctx.fill();
      // руки вперёд (навстречу машине)
      ctx.strokeStyle = SILHOUETTE;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(0, s.h - 12 + bob);
      ctx.lineTo(-11, s.h - 8 + bob + Math.sin(this.time * 5 + z.phase) * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  renderChase() {
    const { ctx } = this;
    const front = this.chaseX;
    if (front < this.camX - 260) return;
    ctx.fillStyle = SILHOUETTE;
    // плотная масса толпы
    const x0 = front - 200;
    const x1 = front;
    ctx.beginPath();
    ctx.moveTo(x0, this.camY - this.canvas.height);
    for (let x = x0; x <= x1; x += 8) {
      const gy = heightAt(x);
      ctx.lineTo(x, gy + 26 + hash(Math.round(x / 8)) * 14);
    }
    ctx.lineTo(x1, this.camY - this.canvas.height);
    ctx.closePath();
    ctx.fill();
    // силуэты с поднятыми руками по переднему краю
    ctx.strokeStyle = SILHOUETTE;
    ctx.lineWidth = 3;
    for (let x = x1 - 110; x <= x1; x += 11) {
      const gy = heightAt(x);
      const h = 34 + hash(x) * 8;
      const wave = Math.sin(this.time * 6 + x) * 4;
      ctx.fillRect(x - 4, gy, 8, h);
      ctx.beginPath();
      ctx.arc(x, gy + h + 4, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(x - 3, gy + h - 8);
      ctx.lineTo(x - 9, gy + h + 8 + wave);
      ctx.moveTo(x + 3, gy + h - 8);
      ctx.lineTo(x + 9, gy + h + 10 - wave);
      ctx.stroke();
    }
  }

  // Силуэт машины: рисуется и в заезде (реальная машина), и в гараже (превью).
  // У каждой машины свой облик; 2-й уровень прокачки добавляет броню и детали.
  renderCar(car, spin, scale) {
    const { ctx } = this;
    const level = this.visualLevel(car.typeId);

    // колёса с протектором (у танка вместо колёс — гусеницы в корпусе)
    for (const w of car.typeId === 'tank' ? [] : car.wheels) {
      const wx = scale === 1 ? w.x : car.x + w.ox * scale;
      const wy = scale === 1 ? w.y : car.y + w.oy * scale;
      const r = car.wheelRadius * scale;
      ctx.fillStyle = '#1d150e';
      ctx.beginPath();
      ctx.arc(wx, wy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.save();
      ctx.translate(wx, wy);
      ctx.rotate(spin);
      ctx.strokeStyle = 'rgba(190, 170, 140, 0.9)';
      ctx.lineWidth = 2 * scale;
      for (let k = 0; k < 6; k++) {
        const a = (k * Math.PI) / 3;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * (r - 4 * scale), Math.sin(a) * (r - 4 * scale));
        ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
        ctx.stroke();
      }
      // ступица
      ctx.fillStyle = 'rgba(190, 170, 140, 0.7)';
      ctx.beginPath();
      ctx.arc(0, 0, 3 * scale, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    ctx.save();
    ctx.translate(car.x, car.y);
    ctx.rotate(car.angle || 0);
    ctx.scale(scale, scale);
    const hw = car.halfW;
    const hh = car.halfH;
    ctx.fillStyle = SILHOUETTE;
    ctx.strokeStyle = SILHOUETTE;

    if (car.typeId === 'suv') {
      // высокий квадратный кузов
      ctx.fillRect(-hw, -hh, hw * 2, hh + 10);
      // кабина почти на всю длину
      ctx.fillRect(-hw + 8, 10, hw * 2 - 20, 20);
      // окна: переднее и заднее
      ctx.fillStyle = 'rgba(200, 220, 235, 0.7)';
      ctx.fillRect(hw - 24, 13, 14, 14);
      ctx.fillRect(-hw + 14, 13, hw, 14);
      // багажник на крыше
      ctx.strokeStyle = SILHOUETTE;
      ctx.lineWidth = 3;
      ctx.strokeRect(-hw + 12, 32, hw, 6);
      // запаска сзади
      ctx.fillStyle = '#1d150e';
      ctx.beginPath();
      ctx.arc(-hw - 6, 4, 9, 0, Math.PI * 2);
      ctx.fill();
      if (level >= 2) {
        // кенгурятник, броня, фары на крыше
        ctx.strokeStyle = SILHOUETTE;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(hw + 4, -hh + 2);
        ctx.lineTo(hw + 4, 12);
        ctx.moveTo(hw - 8, -hh + 2);
        ctx.lineTo(hw - 8, 12);
        ctx.moveTo(hw + 6, 2);
        ctx.lineTo(hw - 10, 2);
        ctx.stroke();
        ctx.fillStyle = 'rgba(90, 90, 100, 0.85)';
        ctx.fillRect(-hw + 4, -hh, hw * 2 - 8, 5);
        ctx.fillStyle = '#ffd070';
        for (let k = 0; k < 3; k++) ctx.fillRect(-6 + k * 8, 39, 5, 5);
      }
    } else if (car.typeId === 'buggy') {
      // лёгкая рама: днище, мотор сзади, каркас безопасности
      ctx.fillRect(-hw, -hh, hw * 2, 7); // днище
      ctx.fillRect(-hw, -hh + 7, 20, 15); // мотор
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(-hw + 16, -hh + 7);
      ctx.lineTo(-6, 22); // дуга каркаса
      ctx.lineTo(hw - 8, -hh + 7);
      ctx.stroke();
      // сиденье
      ctx.fillRect(-10, -hh + 7, 12, 10);
      // носовая рама
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(hw - 8, -hh + 8);
      ctx.lineTo(hw, -hh + 3);
      ctx.stroke();
      if (level >= 2) {
        // спойлер и броня на носу
        ctx.fillRect(-hw - 4, 16, 26, 4);
        ctx.fillRect(-hw + 2, 2, 4, 14);
        ctx.fillStyle = 'rgba(90, 90, 100, 0.85)';
        ctx.fillRect(hw - 14, -hh + 7, 12, 6);
      }
    } else if (car.typeId === 'tank') {
      // --- танк: гусеницы, корпус, башня с дулом ---
      const wox = car.wheels[0].ox;
      const woy = car.wheels[0].oy;
      const r = car.wheelRadius;
      const trackTop = woy + r;
      // гусеница — капсула с анимированными траками
      ctx.fillStyle = '#1d150e';
      ctx.beginPath();
      ctx.moveTo(-wox, woy - r);
      ctx.lineTo(wox, woy - r);
      ctx.arc(wox, woy, r, -Math.PI / 2, Math.PI / 2);
      ctx.lineTo(-wox, woy + r);
      ctx.arc(-wox, woy, r, Math.PI / 2, Math.PI * 1.5);
      ctx.closePath();
      ctx.fill();
      // траки вращаются при езде (клип по форме гусеницы)
      ctx.save();
      ctx.clip();
      ctx.strokeStyle = 'rgba(190, 170, 140, 0.8)';
      ctx.lineWidth = 2.5;
      const off = ((spin * r) % 9 + 9) % 9;
      for (let tx = -wox - r + off; tx <= wox + r; tx += 9) {
        ctx.beginPath();
        ctx.moveTo(tx, woy - r);
        ctx.lineTo(tx, woy + r);
        ctx.stroke();
      }
      ctx.restore();
      // корпус со скошенным носом
      ctx.fillStyle = SILHOUETTE;
      ctx.beginPath();
      ctx.moveTo(-hw, trackTop - 6);
      ctx.lineTo(hw - 6, trackTop - 6);
      ctx.lineTo(hw, trackTop + 4);
      ctx.lineTo(hw - 14, 12);
      ctx.lineTo(-hw + 4, 12);
      ctx.closePath();
      ctx.fill();
      // башня с куполом
      ctx.fillRect(-16, 12, 34, 12);
      ctx.beginPath();
      ctx.arc(1, 24, 9, 0, Math.PI, false);
      ctx.closePath();
      ctx.fill();
      // дуло: вперёд и слегка вверх, с отдачей при выстреле
      const rec = (scale === 1 ? this.recoil || 0 : 0) * 8;
      ctx.save();
      ctx.translate(14, 17);
      ctx.rotate(0.06);
      ctx.fillRect(-rec, -2.5, hw + 24, 5);
      ctx.fillRect(hw + 16 - rec, -4.5, 8, 9); // дульный тормоз
      ctx.restore();
      if (level >= 2) {
        // 2-й уровень: экраны на гусеницы, лобовая броня, антенна
        ctx.fillStyle = 'rgba(90, 90, 100, 0.85)';
        ctx.fillRect(-wox - r, trackTop - 8, (wox + r) * 2, 6);
        ctx.beginPath();
        ctx.moveTo(hw - 12, trackTop - 2);
        ctx.lineTo(hw + 3, trackTop + 5);
        ctx.lineTo(hw - 10, 12);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = SILHOUETTE;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(-hw + 8, 12);
        ctx.lineTo(-hw + 8, 44);
        ctx.stroke();
      }
    } else {
      // седан: кузов со скошенным носом и кабина
      ctx.beginPath();
      ctx.moveTo(-hw, -hh);
      ctx.lineTo(hw, -hh);
      ctx.lineTo(hw, 4);
      ctx.lineTo(hw - 8, 10);
      ctx.lineTo(-hw + 4, 10);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(-20, 10);
      ctx.lineTo(-10, 24);
      ctx.lineTo(16, 24);
      ctx.lineTo(24, 10);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = 'rgba(200, 220, 235, 0.7)';
      ctx.beginPath();
      ctx.moveTo(-9, 11);
      ctx.lineTo(-2, 21);
      ctx.lineTo(13, 21);
      ctx.lineTo(19, 11);
      ctx.closePath();
      ctx.fill();
      if (level >= 2) {
        // кенгурятник и броня на кузове
        ctx.strokeStyle = SILHOUETTE;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(hw + 2, -hh + 2);
        ctx.lineTo(hw + 2, 8);
        ctx.moveTo(hw - 6, -hh + 2);
        ctx.lineTo(hw - 6, 8);
        ctx.moveTo(hw + 4, 0);
        ctx.lineTo(hw - 8, 0);
        ctx.stroke();
        ctx.fillStyle = 'rgba(90, 90, 100, 0.8)';
        ctx.fillRect(-hw + 6, -hh, hw - 10, 4);
      }
    }
    ctx.restore();
  }

  renderParticles() {
    const { ctx } = this;
    for (const p of this.particles) {
      const a = Math.max(0, p.life / p.maxLife);
      ctx.fillStyle = `rgba(${p.color[0]}, ${p.color[1]}, ${p.color[2]}, ${a})`;
      if (p.shape === 'rect') {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size);
        ctx.restore();
      } else {
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * (0.5 + a * 0.5), 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  renderHud() {
    const { ctx, canvas } = this;
    const W = canvas.width;
    // полоса топлива (плавная)
    ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
    ctx.fillRect(18, 18, 224, 22);
    ctx.fillStyle = this.fuel > this.car.fuelMax * 0.25 ? '#e06000' : '#c02020';
    ctx.fillRect(20, 20, 220 * (this.fuelShown / this.car.fuelMax), 18);
    ctx.strokeStyle = 'rgba(43, 33, 24, 0.7)';
    ctx.strokeRect(20, 20, 220, 18);
    ctx.fillStyle = TEXT_DARK;
    ctx.font = 'bold 13px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('ТОПЛИВО', 20, 55);
    // дистанция и зомби
    ctx.textAlign = 'right';
    ctx.font = 'bold 20px sans-serif';
    ctx.fillText(`${Math.floor(this.distance)} м`, W - 20, 38);
    ctx.font = 'bold 15px sans-serif';
    ctx.fillText(`Зомби: ${this.zombiesKilled}`, W - 20, 62);
    ctx.fillText(`Деньги: ${this.save.money}`, W - 20, 84);
    // индикатор погони: краснеет при сближении
    const gap = this.car.x - this.chaseX;
    const closeness = Math.max(0, Math.min(1, 1 - (gap - 100) / 500));
    const chaseColor = closeness > 0.6 ? '#c02020' : closeness > 0.3 ? '#c07000' : '#3a7a3a';
    ctx.textAlign = 'center';
    ctx.font = 'bold 13px sans-serif';
    ctx.fillStyle = chaseColor;
    ctx.fillText(`ПОГОНЯ: ${Math.max(0, Math.floor(gap / PX_PER_M))} м`, W / 2, 30);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
    ctx.fillRect(W / 2 - 110, 36, 220, 8);
    ctx.fillStyle = chaseColor;
    ctx.fillRect(W / 2 - 110, 36, 220 * (1 - closeness), 8);
    // подсказка управления
    ctx.textAlign = 'left';
    ctx.font = '12px sans-serif';
    ctx.fillStyle = 'rgba(43, 33, 24, 0.6)';
    ctx.fillText('→ газ · ← тормоз · ↑/↓ наклон в воздухе · R рестарт', 20, canvas.height - 14);
    // пушка танка: индикатор перезарядки и экранная кнопка
    if (this.car.typeId === 'tank' && (this.state === 'run' || this.state === 'coast')) {
      const ready = this.cannonCd <= 0;
      const cdColor = ready ? '#3a7a3a' : '#c07000';
      ctx.textAlign = 'left';
      ctx.font = 'bold 13px sans-serif';
      ctx.fillStyle = cdColor;
      ctx.fillText(ready ? 'ПУШКА ГОТОВА' : 'ПЕРЕЗАРЯДКА', 20, 80);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
      ctx.fillRect(20, 86, 120, 8);
      ctx.fillStyle = cdColor;
      ctx.fillRect(20, 86, 120 * (1 - this.cannonCd / CANNON_CD), 8);
      this.drawButton('fire', W - 245, canvas.height - 270, 150, 64, 'ОГОНЬ', true);
    }
    // экранные кнопки управления (тач): полупрозрачные, крупные
    this.renderTouchControls();
    // страховка от переворота
    if (this.flipWarn) {
      ctx.textAlign = 'center';
      ctx.font = 'bold 26px sans-serif';
      ctx.fillStyle = '#c02020';
      ctx.fillText('Перевернулся! R — рестарт', W / 2, canvas.height * 0.3);
    }
  }

  // экранные кнопки управления для тача: мин. ~110px логических (>= 56px на экране
  // телефона после letterbox), полупрозрачные, мультитач через pressTouchButton
  renderTouchControls() {
    if (this.state !== 'run' && this.state !== 'coast') {
      this.touchButtons = [];
      return;
    }
    const { ctx, canvas } = this;
    const W = canvas.width;
    const H = canvas.height;
    this.touchButtons = [];
    const defs = [
      { id: 'tiltUp', x: 20, y: H - 260, s: 110, label: '▲' },
      { id: 'tiltDown', x: 20, y: H - 140, s: 110, label: '▼' },
      { id: 'brake', x: W - 250, y: H - 140, s: 110, label: '◀' },
      { id: 'gas', x: W - 130, y: H - 140, s: 110, label: '▶' },
    ];
    ctx.textAlign = 'center';
    for (const d of defs) {
      this.touchButtons.push({ ...d, w: d.s, h: d.s });
      const pressed = this.touch[d.id];
      ctx.fillStyle = pressed ? 'rgba(255, 255, 255, 0.45)' : 'rgba(255, 255, 255, 0.22)';
      ctx.fillRect(d.x, d.y, d.s, d.s);
      ctx.strokeStyle = 'rgba(43, 33, 24, 0.5)';
      ctx.lineWidth = 2;
      ctx.strokeRect(d.x, d.y, d.s, d.s);
      ctx.fillStyle = 'rgba(43, 33, 24, 0.8)';
      ctx.font = 'bold 44px sans-serif';
      ctx.fillText(d.label, d.x + d.s / 2, d.y + d.s / 2 + 16);
    }
  }

  renderResult() {
    const { ctx, canvas } = this;
    const W = canvas.width;
    const H = canvas.height;
    const r = this.lastReward;
    ctx.fillStyle = 'rgba(30, 22, 15, 0.65)';
    ctx.fillRect(0, 0, W, H);
    ctx.textAlign = 'center';
    let title = 'ЗАЕЗД ЗАВЕРШЁН';
    let color = '#fff';
    if (this.state === 'win') { title = 'ФИНИШ!'; color = '#ffd070'; }
    if (this.state === 'caught') { title = 'ЗАХВАЧЕН'; color = '#e33535'; }
    ctx.fillStyle = color;
    ctx.font = 'bold 42px sans-serif';
    ctx.fillText(title, W / 2, H / 2 - 100);
    ctx.fillStyle = '#fff';
    ctx.font = '20px sans-serif';
    const lines = r ? [
      `Дистанция: ${Math.floor(this.distance)} м   +${r.distMoney}`,
      `Зомби: ${this.zombiesKilled}   +${r.zombieMoney}`,
      `Препятствия: ${this.propsSmashed}   +${r.propMoney}`,
    ] : [];
    lines.forEach((line, i) => ctx.fillText(line, W / 2, H / 2 - 55 + i * 28));
    if (r) {
      ctx.fillStyle = '#ffd070';
      ctx.font = 'bold 24px sans-serif';
      ctx.fillText(`ИТОГО: +${r.total} денег`, W / 2, H / 2 + 45);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
      ctx.font = '16px sans-serif';
      ctx.fillText(`Баланс: ${this.save.money}`, W / 2, H / 2 + 72);
    }
    // кнопка «В гараж»
    this.drawButton('toGarage', W / 2 - 100, H / 2 + 95, 200, 56, 'В ГАРАЖ', true);
    ctx.font = '13px sans-serif';
    ctx.fillStyle = 'rgba(255, 255, 255, 0.6)';
    ctx.textAlign = 'center';
    ctx.fillText('Enter — в гараж · R — повторить заезд', W / 2, H / 2 + 180);
  }

  drawButton(id, x, y, w, h, label, enabled) {
    const { ctx } = this;
    this.buttons.push({ id, x, y, w, h });
    ctx.fillStyle = enabled ? '#e06000' : 'rgba(60, 50, 40, 0.5)';
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = 'rgba(43, 33, 24, 0.8)';
    ctx.lineWidth = 2;
    ctx.strokeRect(x, y, w, h);
    ctx.fillStyle = enabled ? '#fff' : 'rgba(255, 255, 255, 0.45)';
    ctx.font = 'bold 16px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(label, x + w / 2, y + h / 2 + 6);
  }

  renderGarage() {
    const { ctx, canvas } = this;
    const W = canvas.width;
    const H = canvas.height;
    this.buttons = [];

    this.renderBackground();

    // земля внизу
    ctx.fillStyle = '#3a2c1d';
    ctx.fillRect(0, H * 0.7, W, H * 0.3);

    ctx.fillStyle = TEXT_DARK;
    ctx.textAlign = 'center';
    ctx.font = 'bold 38px sans-serif';
    ctx.fillText('ГАРАЖ', W / 2, 70);
    ctx.font = 'bold 20px sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(`Деньги: ${this.save.money}`, W - 30, 45);

    const id = this.save.current;
    const t = CAR_TYPES[id];
    const c = this.save.cars[id];

    // превью машины: renderCar рисует в координатах «y вверх» (как в заезде
    // под flip-трансформом), поэтому в гараже применяем тот же flip вокруг якоря —
    // иначе машина отображается перевёрнутой. Якорь ставим так, чтобы низ колёс
    // стоял ровно на полу гаража (H * 0.7) при любом размере колёс.
    const px = W * 0.35;
    const clearance = -t.wheelOy + t.wheelRadius;
    const py = H * 0.7 - clearance * 1.8;
    const preview = {
      typeId: id, x: 0, y: 0, angle: 0,
      halfW: t.halfW, halfH: t.halfH, wheelRadius: t.wheelRadius,
      wheels: [{ ox: t.wheelOx, oy: t.wheelOy }, { ox: -t.wheelOx, oy: t.wheelOy }],
    };
    // площадка под колёсами
    ctx.fillStyle = 'rgba(43, 33, 24, 0.5)';
    ctx.fillRect(px - 170, H * 0.7, 340, 5);
    ctx.save();
    ctx.translate(px, py);
    ctx.scale(1, -1);
    this.renderCar(preview, this.time * 1.5, 1.8);
    ctx.restore();

    // выбор машины
    ctx.textAlign = 'center';
    ctx.font = 'bold 22px sans-serif';
    ctx.fillStyle = TEXT_DARK;
    ctx.fillText(t.name, W * 0.35, H * 0.45);
    ctx.font = '15px sans-serif';
    const up = c.up;
    ctx.fillText(`Бак ${up.tank}/2 · Двигатель ${up.engine}/2 · Колёса ${up.wheels}/2 · Вид: ур. ${this.visualLevel(id)}`, W * 0.35, H * 0.45 + 28);
    this.drawButton('prevCar', W * 0.35 - 200, H * 0.45 - 36, 56, 56, '‹', true);
    this.drawButton('nextCar', W * 0.35 + 144, H * 0.45 - 36, 56, 56, '›', true);
    if (!c.owned) {
      const can = this.save.money >= t.price;
      this.drawButton('buyCar', W * 0.35 - 100, H * 0.45 + 42, 200, 56, `Купить за ${t.price}`, can);
    } else {
      ctx.fillStyle = '#3a7a3a';
      ctx.font = 'bold 15px sans-serif';
      ctx.fillText('В ГАРАЖЕ', W * 0.35, H * 0.45 + 68);
    }

    // улучшения текущей машины
    const ux = W * 0.62;
    ctx.textAlign = 'left';
    ctx.font = 'bold 18px sans-serif';
    ctx.fillStyle = TEXT_DARK;
    ctx.fillText('УЛУЧШЕНИЯ', ux, H * 0.4);
    Object.keys(UPGRADES).forEach((key, i) => {
      const u = UPGRADES[key];
      const lvl = c.up[key];
      const y = H * 0.4 + 18 + i * 58;
      ctx.font = 'bold 16px sans-serif';
      ctx.fillStyle = TEXT_DARK;
      ctx.fillText(`${u.name} — ${u.desc}`, ux, y);
      // пипсы уровня
      for (let k = 0; k < 2; k++) {
        ctx.beginPath();
        ctx.arc(ux + 12 + k * 22, y + 18, 7, 0, Math.PI * 2);
        ctx.fillStyle = k < lvl ? '#e06000' : 'rgba(43, 33, 24, 0.25)';
        ctx.fill();
      }
      if (lvl < 2) {
        const price = u.prices[lvl];
        const can = c.owned && this.save.money >= price;
        this.drawButton(`up:${key}`, ux + 180, y, 130, 44, `${price} денег`, can);
      } else {
        ctx.fillStyle = '#3a7a3a';
        ctx.font = 'bold 16px sans-serif';
        ctx.fillText('MAX', ux + 210, y + 26);
      }
    });

    // старт
    this.drawButton('start', W / 2 - 120, H * 0.82, 240, 64, 'СТАРТ', c.owned);
    ctx.font = '13px sans-serif';
    ctx.fillStyle = 'rgba(43, 33, 24, 0.6)';
    ctx.textAlign = 'center';
    ctx.fillText('Enter — старт · ‹ › — выбор машины', W / 2, H * 0.82 + 95);
  }
}

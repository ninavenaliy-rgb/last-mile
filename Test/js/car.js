// Машина: корпус-прямоугольник + два колеса-точки.
// Гравитация, подвеска — пружины с демпфированием в точках контакта колёс,
// угловая скорость от моментов сил. Газ/тормоз на колёса, в воздухе — наклон.
// CAR_TYPES — 4 машины со своими характеристиками; UPGRADES — прокачка (2 уровня).

import { heightAt, slopeAt } from './track.js';

const GRAVITY = 1400; // px/с^2

export const CAR_TYPES = {
  sedan: {
    name: 'Седан «Девятка»', price: 0,
    mass: 100, inertia: 75000, halfW: 40, halfH: 12,
    wheelRadius: 14, wheelOx: 30, wheelOy: -18,
    suspK: 30000, suspD: 2000, engine: 42000, fuel: 100,
    airTorque: 1.3e6,
  },
  suv: {
    name: 'Внедорожник «Кабан»', price: 900,
    mass: 130, inertia: 90000, halfW: 46, halfH: 15,
    wheelRadius: 19, wheelOx: 34, wheelOy: -26, // большие колёса, высокая подвеска
    suspK: 34000, suspD: 2400, engine: 66000, fuel: 130,
    airTorque: 2.6e6,
  },
  buggy: {
    name: 'Багги «Шершень»', price: 1600,
    mass: 85, inertia: 60000, halfW: 42, halfH: 10,
    wheelRadius: 16, wheelOx: 32, wheelOy: -16,
    suspK: 28000, suspD: 1900, engine: 62000, fuel: 110,
    airTorque: 1.9e6,
  },
  tank: {
    name: 'Танк «Титан»', price: 3000,
    // очень тяжёлый и устойчивый, средняя скорость, большой бак
    mass: 220, inertia: 200000, halfW: 50, halfH: 14,
    wheelRadius: 20, wheelOx: 36, wheelOy: -20, // опорные точки гусениц
    suspK: 42000, suspD: 2600, engine: 100000, fuel: 160,
    airTorque: 2.0e6,
    groundDamp: 10,    // почти не переворачивается
    crushBlocks: true, // давит бетонные блоки
    crushZombie: 0.98, // и всё остальное — почти без замедления
    crushProp: 0.98,
  },
};

export const UPGRADES = {
  tank: { name: 'Бак', desc: '+40 топлива', prices: [120, 280] },
  engine: { name: 'Двигатель', desc: '+22% тяги', prices: [150, 320] },
  wheels: { name: 'Колёса', desc: '+сцепление и тормоза', prices: [100, 240] },
};

export class Car {
  constructor(x, y, typeId = 'sedan', up = { tank: 0, engine: 0, wheels: 0 }) {
    const t = CAR_TYPES[typeId];
    this.typeId = typeId;

    this.x = x;
    this.y = y;
    this.angle = 0;
    this.angVel = 0;
    this.vx = 0;
    this.vy = 0;

    this.mass = t.mass;
    this.inertia = t.inertia;
    this.halfW = t.halfW;
    this.halfH = t.halfH;
    this.wheelRadius = t.wheelRadius;

    // колёса: смещения от центра корпуса (переднее, заднее)
    this.wheels = [
      { ox: t.wheelOx, oy: t.wheelOy, x: 0, y: 0, contact: false },
      { ox: -t.wheelOx, oy: t.wheelOy, x: 0, y: 0, contact: false },
    ];
    this.clearance = -t.wheelOy + t.wheelRadius; // низ колёс под центром корпуса
    this.onGround = false;

    // подвеска и трансмиссия (с учётом улучшений)
    this.suspK = t.suspK;
    this.suspD = t.suspD * (1 + 0.08 * up.wheels);
    const traction = 1 + 0.08 * up.wheels; // сцепление от колёс
    this.engineForce = t.engine * (1 + 0.22 * up.engine) * traction;
    this.brakeK = 220 * (1 + 0.3 * up.wheels);
    this.brakeMax = 30000 * (1 + 0.3 * up.wheels);
    this.rollK = 6;
    this.airTorque = t.airTorque;
    this.fuelMax = t.fuel + 40 * up.tank;
    this.groundDamp = t.groundDamp ?? 5;      // гашение угла на земле
    this.crushBlocks = !!t.crushBlocks;
    this.crushZombie = t.crushZombie ?? null; // множители замедления при наезде
    this.crushProp = t.crushProp ?? null;
  }

  update(dt, input) {
    const cos = Math.cos(this.angle);
    const sin = Math.sin(this.angle);

    let fx = 0;
    let fy = -GRAVITY * this.mass;
    let torque = 0;
    this.onGround = false;

    for (const w of this.wheels) {
      // мировая позиция колеса и плечо от центра масс
      const rx = w.ox * cos - w.oy * sin;
      const ry = w.ox * sin + w.oy * cos;
      const wx = this.x + rx;
      const wy = this.y + ry;
      w.x = wx;
      w.y = wy;
      w.contact = false;

      const ground = heightAt(wx);
      const pen = ground - (wy - this.wheelRadius); // глубина проникновения
      if (pen <= 0) continue;

      this.onGround = true;
      w.contact = true;

      const slope = slopeAt(wx);
      const inv = 1 / Math.hypot(1, slope);
      const nx = -slope * inv; // нормаль поверхности (вверх)
      const ny = inv;
      const tx = inv;          // касательная (вправо)
      const ty = slope * inv;

      // скорость точки колеса
      const vpx = this.vx - this.angVel * ry;
      const vpy = this.vy + this.angVel * rx;
      const vn = vpx * nx + vpy * ny;
      const vt = vpx * tx + vpy * ty;

      // пружина подвески вдоль нормали
      let fmag = this.suspK * pen - this.suspD * vn;
      if (fmag < 0) fmag = 0;
      let fFx = nx * fmag;
      let fFy = ny * fmag;

      // газ / тормоз / сопротивление качению вдоль касательной;
      // тяга прикладывается без момента, иначе машина встаёт на дыбы
      let ft = -vt * this.rollK;
      if (input.throttle) ft += this.engineForce;
      if (input.brake) {
        ft += Math.max(-this.brakeMax, Math.min(this.brakeMax, -vt * this.brakeK));
      }
      fx += fFx + tx * ft;
      fy += fFy + ty * ft;
      torque += rx * fFy - ry * fFx;
    }

    // в воздухе — управление наклоном
    if (!this.onGround) {
      if (input.tiltUp) torque += this.airTorque;
      if (input.tiltDown) torque -= this.airTorque;
    }

    // лёгкое сопротивление воздуха
    fx -= this.vx * 8;

    this.vx += (fx / this.mass) * dt;
    this.vy += (fy / this.mass) * dt;
    this.x += this.vx * dt;
    this.y += this.vy * dt;

    this.angVel += (torque / this.inertia) * dt;
    // на земле угол сильнее гасится — подвеска стабилизирует корпус
    this.angVel *= 1 - Math.min(1, (this.onGround ? this.groundDamp : 2) * dt);
    this.angle += this.angVel * dt;

    // корпус не проваливается сквозь землю при перевороте (лежит на крыше)
    if (Math.cos(this.angle) < 0.2) {
      const groundUnder = heightAt(this.x);
      const penBody = groundUnder + this.halfH - this.y;
      if (penBody > 0) {
        this.y += penBody;
        if (this.vy < 0) this.vy = 0;
        this.vx *= 1 - Math.min(1, 3 * dt); // трение кузова
        this.angVel *= 1 - Math.min(1, 4 * dt);
      }
    }
  }
}

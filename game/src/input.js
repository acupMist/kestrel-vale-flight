// Unified input: keyboard, mouse drag steering, wheel throttle and a
// touch stick. Everything is folded into {pitch, roll, throttleDelta}
// plus discrete key events the main loop turns into actions.

import { clamp } from './random.js';

export class Input {
  constructor(canvas, onAction) {
    this.keys = new Set();
    this.mouse = { down: false, x: 0, y: 0, dx: 0, dy: 0 };
    this.touch = null; // {stick: {dx, dy}} while a finger is down
    this.wheelDelta = 0;
    this.onAction = onAction;

    window.addEventListener('keydown', (e) => {
      const key = e.key.toLowerCase();
      if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(key)) e.preventDefault();
      if (!e.repeat) {
        this.keys.add(key);
        this.onAction(key);
      }
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.key.toLowerCase()));
    window.addEventListener('blur', () => this.keys.clear());

    canvas.addEventListener('pointerdown', (e) => {
      canvas.setPointerCapture(e.pointerId);
      if (e.pointerType === 'touch') {
        this.touch = { id: e.pointerId, startX: e.clientX, startY: e.clientY, stick: { dx: 0, dy: 0 } };
      } else {
        this.mouse.down = true;
        this.mouse.x = e.clientX;
        this.mouse.y = e.clientY;
        this.mouse.dx = 0;
        this.mouse.dy = 0;
      }
      this.onAction('pointer');
    });
    canvas.addEventListener('pointermove', (e) => {
      if (this.touch && e.pointerId === this.touch.id) {
        this.touch.stick.dx = clamp((e.clientX - this.touch.startX) / 90, -1, 1);
        this.touch.stick.dy = clamp((e.clientY - this.touch.startY) / 90, -1, 1);
      } else if (this.mouse.down) {
        this.mouse.dx = clamp((e.clientX - this.mouse.x) / 220, -1, 1);
        this.mouse.dy = clamp((e.clientY - this.mouse.y) / 220, -1, 1);
      }
    });
    const release = (e) => {
      if (this.touch && e.pointerId === this.touch.id) this.touch = null;
      this.mouse.down = false;
      this.mouse.dx = 0;
      this.mouse.dy = 0;
    };
    canvas.addEventListener('pointerup', release);
    canvas.addEventListener('pointercancel', release);
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.wheelDelta += e.deltaY < 0 ? 0.09 : -0.09;
    }, { passive: false });
  }

  // Current continuous control demand. Keyboard wins over pointer when
  // both are active, so a held key always does what the pilot expects.
  read() {
    const k = this.keys;
    let roll = 0;
    let pitch = 0;
    if (k.has('arrowleft') || k.has('a')) roll -= 1;
    if (k.has('arrowright') || k.has('d')) roll += 1;
    if (k.has('arrowup') || k.has('w')) pitch += 1;
    if (k.has('arrowdown') || k.has('s')) pitch -= 1;
    if (roll === 0 && pitch === 0) {
      if (this.touch) {
        roll = this.touch.stick.dx;
        pitch = -this.touch.stick.dy;
      } else if (this.mouse.down) {
        roll = this.mouse.dx;
        pitch = -this.mouse.dy;
      }
    }
    let throttleDelta = 0;
    if (k.has('shift')) throttleDelta += 1;
    if (k.has('control')) throttleDelta -= 1;
    if (this.wheelDelta !== 0) {
      throttleDelta += clamp(this.wheelDelta * 6, -1.4, 1.4);
      this.wheelDelta = 0;
    }
    return { pitch: clamp(pitch, -1, 1), roll: clamp(roll, -1, 1), throttleDelta };
  }
}

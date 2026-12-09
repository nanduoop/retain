// Audio transients lift particles inside the letter shapes. The panel receives frequency levels only.
class ListeningWordmark {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.energy = 0;
    this.accent = 0;
    this.warmth = 0;
    this.bands = [0, 0, 0];
    this.particles = [];
    this.motion = matchMedia('(prefers-reduced-motion: reduce)');
    this.events = new AbortController();
    const options = { signal: this.events.signal };
    canvas.addEventListener('pointermove', event => {
      if (this.motion.matches || event.pointerType === 'touch') return;
      const { left, top } = canvas.getBoundingClientRect();
      this.pointer = { x: event.clientX - left, y: event.clientY - top };
      this.schedule();
    }, options);
    for (const name of ['pointerleave', 'pointercancel']) {
      canvas.addEventListener(name, () => {
        this.pointer = null;
        this.schedule();
      }, options);
    }
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas);
    this.resize();
    document.fonts.load('100px "Fight This"', 'Retain').then(faces => {
      if (!faces.length || this.disposed) return;
      this.family = '"Fight This"';
      this.resize(true);
    }).catch(() => {});
  }

  resize(force = false) {
    if (!this.ctx || !this.canvas.isConnected) return;
    const { width, height } = this.canvas.getBoundingClientRect();
    if (!width || !height || (!force && width === this.width && height === this.height)) return;
    this.width = width;
    this.height = height;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const family = this.family || 'Georgia, serif';
    this.ctx.textAlign = 'center';
    this.ctx.font = `100px ${family}`;
    const sample = this.ctx.measureText('Retain');
    const inkWidth = sample.actualBoundingBoxLeft + sample.actualBoundingBoxRight;
    const inkHeight = sample.actualBoundingBoxAscent + sample.actualBoundingBoxDescent;
    const size = 100 * Math.min(width * .78 / inkWidth, height * .53 / inkHeight);
    this.font = `${size}px ${family}`;
    this.ctx.font = this.font;
    const metrics = this.ctx.measureText('Retain');
    this.x = (width + metrics.actualBoundingBoxLeft - metrics.actualBoundingBoxRight) / 2;
    this.y = (height + metrics.actualBoundingBoxAscent - metrics.actualBoundingBoxDescent) / 2;
    this.buildChambers(dpr);
    this.paint();
  }

  buildChambers(dpr) {
    const mask = this.mask = document.createElement('canvas');
    mask.width = this.canvas.width;
    mask.height = this.canvas.height;
    const ctx = mask.getContext('2d', { willReadFrequently: true });
    ctx.scale(dpr, dpr);
    ctx.font = this.font;
    ctx.textAlign = 'center';
    ctx.fillText('Retain', this.x, this.y);
    const { data } = ctx.getImageData(0, 0, mask.width, mask.height);
    this.columns = Math.floor(this.width);
    this.rows = Math.floor(this.height);
    this.interior = new Uint8Array(this.columns * this.rows);
    const opaque = (x, y) => data[(Math.floor(y * dpr) * mask.width + Math.floor(x * dpr)) * 4 + 3] >= 210;
    // Leave room for the whole ball at a wall, including corners and letter counters.
    for (let y = 2; y < this.rows - 2; y++) {
      for (let x = 2; x < this.columns - 2; x++) {
        if (opaque(x, y) && opaque(x - 1.4, y) && opaque(x + 1.4, y) &&
            opaque(x, y - 1.4) && opaque(x, y + 1.4)) {
          this.interior[y * this.columns + x] = 1;
        }
      }
    }
    this.particles = [];
    for (let x = 2; x < this.columns - 2; x += 2) {
      const floor = this.findFloor(x);
      if (floor < 0) continue;
      const y = floor + .35;
      this.particles.push({
        x, y, homeX: x, homeY: y, vx: 0, vy: 0,
        radius: .77 + Math.random() * .48,
        mobility: .56 + Math.random() * .85
      });
    }
  }

  contains(x, y) {
    const col = Math.round(x);
    const row = Math.round(y);
    return col >= 0 && col < this.columns && row >= 0 && row < this.rows &&
      this.interior[row * this.columns + col] === 1;
  }

  findFloor(x) {
    // Seed the lowest usable pockets near the base of the word.
    for (let y = Math.floor(this.height * .77); y >= Math.floor(this.height * .66); y--) {
      if (this.contains(x, y) && this.contains(x, y - 2)) return y;
    }
    return -1;
  }

  color(strength) {
    const warmth = Math.max(0, Math.min(1, strength));
    // Follow the warmer side of the hue wheel through violet and rose.
    return `oklch(${.72 + warmth * .18} .15 ${257 + warmth * 199})`;
  }

  react(levels) {
    if (!Array.isArray(levels) || !this.width || this.motion.matches) return;
    const bands = [[0, 5], [5, 12], [12, 20]].map(([start, end]) => {
      const values = levels.slice(start, end);
      return Math.sqrt(values.reduce((sum, level) => sum + (level / 100) ** 2, 0) / (end - start));
    });
    const rises = bands.map((level, index) => Math.max(0, level - this.bands[index]));
    this.bands = bands.map((level, index) => this.bands[index] + (level - this.bands[index]) * .34);
    this.energy = bands[0] * .53 + bands[1] * .29 + bands[2] * .18;
    const hit = rises[0] * .65 + rises[1] * .40 + rises[2] * .33;
    this.accent = Math.max(this.accent, Math.min(1, hit * 4.3));
    if (hit > .045) {
      for (const p of this.particles) {
        const kick = Math.min(210, hit * 480) * p.mobility * (.48 + Math.random() * .52);
        p.vx += kick * (Math.random() - .5) * .38;
        p.vy = Math.max(-240, Math.min(p.vy, 0) - kick);
      }
    }
    this.schedule();
  }

  settle(immediate = false) {
    this.energy = 0;
    this.accent = 0;
    this.bands = [0, 0, 0];
    if (immediate) {
      cancelAnimationFrame(this.frame);
      this.frame = 0;
      this.last = 0;
      this.warmth = 0;
      this.pointer = null;
      for (const p of this.particles) {
        p.x = p.homeX;
        p.y = p.homeY;
        p.vx = p.vy = 0;
      }
      this.paint();
    } else if (this.warmth || this.particles.some(p => p.vx || p.vy)) {
      this.schedule();
    }
  }

  schedule() {
    if (!this.frame && !this.motion.matches) this.frame = requestAnimationFrame(now => this.tick(now));
  }

  tick(now) {
    this.frame = 0;
    if (!this.canvas.isConnected) return;
    const dt = this.last ? Math.min(.032, (now - this.last) / 1000) : .016;
    this.last = now;
    const target = Math.min(1, this.energy * .52 + this.accent);
    const colorRate = target > this.warmth ? 24 : 6;
    this.warmth += (target - this.warmth) * (1 - Math.exp(-dt * colorRate));
    this.accent *= Math.exp(-dt * 5.8);
    if (Math.abs(target - this.warmth) < .004) this.warmth = target;
    if (this.accent < .004) this.accent = 0;
    // Short steps keep a fast kick from skipping over a thin wall.
    const steps = Math.ceil(dt / .004);
    let moving = false;
    for (let step = 0; step < steps; step++) moving = this.stepParticles(dt / steps);
    this.paint();
    if (moving || this.accent || Math.abs(Math.min(1, this.energy * .52 + this.accent) - this.warmth) > .004) this.schedule();
    else this.last = 0;
  }

  stepParticles(dt) {
    const drag = Math.exp(-3.8 * dt);
    const pointer = this.pointer;
    let moving = false;
    for (const p of this.particles) {
      let ax = 0;
      let ay = 460;
      if (pointer) {
        const dx = p.x - pointer.x;
        const dy = p.y - pointer.y;
        const distance = Math.hypot(dx, dy);
        if (distance < 28) {
          const push = 2400 * (1 - distance / 28) ** 2;
          ax += distance ? push * dx / distance : 0;
          ay += distance ? push * dy / distance : -push;
        }
      }
      p.vx = Math.max(-115, Math.min(115, (p.vx + ax * dt) * drag));
      p.vy = Math.max(-245, Math.min(245, (p.vy + ay * dt) * drag));
      const nextX = p.x + p.vx * dt;
      if (this.contains(nextX, p.y)) p.x = nextX;
      else p.vx *= -.38;

      const nextY = p.y + p.vy * dt;
      if (p.vy >= 0 && p.vy < 12 && !this.contains(p.x, p.y + .2)) {
        p.vy = 0;
        p.vx *= .7;
      } else if (this.contains(p.x, nextY)) {
        p.y = nextY;
      } else {
        p.vy *= -.43;
      }
      if (Math.abs(p.vx) < .15) p.vx = 0;
      moving ||= Boolean(p.vx || p.vy);
    }
    return moving;
  }

  paint() {
    if (!this.ctx || !this.width) return;
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.width, this.height);
    ctx.fillStyle = this.color(this.warmth);
    ctx.globalAlpha = .82 + this.warmth * .16;
    ctx.beginPath();
    for (const p of this.particles) {
      ctx.moveTo(p.x + p.radius, p.y);
      ctx.arc(p.x, p.y, p.radius, 0, 2 * Math.PI);
    }
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'destination-in';
    ctx.drawImage(this.mask, 0, 0, this.width, this.height);
    ctx.globalCompositeOperation = 'source-over';
    ctx.font = this.font;
    ctx.textAlign = 'center';
    ctx.lineJoin = 'round';
    ctx.lineWidth = .9;
    ctx.strokeStyle = '#fff';
    ctx.strokeText('Retain', this.x, this.y);
  }

  dispose() {
    this.disposed = true;
    this.events.abort();
    this.resizeObserver.disconnect();
    cancelAnimationFrame(this.frame);
  }
}

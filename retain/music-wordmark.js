// Audio transients lift particles inside the letter shapes. The panel receives frequency levels only.
class ListeningWordmark {
  static heightColors = ['#fff', '#d6e5ff', '#9fc5ff', '#6c9aff', '#7185ff', '#a78cfe', '#e3a0d9', '#ffc798', '#ffe16a'];

  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.spectrum = Array(20).fill(0);
    this.levels = Array(20).fill(0);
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
    const inkLeft = this.x - metrics.actualBoundingBoxLeft;
    const wordWidth = metrics.actualBoundingBoxLeft + metrics.actualBoundingBoxRight;
    this.buildChambers(dpr, inkLeft, wordWidth);
    this.paint();
  }

  buildChambers(dpr, inkLeft, wordWidth) {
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
    for (let x = 2; x < this.columns - 2; x += 1) {
      const floor = this.findFloor(x);
      if (floor < 0) continue;
      // Pack sixteen small particles into a shallow pile at every pixel column, four times the earlier density.
      for (let index = 0; index < 16; index++) {
        const offset = (index % 5 - 2) * .28;
        const candidateY = floor + .35 - index * .3;
        const particleX = this.contains(x + offset, candidateY) ? x + offset : x;
        const particleY = this.contains(particleX, candidateY) ? candidateY : floor + .35;
        this.particles.push({
          x: particleX, y: particleY, homeX: particleX, homeY: particleY, floorY: particleY, vx: 0, vy: 0,
          band: Math.min(this.spectrum.length - 1, Math.max(0,
            Math.floor((particleX - inkLeft) / wordWidth * this.spectrum.length))),
          radius: .52 + Math.random() * .4,
          mobility: .56 + Math.random() * .85
        });
      }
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

  react(levels) {
    if (!Array.isArray(levels) || !this.width || this.motion.matches) return;
    const attacks = this.spectrum.map((baseline, band) => {
      const level = Math.min(1, Math.max(0, (levels[band] || 0) / 100));
      const rise = Math.max(0, level - this.levels[band]);
      this.levels[band] = level;
      this.spectrum[band] += (level - baseline) * .20;
      return Math.max(rise * .90, (level - baseline) * .72);
    });
    // The same frequency bins still run from bass on the left to treble on the right.
    const now = performance.now();
    for (const p of this.particles) {
      const localHit = Math.max(attacks[p.band], (attacks[p.band - 1] || 0) * .42, (attacks[p.band + 1] || 0) * .42);
      const level = this.levels[p.band];
      const resting = !p.vy && !this.contains(p.x, p.y + .25);
      const pulse = resting && level >= .28 && now - (p.lastKick ?? -Infinity) > 180 ? (level - .20) * .28 : 0;
      const hit = Math.max(localHit, pulse);
      if (hit < .078) continue;
      const kick = Math.min(328, 35 + hit * 675) * .6 * p.mobility * (.67 + Math.random() * .33);
      p.vx += kick * (Math.random() - .5) * .23;
      p.vy = Math.max(-365, Math.min(p.vy, -kick));
      p.lastKick = now;
    }
    this.schedule();
  }

  settle(immediate = false) {
    this.spectrum.fill(0);
    this.levels.fill(0);
    if (immediate) {
      cancelAnimationFrame(this.frame);
      this.frame = 0;
      this.last = 0;
      this.pointer = null;
      for (const p of this.particles) {
        p.x = p.homeX;
        p.y = p.floorY = p.homeY;
        p.vx = p.vy = 0;
        delete p.lastKick;
      }
      this.paint();
    } else if (this.particles.some(p => p.vx || p.vy)) {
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
    // Short steps keep a fast kick from skipping over a thin wall.
    const steps = Math.max(1, Math.ceil(dt / .0025));
    let moving = false;
    for (let step = 0; step < steps; step++) moving = this.stepParticles(dt / steps);
    this.paint();
    if (moving) this.schedule();
    else this.last = 0;
  }

  stepParticles(dt) {
    const drag = Math.exp(-3 * dt);
    const pointer = this.pointer;
    let moving = false;
    for (const p of this.particles) {
      let ax = 0;
      let ay = 415;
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
      p.vy = Math.max(-365, Math.min(365, (p.vy + ay * dt) * drag));
      const nextX = p.x + p.vx * dt;
      if (this.contains(nextX, p.y)) p.x = nextX;
      else p.vx *= -.38;

      const nextY = p.y + p.vy * dt;
      if (p.vy >= 0 && p.vy < 12 && !this.contains(p.x, p.y + .2)) {
        p.vy = 0;
        p.floorY = p.y;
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
    const colors = ListeningWordmark.heightColors;
    const paths = colors.map(() => new Path2D());
    const highHop = Math.min(23, this.height * .13);
    for (const p of this.particles) {
      const rise = Math.max(0, p.floorY - p.y - .8);
      const colorIndex = Math.min(colors.length - 1, Math.round(rise / highHop * (colors.length - 1)));
      const path = paths[colorIndex];
      path.moveTo(p.x + p.radius, p.y);
      path.arc(p.x, p.y, p.radius, 0, 2 * Math.PI);
    }
    paths.forEach((path, index) => {
      ctx.fillStyle = colors[index];
      ctx.fill(path);
    });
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

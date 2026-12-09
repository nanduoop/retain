// Frequency bands kick the particles away from their anchors. The panel never receives audio.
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
    this.texture = this.stipple(dpr, this.contour());
    this.paint();
  }

  contour() {
    const mask = document.createElement('canvas');
    mask.width = Math.ceil(this.width);
    mask.height = Math.ceil(this.height);
    const ctx = mask.getContext('2d', { willReadFrequently: true });
    ctx.font = this.font;
    ctx.textAlign = 'center';
    ctx.fillText('Retain', this.x, this.y);
    const { data } = ctx.getImageData(0, 0, mask.width, mask.height);
    const alpha = (x, y) => data[(y * mask.width + x) * 4 + 3];
    const points = [];
    for (let y = 2; y < mask.height - 2; y++) {
      for (let x = 2; x < mask.width - 2; x++) {
        if (alpha(x, y) < 120) continue;
        const dx = alpha(x - 2, y) - alpha(x + 2, y);
        const dy = alpha(x, y - 2) - alpha(x, y + 2);
        const magnitude = Math.hypot(dx, dy);
        if (magnitude > 95) points.push({ x, y, dx: dx / magnitude, dy: dy / magnitude });
      }
    }
    return points;
  }

  stipple(dpr, points) {
    const texture = document.createElement('canvas');
    texture.width = this.canvas.width;
    texture.height = this.canvas.height;
    const ctx = texture.getContext('2d');
    ctx.scale(dpr, dpr);
    ctx.fillStyle = '#fff';
    this.particles = [];
    // Stable noise keeps the breaks in the white outline consistent across frames.
    let seed = 6947;
    const random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const particleChance = Math.min(.24, 360 / points.length);
    for (const { x, y, dx, dy } of points) {
      const cluster = Math.sin(x * .31 + y * .14) * Math.cos(y * .27 - x * .06);
      if (random() < .32 + cluster * .23) continue;
      const spread = (random() - .5) * 3.1;
      ctx.globalAlpha = .46 + random() * .47;
      ctx.beginPath();
      ctx.arc(x + dx * spread, y + dy * spread, .34 + random() * .52, 0, 2 * Math.PI);
      ctx.fill();
      if (random() > particleChance) continue;
      const offset = 1.3 + random() * 2.1;
      this.particles.push({
        x: x + dx * offset, y: y + dy * offset, dx, dy,
        offsetX: 0, offsetY: 0, vx: 0, vy: 0,
        radius: .47 + random() * .61, mobility: .55 + random() * .9
      });
    }
    return texture;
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
        const kick = Math.min(220, hit * 470) * p.mobility * (.45 + Math.random() * .55);
        p.vx += kick * p.dx * .45;
        p.vy += kick * (p.dy * .40 - .78);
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
      for (const p of this.particles) p.offsetX = p.offsetY = p.vx = p.vy = 0;
      this.paint();
    } else if (this.warmth || this.particles.some(p => p.offsetX || p.offsetY || p.vx || p.vy)) {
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
    const moving = this.stepParticles(dt);
    this.paint();
    if (moving || this.accent || Math.abs(Math.min(1, this.energy * .52 + this.accent) - this.warmth) > .004) this.schedule();
    else this.last = 0;
  }

  stepParticles(dt) {
    const drag = Math.exp(-9 * dt);
    const pointer = this.pointer;
    const radius = 38;
    let moving = false;
    for (const p of this.particles) {
      let ax = -150 * p.offsetX;
      let ay = -150 * p.offsetY;
      if (pointer) {
        const dx = p.x + p.offsetX - pointer.x;
        const dy = p.y + p.offsetY - pointer.y;
        const distance = Math.hypot(dx, dy);
        if (distance < radius) {
          const force = 4700 * (1 - distance / radius) ** 2;
          ax += (distance ? dx / distance : p.dx) * force;
          ay += (distance ? dy / distance : p.dy) * force;
        }
      }
      p.vx = (p.vx + ax * dt) * drag;
      p.vy = (p.vy + ay * dt) * drag;
      p.offsetX += p.vx * dt;
      p.offsetY += p.vy * dt;
      if (Math.abs(p.vx) + Math.abs(p.vy) > .24 || Math.abs(ax) + Math.abs(ay) > 2) {
        moving = true;
      } else if (!pointer) {
        p.offsetX = p.offsetY = p.vx = p.vy = 0;
      }
    }
    return moving;
  }

  paint() {
    if (!this.ctx || !this.width) return;
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.width, this.height);
    ctx.drawImage(this.texture, 0, 0, this.width, this.height);
    ctx.fillStyle = this.color(this.warmth);
    ctx.globalAlpha = .72 + this.warmth * .26;
    ctx.beginPath();
    for (const p of this.particles) {
      const x = p.x + p.offsetX;
      const y = p.y + p.offsetY;
      ctx.moveTo(x + p.radius, y);
      ctx.arc(x, y, p.radius, 0, 2 * Math.PI);
    }
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  dispose() {
    this.disposed = true;
    this.events.abort();
    this.resizeObserver.disconnect();
    cancelAnimationFrame(this.frame);
  }
}

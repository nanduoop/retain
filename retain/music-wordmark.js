// Frequency bands drive the outline spring and particles. No media samples reach the panel.
class ListeningWordmark {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.particles = [];
    this.points = [];
    this.energy = 0;
    this.spring = 0;
    this.velocity = 0;
    this.bands = [0, 0, 0];
    this.lastBurst = -Infinity;
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas);
    this.resize();
  }

  resize() {
    if (!this.ctx || !this.canvas.isConnected) return;
    const { width, height } = this.canvas.getBoundingClientRect();
    if (!width || !height || (width === this.width && height === this.height)) return;
    this.width = width;
    this.height = height;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const family = getComputedStyle(this.canvas).getPropertyValue('--serif').trim() || 'Georgia, serif';
    const large = Math.min(102, height * .63);
    this.ctx.font = `600 ${large}px ${family}`;
    const size = Math.min(large, large * width * .73 / this.ctx.measureText('Retain').width);
    this.font = `600 ${size}px ${family}`;
    this.ctx.font = this.font;
    const metrics = this.ctx.measureText('Retain');
    this.x = width / 2;
    this.y = (height + metrics.actualBoundingBoxAscent - metrics.actualBoundingBoxDescent) / 2;
    this.gradient = this.ctx.createLinearGradient(-metrics.width / 2, 0, metrics.width / 2, 0);
    this.gradient.addColorStop(0, '#6e9dff');
    this.gradient.addColorStop(.52, '#a795ef');
    this.gradient.addColorStop(1, '#f3b77b');
    this.particles.length = 0;
    this.points = this.contour();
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
      for (let x = 2; x < mask.width - 2; x += 2) {
        if (alpha(x, y) < 120) continue;
        const dx = alpha(x - 2, y) - alpha(x + 2, y);
        const dy = alpha(x, y - 2) - alpha(x, y + 2);
        const magnitude = Math.hypot(dx, dy);
        if (magnitude > 95) points.push({ x, y, dx: dx / magnitude, dy: dy / magnitude });
      }
    }
    return points;
  }

  react(levels) {
    if (!Array.isArray(levels) || !this.width) return;
    const bands = [[0, 5], [5, 12], [12, 20]].map(([start, end]) => {
      const values = levels.slice(start, end);
      return Math.sqrt(values.reduce((sum, level) => sum + (level / 100) ** 2, 0) / (end - start));
    });
    const rises = bands.map((level, index) => Math.max(0, level - this.bands[index]));
    this.bands = bands.map((level, index) => this.bands[index] + (level - this.bands[index]) * .34);
    this.energy = bands[0] * .53 + bands[1] * .29 + bands[2] * .18;
    const hit = rises[0] * .65 + rises[1] * .40 + rises[2] * .33;
    const now = performance.now();
    if (hit > .048 && now - this.lastBurst > 108 && this.points.length) {
      this.lastBurst = now;
      this.velocity += Math.min(.8, hit * 3.2);
      const count = Math.min(20, 3 + Math.round(hit * 39), 95 - this.particles.length);
      for (let n = 0; n < count; n++) this.emit(hit, rises[2]);
    }
    this.schedule();
  }

  emit(hit, treble) {
    const { x, y, dx, dy } = this.points[Math.floor(Math.random() * this.points.length)];
    const speed = 17 + Math.random() * 28 + hit * 98;
    this.particles.push({
      x: x + (x - this.x) * this.spring + dx * 1.5,
      y: y + (y - this.height / 2) * this.spring + dy * 1.5,
      vx: dx * speed + (Math.random() - .5) * 17,
      vy: dy * speed - 13 - Math.random() * 10,
      radius: .48 + Math.random() * (.65 + treble),
      age: 0, life: .42 + Math.random() * .52,
      color: x < this.x - 12 ? '#83a8ff' : x > this.x + 13 ? '#ffc989' : '#ccb2fa'
    });
  }

  settle(immediate = false) {
    const wasActive = this.energy > 0;
    this.energy = 0;
    this.bands = [0, 0, 0];
    if (immediate) {
      cancelAnimationFrame(this.frame);
      this.frame = 0;
      this.last = 0;
      this.spring = 0;
      this.velocity = 0;
      this.particles.length = 0;
      this.paint();
    } else if (this.particles.length || this.spring || this.velocity) {
      this.schedule();
    } else if (wasActive) {
      this.paint();
    }
  }

  schedule() {
    if (!this.frame) this.frame = requestAnimationFrame(now => this.tick(now));
  }

  tick(now) {
    this.frame = 0;
    if (!this.canvas.isConnected) return;
    const dt = this.last ? Math.min(.032, (now - this.last) / 1000) : .016;
    this.last = now;
    this.velocity += (95 * (this.energy * .027 - this.spring) - 12 * this.velocity) * dt;
    this.spring += this.velocity * dt;
    const drag = Math.exp(-2.6 * dt);
    for (const p of this.particles) {
      p.age += dt;
      p.vx *= drag;
      p.vy = (p.vy + 65 * dt) * drag;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }
    this.particles = this.particles.filter(p => p.age < p.life);
    this.paint();
    if (this.particles.length || Math.abs(this.spring - this.energy * .027) > .0006 || Math.abs(this.velocity) > .004) this.schedule();
    else this.last = 0;
  }

  paint() {
    if (!this.ctx || !this.width) return;
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.width, this.height);
    ctx.save();
    ctx.translate(this.x, this.height / 2);
    ctx.scale(1 + this.spring, 1 + this.spring);
    ctx.font = this.font;
    ctx.textAlign = 'center';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 1.25 + this.energy * .5;
    ctx.strokeStyle = this.gradient;
    ctx.shadowColor = '#a98aeeb0';
    ctx.shadowBlur = 2 + this.energy * 9;
    ctx.strokeText('Retain', 0, this.y - this.height / 2);
    ctx.restore();
    for (const p of this.particles) {
      const life = 1 - p.age / p.life;
      ctx.globalAlpha = Math.min(1, p.age * 42) * life ** 1.4 * .88;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.radius * (.52 + life * .48), 0, 2 * Math.PI);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  dispose() {
    this.resizeObserver.disconnect();
    cancelAnimationFrame(this.frame);
  }
}

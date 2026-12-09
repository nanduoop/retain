// Frequency bands light up the stationary dots. No media samples reach the panel.
class ListeningWordmark {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.energy = 0;
    this.accent = 0;
    this.warmth = 0;
    this.bands = [0, 0, 0];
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
    this.halfWord = (metrics.actualBoundingBoxLeft + metrics.actualBoundingBoxRight) / 2;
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
    // Stable noise keeps gaps and clusters anchored to the letters as they move.
    let seed = 6947;
    const random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (const { x, y, dx, dy } of points) {
      const cluster = Math.sin(x * .31 + y * .14) * Math.cos(y * .27 - x * .06);
      if (random() < .32 + cluster * .23) continue;
      const spread = (random() - .5) * 3.1;
      ctx.globalAlpha = .47 + random() * .49;
      ctx.beginPath();
      ctx.arc(x + dx * spread, y + dy * spread, .34 + random() * .52, 0, 2 * Math.PI);
      ctx.fill();
      if (random() < .20) {
        const scatter = 1.2 + random() * 1.4;
        ctx.globalAlpha = .19 + random() * .32;
        ctx.beginPath();
        ctx.arc(x + dx * scatter, y + dy * scatter, .26 + random() * .28, 0, 2 * Math.PI);
        ctx.fill();
      }
    }
    return texture;
  }

  color(strength) {
    const warmth = Math.max(0, Math.min(1, strength));
    // Follow the warmer side of the hue wheel through violet and rose.
    return `oklch(${.72 + warmth * .18} .15 ${257 + warmth * 199})`;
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
    this.accent = Math.max(this.accent, Math.min(1, hit * 4.3));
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
      this.paint();
    } else if (this.warmth) {
      this.schedule();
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
    const target = Math.min(1, this.energy * .52 + this.accent);
    const colorRate = target > this.warmth ? 24 : 6;
    this.warmth += (target - this.warmth) * (1 - Math.exp(-dt * colorRate));
    this.accent *= Math.exp(-dt * 5.8);
    if (Math.abs(target - this.warmth) < .004) this.warmth = target;
    if (this.accent < .004) this.accent = 0;
    this.paint();
    if (this.accent || Math.abs(Math.min(1, this.energy * .52 + this.accent) - this.warmth) > .004) this.schedule();
    else this.last = 0;
  }

  paint() {
    if (!this.ctx || !this.width) return;
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.width, this.height);
    ctx.drawImage(this.texture, 0, 0, this.width, this.height);
    const center = this.width / 2;
    const gradient = ctx.createLinearGradient(center - this.halfWord, 0, center + this.halfWord, 0);
    // Stagger the warmth across the letters so it passes from left to right on a hit.
    for (const stop of [0, .25, .5, .75, 1]) {
      gradient.addColorStop(stop, this.color(this.warmth * 1.36 - stop * .36));
    }
    ctx.globalCompositeOperation = 'source-in';
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, this.width, this.height);
    ctx.globalCompositeOperation = 'source-over';

  }

  dispose() {
    this.disposed = true;
    this.resizeObserver.disconnect();
    cancelAnimationFrame(this.frame);
  }
}

// Runs on distracting sites: makes the feed grey and plain on purpose and counts the time as drift.
(() => {
  if (window !== window.top) return;
  const SITES = { instagram: /(^|\.)instagram\.com$/, facebook: /(^|\.)facebook\.com$/, x: /(^|\.)(x|twitter)\.com$/, tiktok: /(^|\.)tiktok\.com$/, reddit: /(^|\.)reddit\.com$/ };
  const site = Object.keys(SITES).find(k => SITES[k].test(location.hostname));
  if (!site) return;
  // Direct messages stay normal so you can still reply to people.
  const SAFE = { instagram: /^\/direct/, facebook: /^\/messages/, x: /^\/(messages|i\/chat)/, tiktok: /^\/messages/, reddit: /^\/(message|chat)/ };
  const here = () => !SAFE[site].test(location.pathname);
  const CSS = `
html.retain-ugly { filter: grayscale(1) contrast(.7) !important; }
html.retain-ugly * { font-family: "Times New Roman", Times, serif !important; letter-spacing: 0 !important; text-transform: none !important; animation: none !important; transition: none !important; }`;
  const pad = n => String(n).padStart(2, '0');
  const today = () => { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  let settings = {}, interests = [], sec = 0, n = 0, timer = null, base = 0, mine = 0;
  let roastHost = null, roastNodes = null, trackedDay = today(), interestRequest = 0;
  const NAME = { instagram: 'Instagram', facebook: 'Facebook', x: 'X', tiktok: 'TikTok', reddit: 'Reddit' }[site];
  function roast() {
    const seconds = base + mine, minutes = Math.floor(seconds / 60);
    return { line: retainRoast.line({ site: NAME, seconds, interests }), sub: (minutes < 1 ? 'Under a minute' : minutes + ' min') + ' on ' + NAME + ' today, counted as drift.' };
  }

  async function refreshInterests() {
    const request = ++interestRequest;
    try {
      const result = await chrome.runtime.sendMessage({ type: 'roast-interests' });
      if (request === interestRequest && Array.isArray(result?.topics)) {
        interests = result.topics.filter(topic => typeof topic === 'string' && topic.trim()).map(topic => topic.trim().slice(0, 64));
        apply();
      }
    } catch { /* Keep the general lines when the worker is restarting. */ }
  }
  // A centred card over the site's main column; the feed stays visible around it.
  function column() {
    const m = document.querySelector('main, [role="main"]'), r = m && m.getBoundingClientRect();
    if (r && r.width > 320 && r.height > 200) return { x: r.left + r.width / 2, w: r.width };
    return { x: innerWidth / 2, w: innerWidth };
  }
  function banner(on) {
    if (!on) { roastHost?.remove(); roastHost = null; roastNodes = null; return; }
    if (!roastHost?.isConnected) {
      const el = document.createElement('div'); el.id = 'retain-roast';
      el.setAttribute('popover', 'manual');
      el.style.cssText = 'position:fixed;inset:auto;top:50%;margin:0;border:0;overflow:visible;z-index:2147483647;pointer-events:none;background:#14130f;color:#f6f1e6;text-align:left;padding:34px 38px 30px;box-sizing:border-box;border-radius:22px;box-shadow:0 24px 70px rgba(0,0,0,.45);';
      const shadow = el.attachShadow({ mode: 'closed' });
      shadow.innerHTML = '<div style="font:600 11px/1 system-ui,sans-serif;letter-spacing:.16em;text-transform:uppercase;opacity:.55;margin-bottom:18px"></div><div style="font-family:Georgia,\'Times New Roman\',serif;font-weight:600;font-size:clamp(26px,2.9vw,42px);line-height:1.14;letter-spacing:-.01em;overflow-wrap:anywhere"></div><div style="margin-top:20px;font:14px/1.4 system-ui,sans-serif;opacity:.65"></div>';
      roastHost = el; roastNodes = shadow.children;
      document.documentElement.appendChild(el);
      popup(el);
      if (!reduceMotion()) el.animate([{ opacity: 0, transform: 'translate(-50%,-46%) scale(.94)' }, { opacity: 1, transform: 'translate(-50%,-50%) scale(1)' }], { duration: 550, easing: 'cubic-bezier(.2,.9,.25,1.15)' });
    }
    const c = column(), w = Math.min(640, c.w - 32);
    roastHost.style.left = c.x + 'px'; roastHost.style.width = w + 'px'; roastHost.style.transform = 'translate(-50%,-50%)';
    const r = roast(), kids = roastNodes;
    if (kids[0].textContent !== NAME) kids[0].textContent = NAME;
    if (kids[1].textContent !== r.line) kids[1].textContent = r.line;
    if (kids[2].textContent !== r.sub) kids[2].textContent = r.sub;
  }

  // ---- colour brush strokes ----
  // The page is grey because of a filter on <html>. Elements in the browser's top layer (popovers) are not
  // filtered, so the strokes and the banner live there and keep their colour.
  function popup(el) { try { if (el.showPopover && !el.matches(':popover-open')) el.showPopover(); } catch (e) {} }
  const PAL = [[345, 100, 56], [183, 95, 44], [48, 100, 56], [265, 90, 60], [145, 85, 42], [24, 100, 54], [216, 100, 58], [320, 95, 58]];
  const rnd = (a, b) => a + Math.random() * (b - a);
  const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  let bHost = null, bCtx = null, bRun = false, bNext = 0;
  function brushHost() {
    if (bHost && bHost.isConnected) return bHost;
    bHost = document.createElement('div'); bHost.id = 'retain-brush'; bHost.setAttribute('popover', 'manual');
    bHost.style.cssText = 'position:fixed;inset:0;margin:0;border:0;padding:0;width:100vw;height:100vh;overflow:hidden;background:transparent;pointer-events:none;';
    const c = document.createElement('canvas'); c.style.cssText = 'display:block;width:100%;height:100%;';
    bHost.appendChild(c); document.documentElement.appendChild(bHost); popup(bHost);
    bCtx = c.getContext('2d'); sizeBrush(); return bHost;
  }
  function sizeBrush() { if (!bCtx) return; const c = bCtx.canvas; c.width = innerWidth; c.height = innerHeight; }
  window.addEventListener('resize', () => { if (!bRun) sizeBrush(); });
  function makeStroke(W, H) {
    const corners = [[0, 0], [W, 0], [W, H], [0, H]];
    const edge = () => { const s = (Math.random() * 4) | 0, u = Math.random(); return [[u * W, 0], [W, u * H], [u * W, H], [0, u * H]][s]; };
    let a = Math.random() < .65 ? corners[(Math.random() * 4) | 0].slice() : edge();
    let b = [W - a[0] + rnd(-.3, .3) * W, H - a[1] + rnd(-.3, .3) * H];
    const out = (p, d) => { const x = p[0] - W / 2, y = p[1] - H / 2, l = Math.hypot(x, y) || 1; return [p[0] + x / l * d, p[1] + y / l * d]; };
    a = out(a, 90); b = out(b, 90);
    const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1, nx = -dy / len, ny = dx / len;
    const ctl = f => [a[0] + dx * f + nx * rnd(-.32, .32) * len, a[1] + dy * f + ny * rnd(-.32, .32) * len];
    const base = PAL[(Math.random() * PAL.length) | 0], N = 26, width = rnd(55, 120);
    return {
      P: [a, ctl(.33), ctl(.66), b], width, dur: rnd(1300, 2100), t: 0, done: false,
      bristles: Array.from({ length: N }, (_, k) => ({ o: (k + .5) / N - .5, s: rnd(0, .05), e: rnd(.8, 1), a: rnd(.62, 1), l: base[2] + rnd(-9, 9), w: width / N * rnd(1.4, 2.1), ph: rnd(0, 6.28) })),
      hue: base[0] + rnd(-6, 6), sat: base[1]
    };
  }
  const bez = (P, t) => { const u = 1 - t, a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t; return [a * P[0][0] + b * P[1][0] + c * P[2][0] + d * P[3][0], a * P[0][1] + b * P[1][1] + c * P[2][1] + d * P[3][1]]; };
  const bezD = (P, t) => { const u = 1 - t; return [3 * u * u * (P[1][0] - P[0][0]) + 6 * u * t * (P[2][0] - P[1][0]) + 3 * t * t * (P[3][0] - P[2][0]), 3 * u * u * (P[1][1] - P[0][1]) + 6 * u * t * (P[2][1] - P[1][1]) + 3 * t * t * (P[3][1] - P[2][1])]; };
  function paint(st, t0, t1) {
    const ctx = bCtx; ctx.lineCap = 'round';
    for (let t = t0; t < t1; t += .004) {
      const tn = Math.min(1, t + .004), A = bez(st.P, t), B = bez(st.P, tn), d = bezD(st.P, t), l = Math.hypot(d[0], d[1]) || 1, nx = -d[1] / l, ny = d[0] / l;
      const env = t < .06 ? .55 + .45 * t / .06 : t > .8 ? 1 - (t - .8) / .2 * .5 : 1;
      for (const k of st.bristles) {
        if (t < k.s || t > k.e) continue;
        const off = (k.o * st.width * env) + Math.sin(t * 14 + k.ph) * 2.2;
        ctx.strokeStyle = `hsla(${st.hue},${st.sat}%,${k.l}%,${k.a})`; ctx.lineWidth = k.w;
        ctx.beginPath(); ctx.moveTo(A[0] + nx * off, A[1] + ny * off); ctx.lineTo(B[0] + nx * off, B[1] + ny * off); ctx.stroke();
      }
    }
  }
  function playBrush() {
    brushHost(); bRun = true; sizeBrush(); bHost.style.opacity = '1';
    const W = bCtx.canvas.width, H = bCtx.canvas.height, n = 4 + ((Math.random() * 2) | 0), start = performance.now();
    const strokes = Array.from({ length: n }, (_, i) => Object.assign(makeStroke(W, H), { at: start + i * rnd(160, 320) }));
    let fadeFrom = 0;
    (function frame(now) {
      if (!bHost || !bHost.isConnected) { bRun = false; return; }
      let all = true;
      for (const st of strokes) {
        if (st.done) continue;
        const p = Math.max(0, Math.min(1, (now - st.at) / st.dur)), e = 1 - Math.pow(1 - p, 3);
        if (e > st.t) { paint(st, st.t, e); st.t = e; }
        if (p >= 1) st.done = true; else all = false;
      }
      if (all) {
        fadeFrom = fadeFrom || now + 4500;   // hold the painted page for a while, then fade it away
        if (now > fadeFrom) { const o = 1 - (now - fadeFrom) / 1600; if (o <= 0) { bCtx.clearRect(0, 0, W, H); bHost.style.opacity = '1'; bRun = false; bNext = Date.now() + rnd(16000, 26000); return; } bHost.style.opacity = String(o); }
      }
      requestAnimationFrame(frame);
    })(performance.now());
  }
  function brush(on) {
    if (!on || reduceMotion()) { if (bHost) { bHost.remove(); bHost = null; bCtx = null; bRun = false; } return; }
    if (!bRun && Date.now() >= bNext && document.visibilityState === 'visible' && document.documentElement) playBrush();
  }
  const alive = () => { try { return !!chrome.runtime.id; } catch (e) { return false; } };

  function apply() {
    const on = settings.ugly_on !== false && settings['ugly_' + site] !== false && here();
    const root = document.documentElement;
    if (!root) return;
    if (on && !document.getElementById('retain-ugly-css')) { const s = document.createElement('style'); s.id = 'retain-ugly-css'; s.textContent = CSS; root.appendChild(s); }
    root.classList.toggle('retain-ugly', on);
    brush(on);
    banner(on);   // after the brush, so the banner sits on top of the strokes
  }
  async function flush(day = trackedDay) {
    if (!sec) return;
    const add = sec; sec = 0;
    const k = 'd:' + day, d = (await chrome.storage.local.get(k))[k] || { learn: 0, drift: 0, vids: {} };
    d.drift += add;
    d.sites = d.sites || {}; d.sites[site] = (d.sites[site] || 0) + add;
    if (day === trackedDay) { base = d.sites[site]; mine = sec; }
    await chrome.storage.local.set({ [k]: d });
  }
  chrome.storage.local.get(['settings', 'd:' + trackedDay]).then(r => { settings = r.settings || {}; base = r['d:' + trackedDay]?.sites?.[site] || 0; apply(); refreshInterests(); });
  chrome.storage.onChanged.addListener((ch, area) => {
    if (area !== 'local') return;
    if (ch.settings) { settings = ch.settings.newValue || {}; apply(); }
    if (ch.learningProfile || ch.lib || ch.plans || ch.plan_active || Object.keys(ch).some(key => key.startsWith('learning:'))) refreshInterests();
  });
  apply();
  const early = setInterval(() => { if (document.documentElement) { apply(); clearInterval(early); } }, 20);   // document_start can run before <html> exists
  timer = setInterval(() => {
    if (!alive()) { clearInterval(timer); return; }
    const day = today();
    if (day !== trackedDay) { flush(trackedDay).catch(() => {}); trackedDay = day; base = 0; mine = 0; }
    apply();
    if (here() && document.visibilityState === 'visible' && document.hasFocus()) { sec++; mine++; }
    if (++n % 10 === 0) flush().catch(() => {});
  }, 1000);
  window.addEventListener('pagehide', () => { flush().catch(() => {}); });
})();

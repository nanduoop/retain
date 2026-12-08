// Retain Android WebView application: reuses core/ai.js, core/context.js,
// core/learning-feed.js, core/feed-verification.js, core/recap-worker.js.
(() => {
  'use strict';

  // Override tab-based transcript fetcher from core/feed-verification.js with Android native fetcher.
  if (typeof window.fetchYouTubeTranscript === 'function') {
    window.readVideoTranscript = window.fetchYouTubeTranscript;
  }

  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pad = n => String(n).padStart(2, '0');
  const dkey = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const clock = t => {
    t = Math.max(0, Math.floor(t || 0));
    const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
    return (h ? h + ':' + pad(m) : m) + ':' + pad(s);
  };
  const dur = s => {
    s = Math.round(s || 0);
    if (s < 60) return s + 's';
    const m = Math.round(s / 60);
    return m < 60 ? m + 'm' : Math.floor(m / 60) + 'h ' + pad(m % 60) + 'm';
  };
  const longDur = s => {
    const m = Math.round((s || 0) / 60), h = Math.floor(m / 60);
    return h ? `${h} hr, ${m % 60} min` : `${m} min`;
  };
  const fineDur = s => {
    s = Math.round(s || 0);
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
    return (h ? h + 'h ' : '') + (h || m ? m + 'm ' : '') + x + 's';
  };
  const cut = (s, n) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);
  const wait = ms => new Promise(r => setTimeout(r, ms));

  // ---------- Motion (Framer Motion via core/motion-lib.js) ----------
  const prefersReducedMotion = () =>
    typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const getMotion = () => (!prefersReducedMotion() && window.Motion ? window.Motion : null);
  let pressCleanup = null;
  let lastAnimatedTab = null;
  let lastAnimatedKey = '';

  function bindChromePress() {
    const M = getMotion();
    if (!M || typeof M.press !== 'function') return;
    M.press('#bottomNav button, .icon-pill', el => {
      M.animate(el, { transform: ['scale(1)', 'scale(0.95)'] }, { type: 'spring', duration: 0.16, bounce: 0 });
      return () => {
        M.animate(el, { transform: ['scale(0.95)', 'scale(1)'] }, { type: 'spring', duration: 0.26, bounce: 0.22 });
      };
    }, { stopPropagation: true });
  }

  function animateView(view) {
    if (pressCleanup) { try { pressCleanup(); } catch {} pressCleanup = null; }
    const M = getMotion();
    if (!M || !view) return;

    const tabChanged = lastAnimatedTab !== S.tab;
    const renderKey = S.tab === 'stats'
      ? `stats:${S.statBack}`
      : S.tab === 'feed'
        ? `feed:${!!F.data}:${F.data ? (F.data.resume.length + F.data.chapters.length + F.data.suggestions.length) : 0}`
        : S.tab === 'youtube'
          ? `yt:${S.yt.searched}:${S.yt.results.length}`
          : S.tab;
    const shouldAnimateEntrance = tabChanged || renderKey !== lastAnimatedKey;
    lastAnimatedTab = S.tab;
    lastAnimatedKey = renderKey;

    if (shouldAnimateEntrance) {
      const cards = Array.from(view.querySelectorAll('.card, .feed-card, .yt-card')).slice(0, 14);
      if (cards.length) {
        M.animate(
          cards,
          { opacity: [0, 1], transform: ['translateY(14px) scale(0.985)', 'translateY(0px) scale(1)'] },
          { type: 'spring', duration: 0.48, bounce: 0.1, delay: M.stagger(0.04) }
        );
      }

      const ringArcs = view.querySelectorAll('.dw-ring-arc[data-circ][data-offset]');
      ringArcs.forEach((arc, idx) => {
        const c = Number(arc.dataset.circ) || 0;
        const targetOffset = Number(arc.dataset.offset);
        if (c > 0 && Number.isFinite(targetOffset)) {
          M.animate(
            arc,
            { strokeDashoffset: [c, targetOffset] },
            { type: 'spring', duration: 0.9, bounce: 0.05, delay: idx * 0.08 }
          );
        }
      });

      const bars = view.querySelectorAll('.bar i, .ubar i, .dw-bar-fill');
      if (bars.length) {
        M.animate(
          bars,
          { transform: ['scaleX(0)', 'scaleX(1)'] },
          { type: 'spring', duration: 0.75, bounce: 0, delay: 0.12 }
        );
      }
    }

    if (typeof M.press === 'function') {
      const targets = Array.from(view.querySelectorAll('.btn, .feed-card, .yt-card, .chip, .dw-step-pill')).slice(0, 24);
      if (targets.length) {
        pressCleanup = M.press(targets, el => {
          M.animate(el, { transform: ['scale(1)', 'scale(0.97)'] }, { type: 'spring', duration: 0.16, bounce: 0 });
          return () => {
            M.animate(el, { transform: ['scale(0.97)', 'scale(1)'] }, { type: 'spring', duration: 0.28, bounce: 0.2 });
          };
        }, { stopPropagation: true });
      }
    }
  }

  const DAYS = 60;
  const PROVIDER_DEFAULTS = {
    muse: 'muse-spark-1.3',
    gemini: 'gemini-3.5-flash',
    anthropic: 'claude-haiku-5-5',
    openai: 'gpt-4o-mini'
  };

  const S = {
    tab: 'feed',
    nowTab: 'live',
    settings: {
      provider: 'muse',
      key: '',
      model: 'muse-spark-1.3',
      base: 'https://api.openai.com/v1',
      lang: 'simple English',
      goal: 30,
      auto_build: true,
      feed_discovery: true,
      no_shorts: true,
      plain_thumbs: true,
      ugly_on: true,
      ugly_instagram: true,
      ugly_facebook: true,
      ugly_x: true,
      ugly_tiktok: true,
      ugly_reddit: true,
      guard_enabled: false,
      guard_strict: false,
      yt_thumb_mode: 'plain',
      style: ''
    },
    yt: { query: '', results: [], loading: false, error: '', searched: '' },
    tracks: ['Inbox'],
    lib: [],
    v: {},
    w: {},
    learningChoices: {},
    days: {},
    pt: {},
    plans: [],
    planActive: null,
    tutor: { goal: '', level: 'beginner', mins: 30, form: false },
    now: null,
    prep: null,
    tx: null,
    quiz: null,
    simp: null,
    needPaste: false,
    openTerm: null,
    liveKey: '',
    autoTried: {},
    mem: {},
    seen: new Set(),
    bytes: null,
    libFilter: 'all',
    statBack: 0,
    confirmDel: false,
    confirmForget: false,
    confirmReset: false,
    apiTest: null,
    draft: { link: '', explain: '', term: '', paste: '', links: '', track: 'Inbox', importJson: '' }
  };

  // ---------- Derived Metrics ----------
  function U(id) {
    const v = S.v[id];
    if (!v) return null;
    let c = 0, n = 0;
    for (const k in (v.cpDone || {})) { c += v.cpDone[k].c; n += v.cpDone[k].n; }
    const q = n ? (100 * c) / n : null;
    const e = v.explain ? v.explain.score : null;
    if (q != null && e != null) return Math.round(0.6 * q + 0.4 * e);
    return q != null ? Math.round(q) : e != null ? Math.round(e) : null;
  }

  function cov(id) {
    const w = S.w[id], d = (w && w.dur) || (S.v[id] && S.v[id].dur) || 0;
    return w && d ? Math.min(1, ((w.buckets || []).length * 10) / d) : 0;
  }

  function status(id) {
    const c = cov(id), u = U(id);
    if (!S.w[id] || !S.w[id].sec) return 'new';
    if (c < 0.9) return 'watching';
    return u != null && u >= 70 ? 'understood' : 'watched';
  }
  const STATUS = { new: 'Not started', watching: 'In progress', watched: 'Watched, not yet understood', understood: 'Understood' };

  function lastDays(n) {
    const out = [], d = new Date();
    for (let i = n - 1; i >= 0; i--) {
      const x = new Date(d);
      x.setDate(d.getDate() - i);
      const k = dkey(x);
      out.push({ k, date: x, learn: S.days[k]?.learn || 0, drift: S.days[k]?.drift || 0 });
    }
    return out;
  }

  function streak() {
    const ds = lastDays(DAYS).reverse();
    let n = 0;
    for (let i = 0; i < ds.length; i++) {
      if (ds[i].learn >= 300) n++;
      else if (i > 0) break;
    }
    return n;
  }

  // ---------- Learner Memory ----------
  const MEM_MAX = 2500, dayNow = () => Math.floor(Date.now() / 864e5), mkey = t => String(t).toLowerCase().trim().slice(0, 60);
  let memT = null;
  function memSave() {
    clearTimeout(memT);
    memT = setTimeout(() => {
      const ks = Object.keys(S.mem);
      if (ks.length > MEM_MAX) {
        ks.sort((a, b) => (S.mem[a][0] === 2) - (S.mem[b][0] === 2) || S.mem[b][3] - S.mem[a][3])
          .slice(MEM_MAX).forEach(k => delete S.mem[k]);
      }
      set({ mem: S.mem });
      memT = null;
    }, 1500);
  }
  function memTouch(term, kind) {
    const k = mkey(term);
    if (!k) return;
    const e = S.mem[k] || (S.mem[k] = [0, 0, 0, 0]);
    e[3] = dayNow();
    if (kind === 'seen') { e[1]++; if (e[0] === 0 && e[1] >= 3 && e[2] === 0) e[0] = 2; }
    if (kind === 'need') { e[2]++; e[0] = 1; }
    if (kind === 'know') e[0] = 2;
    memSave();
  }
  const memState = term => (S.mem[mkey(term)] || [0])[0];
  function memLists() {
    const ents = Object.entries(S.mem).sort((a, b) => b[1][3] - a[1][3]);
    return {
      known: ents.filter(e => e[1][0] === 2).map(e => e[0]),
      learning: ents.filter(e => e[1][0] === 1).map(e => e[0]),
      total: ents.length
    };
  }
  function pace() {
    let rs = 0, rn = 0, sec = 0, rew = 0;
    for (const id in S.w) { const w = S.w[id]; rs += w.rs || 0; rn += w.rn || 0; sec += w.sec || 0; rew += w.rewinds || 0; }
    const ents = Object.values(S.mem);
    const shown = ents.filter(e => e[1] > 0 || e[2] > 0).length;
    const needed = ents.filter(e => e[2] > 0).length;
    const need = shown >= 10 ? needed / shown : null;
    const level = need == null ? 'intermediate' : need > 0.4 ? 'beginner' : need > 0.15 ? 'intermediate' : 'advanced';
    return { speed: rn ? rs / rn : null, rewinds: sec >= 600 ? rew / (sec / 600) : null, need, level, sure: need != null };
  }
  function memPrompt() {
    const l = memLists(), p = pace();
    let s = `About this learner: ${p.level} level for this kind of material.`;
    if (l.known.length) s += ` They already know these, so leave them out and do not explain them: ${l.known.slice(0, 150).join(', ')}.`;
    if (l.learning.length) s += ` They have needed help with these before, so include them whenever they come up and explain them with extra care: ${l.learning.slice(0, 60).join(', ')}.`;
    return s;
  }

  // ---------- Transcripts & Storage ----------
  async function saveTx(id, tx, source) {
    const ids = ((await get('txIds')).txIds || []).filter(x => x !== id);
    ids.push(id);
    const drop = ids.splice(0, Math.max(0, ids.length - 30));
    await set({ ['tx:' + id]: tx, ['tx-source:' + id]: source, txIds: ids });
    if (drop.length) await remove(drop.flatMap(x => ['tx:' + x, 'tx-source:' + x]));
  }
  async function refreshBytes() {
    try { S.bytes = await chrome.storage.local.getBytesInUse(null); } catch { S.bytes = null; }
  }

  const saveV = id => set({ ['v:' + id]: S.v[id] });
  const vt = id => S.pt[id] || (S.v[id] && S.v[id].title) || id;

  async function addVideo(id, meta, track = 'Inbox') {
    if (!/^[\w-]{11}$/.test(id)) return null;
    if (S.v[id]) {
      if (track && S.v[id].track === 'Inbox' && track !== 'Inbox') { S.v[id].track = track; await saveV(id); }
      return S.v[id];
    }
    const v = {
      id,
      title: meta.title || id,
      channel: meta.channel || '',
      dur: Number(meta.dur) || 0,
      topic: meta.topic || '',
      track: track || 'Inbox',
      added: Date.now(),
      cpDone: {}
    };
    S.v[id] = v;
    if (!S.lib.includes(id)) S.lib.push(id);
    await set({ ['v:' + id]: v, lib: S.lib });
    return v;
  }

  async function loadAll() {
    const base = await get(['settings', 'tracks', 'lib', 'mem', 'pt', 'plans', 'plan_active', 'now']);
    S.mem = base.mem || {};
    S.pt = base.pt || {};
    S.plans = base.plans || [];
    S.planActive = base.plan_active || null;
    Object.assign(S.settings, base.settings || {});
    S.tracks = base.tracks && base.tracks.length ? base.tracks : ['Inbox'];
    S.lib = base.lib || [];
    const keys = [];
    for (const id of S.lib) keys.push('v:' + id, 'w:' + id, 'learning:' + id);
    for (const d of lastDays(DAYS)) keys.push('d:' + d.k);
    const r = await get(keys);
    S.v = {}; S.w = {}; S.learningChoices = {}; S.days = {};
    for (const k in r) {
      if (k.startsWith('v:')) S.v[k.slice(2)] = r[k];
      else if (k.startsWith('w:')) S.w[k.slice(2)] = r[k];
      else if (k.startsWith('learning:')) S.learningChoices[k.slice(9)] = r[k];
      else if (k.startsWith('d:')) S.days[k.slice(2)] = r[k];
    }
    S.lib = S.lib.filter(id => S.v[id]);
    await refreshBytes();
    if (base.now?.id && /^[\w-]{11}$/.test(base.now.id)) {
      await openVideoInNow(base.now.id, { time: base.now.t || 0, switchTab: false, autoplay: false });
    }
  }

  // ---------- Busy / Message Helper ----------
  let busyN = 0;
  function setMsg(cls, text) {
    const m = $('#msg');
    if (!m) return;
    m.className = cls || '';
    m.textContent = text || '';
  }
  async function run(label, fn) {
    busyN++;
    S.keepMsg = false;
    setMsg('busy', label);
    render();
    try {
      await fn();
      if (!--busyN && !S.keepMsg) setMsg('', '');
    } catch (e) {
      busyN = Math.max(0, busyN - 1);
      setMsg('err', e?.message || String(e));
    }
    render();
  }

  // ---------- Feed State & Actions ----------
  const F = { data: null, error: '', timer: null, visible: {}, profile: false, draft: '', revision: 0, seen: new Set() };
  const visibleFeedState = d => d && JSON.stringify([d.resume, d.chapters, d.suggestions, d.interests, d.checking, d.searching, d.more, !!d.pending, !!d.explore?.length]);

  async function loadFeed(discover = false, expand = false) {
    try {
      const revision = ++F.revision;
      const reply = await chrome.runtime.sendMessage({ type: 'learning-feed', discover, expand });
      if (revision !== F.revision) return;
      if (!reply || reply.error) throw new Error(reply?.error || 'The learning feed is unavailable.');
      const changed = visibleFeedState(F.data) !== visibleFeedState(reply);
      F.data = reply;
      F.error = '';
      if (changed && S.tab === 'feed' && !$('#feedTopic')?.matches(':focus')) render();
    } catch (e) {
      F.error = e?.message || String(e);
      if (S.tab === 'feed') render();
    }
  }

  function scheduleFeed(discover = false) {
    if (S.tab !== 'feed' || F.timer) return;
    F.timer = setTimeout(() => { F.timer = null; loadFeed(discover); }, 450);
  }

  chrome.runtime.onMessage.addListener(m => {
    if (m?.type === 'learning-feed-updated') scheduleFeed();
  });

  function feedCard(v, primary = false) {
    const details = v.type === 'resume'
      ? `Resume at ${clock(v.time)} · ${v.progress}% covered`
      : [v.channel, v.len && dur(v.len)].filter(Boolean).join(' · ');
    const suggestionActions = v.type === 'suggestion'
      ? `<button class="btn sm" data-act="saveFeed" data-id="${v.id}">Save to Library</button><button class="btn sm" data-act="hideFeed" data-id="${v.id}">Hide</button>`
      : '';
    const proof = v.proof
      ? `<details class="feed-proof"><summary>Transcript checked (${v.proof.method === 'ai' ? 'AI' : 'local'})</summary><p>${esc(v.proof.reason)}</p><div class="row">${(v.proof.times || []).map(t => `<button class="btn sm" data-act="watchFeed" data-id="${v.id}" data-time="${t}">${clock(t)} ↗</button>`).join('')}</div></details>`
      : '';
    return `<article class="feed-card${primary ? ' feed-primary' : ''}">
      <button class="feed-video" data-act="watchFeed" data-id="${v.id}" data-time="${v.time || 0}" data-playlist="${esc(v.playlist || '')}">
        <span class="feed-thumb"><img src="https://i.ytimg.com/vi/${v.id}/mqdefault.jpg" alt="" loading="lazy">${v.type === 'resume' ? `<span class="feed-track"><i style="width:${v.progress}%"></i></span>` : ''}</span>
        <span class="feed-video-text"><strong>${esc(v.title)}</strong>${details ? `<span class="small">${esc(details)}</span>` : ''}<span class="feed-why">${esc(v.why)}</span>${primary ? `<span class="feed-cta">${v.type === 'resume' ? 'Resume lesson' : 'Start lesson'} →</span>` : ''}</span>
      </button>${proof}
      <div class="row feed-actions">${suggestionActions}<button class="btn sm" data-act="rejectFeedLesson" data-id="${v.id}">Not learning</button></div>
    </article>`;
  }

  function feedSection(section, title, items, first) {
    if (!items.length) return '';
    const page = section === 'suggestions' ? 12 : 8;
    const limit = F.visible[section] || page;
    return `<section class="feed-section"><div class="row between"><h2>${title}</h2>${items.length > limit ? `<span class="small">${items.length} verified</span>` : ''}</div>
      <div class="feed-grid">${items.slice(0, limit).map(v => feedCard(v, v === first)).join('')}</div>
      ${items.length > limit ? `<button class="btn" data-act="moreFeedCards" data-section="${section}" data-limit="${limit + page}">Show ${Math.min(page, items.length - limit)} more</button>` : ''}</section>`;
  }

  function interestView(data) {
    const active = data.interests.filter(t => t.state !== 'muted').slice(0, 8);
    if (!F.profile) {
      return active.length
        ? `<div class="feed-interests" aria-label="Current interests">${active.map(t => `<span>${esc(t.label)}</span>`).join('')}</div>`
        : '';
    }
    return `<section class="feed-profile">
      <label for="feedTopic">Add a topic to follow</label>
      <div class="row"><input type="text" id="feedTopic" class="grow" maxlength="64" placeholder="e.g. Linear algebra, Rust, Filmmaking" value="${esc(F.draft)}"><button class="btn pri" data-act="addFeedTopic">Follow</button></div>
      ${data.interests.length ? `<ul class="feed-topics">${data.interests.map(t => `<li>
        <div><strong>${esc(t.label)}</strong><div class="small">${t.state === 'pinned' ? 'Following' : t.state === 'muted' ? 'Muted' : 'From your lessons or plans'}</div></div>
        <div class="row">${t.state === 'inferred'
          ? `<button class="btn sm" data-act="pinFeedTopic" data-label="${esc(t.label)}">Follow</button>`
          : `<button class="btn sm" data-act="${t.state === 'muted' ? 'unmuteFeedTopic' : 'resetFeedTopic'}" data-label="${esc(t.label)}">${t.state === 'muted' ? 'Unmute' : 'Unfollow'}</button>`}
          ${t.state !== 'muted' ? `<button class="btn sm" data-act="muteFeedTopic" data-label="${esc(t.label)}">Mute</button>` : ''}
        </div></li>`).join('')}</ul>` : ''}
    </section>`;
  }

  function viewFeed() {
    const todayRec = S.days[dkey(new Date())] || { learn: 0, drift: 0 };
    const nativeUsage = window.getNativeAppUsageToday();
    const ytSec = Number(nativeUsage?.apps?.youtube) || 0;
    const socialDriftSec = Number(nativeUsage?.driftTotalSec) || 0;
    const todayHero = buildWellbeingHero({
      learnSec: todayRec.learn || 0,
      ytSec,
      driftSec: (todayRec.drift || 0) + socialDriftSec,
      compact: true
    });

    let out = todayHero + `<div class="card"><div class="link-bar"><input type="url" data-bind="link" value="${esc(S.draft.link)}" placeholder="Paste a YouTube link to study now…"><button class="btn pri" data-act="loadLink">Open</button></div></div>`;
    if (!F.data) {
      return out + `<section class="card"><div class="title">Your learning feed</div><p class="small">${esc(F.error || 'Finding your next lessons…')}</p>${F.error ? '<button class="btn" data-act="refreshFeed">Try again</button>' : ''}</section>`;
    }
    const data = F.data;
    const total = data.resume.length + data.chapters.length + data.suggestions.length;
    const activeInterests = (data.interests || []).filter(t => t.state !== 'muted');
    const first = data.resume[0] || data.chapters[0] || data.suggestions[0];
    const scanning = data.checking || data.searching;
    const count = total ? `${total} ${total === 1 ? 'lesson' : 'lessons'} ready` : '';
    const activity = data.checking ? 'Checking transcripts…' : data.searching ? 'Searching YouTube…' : '';
    const statusLine = [count, activity].filter(Boolean).join(' · ') || 'Follow interests or paste a YouTube link to start.';
    out += `<header class="feed-heading">
      <div class="row between">
        <h1>Learning feed</h1>
        <div class="row">
          ${data.more && !scanning ? '<button class="btn sm" data-act="expandFeed">Find more lessons</button>' : ''}
          <button class="btn sm" aria-expanded="${F.profile}" data-act="feedProfile">${F.profile ? 'Done' : 'Edit interests'}</button>
        </div>
      </div>
      <p class="small" style="margin:4px 0 0">${esc(statusLine)}</p>
      ${interestView(data)}
    </header>`;
    out += feedSection('resume', 'Pick up where you left off', data.resume, first);
    out += feedSection('chapters', 'Next chapters', data.chapters, first);
    out += feedSection('suggestions', 'What to learn next', data.suggestions, first);
    if (!total && ((!data.explore.length && !scanning) || (!activeInterests.length && !scanning))) {
      const starterTopics = ['AI agents', 'Machine learning', 'Python', 'Web development', 'Filmmaking', 'Design', 'Mathematics', 'Personal finance'];
      out += `<section class="card"><div class="title">Choose what you want to learn</div><p class="small">Tap a starter topic below or build a custom study plan in Tutor, and Retain will verify YouTube lessons for you.</p>
        <div class="chips" style="margin:10px 0 12px">${starterTopics.map(label => `<button class="chip starter-chip" data-act="pinFeedTopic" data-label="${esc(label)}">+ ${esc(label)}</button>`).join('')}</div>
        <div class="row"><button class="btn pri" data-act="feedProfile">Edit interests</button><button class="btn" data-act="tab" data-tab="tutor">Open Tutor</button></div></section>`;
    }
    return out;
  }

  function feedFeedback(payload) {
    return run('Updating your feed…', async () => {
      const reply = await chrome.runtime.sendMessage({ type: 'feed-feedback', ...payload });
      if (!reply?.ok) throw new Error(reply?.error || 'Could not update your interests.');
      if (payload.action === 'pin') F.draft = '';
      await loadFeed(true);
    });
  }

  // ---------- Now: Video Player, Watch Tracking, Transcript, AI Study Tools ----------
  let playerTimer = null;
  let flushTick = 0;
  let dirtyWatch = false;
  let pendingLearnSec = 0;
  let pendingDriftSec = 0;
  let lastTrackT = null;
  let embedReadyId = null;

  function ytCmd(func, args = []) {
    const frame = $('#ytPlayerFrame');
    if (!frame || !frame.contentWindow) return;
    try {
      frame.contentWindow.postMessage(JSON.stringify({ event: 'command', func, args }), '*');
    } catch {}
  }

  async function flushWatch() {
    const n = S.now;
    if (!n || !dirtyWatch) return;
    const id = n.id;
    const learn = pendingLearnSec, drift = pendingDriftSec;
    pendingLearnSec = 0; pendingDriftSec = 0; dirtyWatch = false;
    const dk = 'd:' + dkey(new Date());
    const d = S.days[dk.slice(2)] || { learn: 0, drift: 0, vids: {} };
    d.learn += learn;
    d.drift += drift;
    if (learn) d.vids[id] = (d.vids[id] || 0) + learn;
    S.days[dk.slice(2)] = d;
    const payload = { [dk]: d, now: { id, title: n.title, channel: n.channel, dur: n.dur, t: n.t, ts: Date.now() } };
    if (S.v[id] && S.w[id]) payload['w:' + id] = S.w[id];
    await set(payload);
  }

  function onPlaybackSecond(t, duration, playing) {
    const n = S.now;
    if (!n) return;
    if (Number.isFinite(duration) && duration > 0 && !n.dur) {
      n.dur = Math.floor(duration);
      if (S.v[n.id] && !S.v[n.id].dur) { S.v[n.id].dur = n.dur; saveV(n.id); }
    }
    if (Number.isFinite(t) && t >= 0) n.t = t;
    n.playing = !!playing;
    if (!n.playing) { patchHead(); return; }

    const id = n.id;
    const isLearning = n.verdict !== 'no' && !!S.v[id];
    if (isLearning) {
      const w = S.w[id] || (S.w[id] = { sec: 0, buckets: [], maxPos: 0, rewinds: 0, first: Date.now() });
      const b = Math.floor(n.t / 10);
      if (!w.buckets.includes(b)) w.buckets.push(b);
      if (n.t > (w.maxPos || 0)) w.maxPos = n.t;
      if (n.dur) w.dur = n.dur;
      w.last = Date.now();
      w.resumeAt = n.t;
      w.rs = (w.rs || 0) + 1;
      w.rn = (w.rn || 0) + 1;
      w.sec = (w.sec || 0) + 1;
      pendingLearnSec++;
      if (lastTrackT != null && n.t < lastTrackT - 5) w.rewinds = (w.rewinds || 0) + 1;

      // Auto-trigger checkpoint quiz when crossing checkpoint timestamp
      if (S.prep?.checkpoints?.length && !S.quiz && lastTrackT != null && n.t - lastTrackT < 4) {
        const done = S.v[id].cpDone || {};
        for (let i = 0; i < S.prep.checkpoints.length; i++) {
          const cp = S.prep.checkpoints[i];
          if (!done[i] && lastTrackT < cp.t && n.t >= cp.t) {
            ytCmd('pauseVideo');
            n.playing = false;
            S.quiz = { idx: i, qi: 0, c: 0, picked: null, auto: true };
            render();
            break;
          }
        }
      }
    } else if (n.verdict === 'no' && n.kind !== 'music') {
      pendingDriftSec++;
    }

    lastTrackT = n.t;
    dirtyWatch = true;
    flushTick++;
    if (flushTick % 5 === 0) flushWatch();
    patchHead();
  }

  function startPlayerTicker() {
    if (playerTimer) return;
    playerTimer = setInterval(() => {
      const n = S.now;
      if (!n) return;
      if (n.manualStudy || n.playing) {
        const nextT = n.playing ? n.t + 1 : n.t;
        onPlaybackSecond(nextT, n.dur, true);
      }
    }, 1000);
  }
  startPlayerTicker();

  window.addEventListener('message', ev => {
    if (!ev.data || typeof ev.data !== 'string' || !ev.origin.includes('youtube')) return;
    try {
      const msg = JSON.parse(ev.data);
      if (msg.event === 'infoDelivery' && msg.info && S.now) {
        const info = msg.info;
        if (typeof info.currentTime === 'number') S.now.t = info.currentTime;
        if (typeof info.duration === 'number' && info.duration > 0) S.now.dur = Math.floor(info.duration);
        if (typeof info.playerState === 'number') {
          S.now.playing = info.playerState === 1;
          if (info.playerState === 0) {
            S.now.ended = true;
            S.now.playing = false;
            flushWatch();
            offerRecap(S.now);
          }
        }
      }
    } catch {}
  });

  async function openVideoInNow(id, { time = 0, meta = null, switchTab = true, autoplay = false, track = null } = {}) {
    if (!/^[\w-]{11}$/.test(id || '')) throw new Error('Could not find a valid 11-character YouTube video ID.');
    await flushWatch();
    lastTrackT = null;
    embedReadyId = null;

    const existingV = S.v[id];
    const startAt = Number(time) > 0 ? Math.floor(Number(time)) : Math.floor(S.w[id]?.resumeAt || 0);
    S.now = {
      id,
      title: meta?.title || existingV?.title || id,
      channel: meta?.channel || existingV?.channel || '',
      dur: Number(meta?.dur) || existingV?.dur || 0,
      t: startAt,
      playing: autoplay,
      manualStudy: false,
      ended: false,
      kind: existingV ? 'learning' : 'unknown',
      verdict: S.learningChoices[id] === false ? 'no' : (existingV || S.learningChoices[id] === true ? 'yes' : 'checking'),
      why: '',
      topic: existingV?.topic || meta?.topic || ''
    };
    S.nowTab = 'live';
    S.prep = null; S.tx = null; S.quiz = null; S.simp = null; S.needPaste = false;
    S.openTerm = null; S.seen = new Set();
    S.draft.explain = ''; S.draft.term = ''; S.draft.paste = '';

    const stored = await get(['prep:' + id, 'tx:' + id]);
    if (S.now?.id !== id) return;
    S.prep = stored['prep:' + id] || null;
    S.tx = stored['tx:' + id] || null;

    if (switchTab) S.tab = 'now';
    render();

    // Fetch metadata + transcript in background
    (async () => {
      let info = meta ? { ...meta } : {};
      if (!S.tx || !info.title || !info.dur) {
        const fetched = await window.fetchYouTubeTranscriptDetailed(id);
        if (fetched.meta) {
          info = {
            title: info.title || fetched.meta.title,
            channel: info.channel || fetched.meta.channel,
            dur: info.dur || fetched.meta.dur,
            desc: fetched.meta.desc || '',
            category: fetched.meta.category || ''
          };
        }
        if (fetched.ok && fetched.segs.length && S.now?.id === id && !S.tx) {
          S.tx = chunk(fetched.segs, 30);
          S.needPaste = false;
          await saveTx(id, S.tx, 'youtube');
        } else if (!S.tx && S.now?.id === id) {
          S.needPaste = true;
        }
      }

      if (!info.title || info.title === id) {
        try {
          const oe = await (await fetch('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent('https://www.youtube.com/watch?v=' + id))).json();
          info.title = info.title || oe.title;
          info.channel = info.channel || oe.author_name;
        } catch {}
      }

      if (S.now?.id !== id) return;
      if (info.title) S.now.title = info.title;
      if (info.channel) S.now.channel = info.channel;
      if (info.dur) S.now.dur = info.dur;

      if (S.v[id]) {
        let changed = false;
        if (info.title && (!S.v[id].title || S.v[id].title === id)) { S.v[id].title = info.title; changed = true; }
        if (info.channel && !S.v[id].channel) { S.v[id].channel = info.channel; changed = true; }
        if (info.dur && !S.v[id].dur) { S.v[id].dur = info.dur; changed = true; }
        if (changed) await saveV(id);
      } else if (S.learningChoices[id] !== false) {
        const cls = await window.classifyVideo({ id, title: S.now.title, channel: S.now.channel, dur: S.now.dur, desc: info.desc || '', category: info.category || '', inPlan: !!track });
        if (S.now?.id !== id) return;
        S.now.verdict = cls.learning || track ? 'yes' : 'no';
        S.now.why = cls.reason || '';
        S.now.kind = cls.kind || 'unknown';
        S.now.topic = cls.topic || '';
        if (S.now.verdict === 'yes') {
          await addVideo(id, { title: S.now.title, channel: S.now.channel, dur: S.now.dur, topic: S.now.topic }, track || 'Inbox');
        }
      }
      if (S.tab === 'now') render();
      maybeAutoBuild();
    })();
  }

  function chunk(segs, size) {
    const out = [];
    for (const s of segs) {
      const b = Math.floor(s.t / size) * size;
      const l = out[out.length - 1];
      if (l && l.t === b) l.text += ' ' + s.text;
      else out.push({ t: b, text: s.text });
    }
    return out;
  }

  function parsePasted(text, d) {
    const lines = text.split(/\n/).map(l => l.trim()).filter(Boolean), out = [];
    let t = null, stamped = false;
    for (const l of lines) {
      const m = l.match(/^((?:\d+:)?\d+:\d\d)\s*(.*)$/);
      if (m) {
        t = m[1].split(':').map(Number).reduce((a, b) => a * 60 + b, 0);
        stamped = true;
        if (m[2]) out.push({ t, text: m[2] });
      } else {
        out.push({ t: t ?? 0, text: l });
      }
    }
    if (!stamped && out.length) out.forEach((s, i) => { s.t = Math.floor((d || out.length * 5) * i / out.length); });
    return out;
  }

  async function ensureTx() {
    if (S.tx && S.tx.length) return S.tx;
    const id = S.now?.id;
    if (!id) throw new Error('Open a video first.');
    const res = await window.fetchYouTubeTranscriptDetailed(id);
    if (!res.ok || !res.segs.length) {
      S.needPaste = true;
      throw new Error((res.error || 'Could not read transcript') + '. Paste the transcript below instead.');
    }
    S.tx = chunk(res.segs, 30);
    S.needPaste = false;
    await saveTx(id, S.tx, 'youtube');
    return S.tx;
  }

  const txText = (tx, limit) => {
    const per = Math.max(120, Math.floor(limit / Math.max(1, tx.length)));
    return tx.map(c => '[' + clock(c.t) + '] ' + c.text.slice(0, per)).join('\n');
  };
  const txNear = (t, back) => (S.tx || []).filter(c => c.t >= t - back && c.t <= t + 10).map(c => c.text).join(' ');

  const ai = (system, user, maxTokens) => rtAI(S.settings, system, user, maxTokens);
  const parseJSON = rtParse;

  async function structurePrompt() {
    const n = S.now, tx = await ensureTx(), lang = S.settings.lang || 'simple English';
    const cps = Math.max(2, Math.min(6, Math.round((n.dur || 600) / 60 / 8)));
    const sys = 'You are a patient learning coach. You turn a video transcript into a study structure. Use only what the transcript says. Reply with one valid JSON object and nothing else.';
    const user = `Video: "${n.title}" by ${n.channel || 'unknown'}, length ${clock(n.dur)}.\n\nTranscript (timestamps in brackets):\n${txText(tx, 90000)}\n\nReturn JSON with exactly these keys:\n"summary": two sentences on what this video teaches, written in ${lang}.\n"outline": 5 to 10 items in order, each {"t": start time in seconds, "title": short section title}.\n"terms": 15 to 30 items spread across the whole video, each {"t": time in seconds where the speaker first says it, "term": a hard word, piece of jargon, acronym, reference, or a whole phrase or idiom that is hard to follow, exactly as the speaker says it, "simple": one sentence in ${lang} explaining what it means here, pitched at this learner's level}. Include both single words and phrases.\n\n${memPrompt()}\n"checkpoints": exactly ${cps} items spread across the video, each {"t": time in seconds placed just after the material it tests, "questions": 2 items of {"q": question, "options": 4 short options, "answer": index of the correct option, "why": one-sentence explanation in ${lang}}}. Questions must test understanding of the idea, not recall of trivia.`;
    return { sys, user };
  }

  async function applyStructure(p) {
    const n = S.now;
    const d = n.dur || 0, num = x => Math.max(0, Math.min(d ? d - 3 : 1e9, Number(x) || 0));
    S.prep = {
      summary: String(p.summary || ''),
      outline: (p.outline || []).map(o => ({ t: num(o.t), title: String(o.title || '') })).sort((a, b) => a.t - b.t),
      terms: (p.terms || []).map(t => ({ t: t.t == null ? null : num(t.t), term: String(t.term || ''), simple: String(t.simple || '') })).filter(t => t.term),
      checkpoints: (p.checkpoints || []).map(c => ({
        t: num(c.t),
        questions: (c.questions || []).filter(q => q && Array.isArray(q.options) && q.options.length >= 2).map(q => ({
          q: String(q.q || ''),
          options: q.options.map(String),
          answer: Math.max(0, Math.min(q.options.length - 1, Number(q.answer) || 0)),
          why: String(q.why || '')
        }))
      })).filter(c => c.questions.length).sort((a, b) => a.t - b.t),
      ts: Date.now()
    };
    if (S.v[n.id]) {
      S.v[n.id].cpDone = {};
      await set({ ['prep:' + n.id]: S.prep, ['v:' + n.id]: S.v[n.id] });
    } else {
      await set({ ['prep:' + n.id]: S.prep });
    }
  }

  async function buildStructure() {
    const q = await structurePrompt();
    await applyStructure(parseJSON(await ai(q.sys, q.user, 8000)));
  }

  async function maybeAutoBuild() {
    const n = S.now;
    if (!n || n.verdict === 'no' || n.kind === 'music' || S.settings.auto_build === false || !S.settings.key || S.prep || !S.v[n.id] || (n.dur || 0) < 90 || S.autoTried[n.id]) return;
    S.autoTried[n.id] = true;
    const r = await get(['prep:' + n.id]);
    if (r['prep:' + n.id]) { S.prep = r['prep:' + n.id]; if (S.tab === 'now') render(); return; }
    try { await buildStructure(); if (S.tab === 'now') render(); } catch {}
  }

  async function simplify(mode) {
    const n = S.now, lang = S.settings.lang || 'simple English';
    const sys = `You explain things from a video to a learner in ${lang}. Short sentences, everyday words, one concrete example if it helps. No preamble. Under 120 words. ${memPrompt()}`;
    if (mode === 'last') {
      await ensureTx();
      const ctx = txNear(n.t, 75);
      if (!ctx) throw new Error('No transcript text around this point of the video.');
      S.simp = { head: 'Current section, simply (up to ' + clock(n.t) + ')', text: await ai(sys, `Video: "${n.title}".\nThis was just said:\n${ctx}\n\nExplain what was just said. Then list any hard words from it with a few-word meaning each.`, 700) };
    } else {
      const term = S.draft.term.trim();
      if (!term) throw new Error('Type the word or phrase you want explained.');
      memTouch(term, 'need');
      const ctx = S.tx ? txNear(n.t, 120) : '';
      S.simp = { head: term, text: await ai(sys, `Video: "${n.title}".\n${ctx ? 'What was being said around now:\n' + ctx + '\n\n' : ''}Explain "${term}" as it is meant in this video.`, 500) };
    }
  }

  async function gradeExplain() {
    const n = S.now, mine = S.draft.explain.trim();
    if (mine.length < 30) throw new Error('Write a couple of sentences on what you understood first.');
    const tx = await ensureTx(), lang = S.settings.lang || 'simple English';
    const sys = 'You grade a learner\'s explanation of a video against its transcript. Be strict and fair: reward correct ideas in their own words, do not reward vague or copied wording. Reply with one valid JSON object and nothing else.';
    const user = `Video: "${n.title}".\nTranscript:\n${txText(tx, 70000)}\n\nLearner's explanation:\n${mine}\n\nReturn JSON: {"score": 0-100 for how well they understood the main ideas, "got": up to 4 short points they understood correctly, "missed": up to 4 short points they missed or got wrong, "feedback": two sentences in ${lang} on what to rewatch or rethink}.`;
    const g = parseJSON(await ai(sys, user, 900));
    S.v[n.id].explain = {
      score: Math.max(0, Math.min(100, Math.round(Number(g.score) || 0))),
      got: (g.got || []).map(String),
      missed: (g.missed || []).map(String),
      feedback: String(g.feedback || ''),
      ts: Date.now()
    };
    await saveV(n.id);
  }

  function headNumbers() {
    const n = S.now, id = n.id, u = U(id);
    return {
      cov: Math.round(cov(id) * 100),
      line: `${clock(n.t)}${n.dur ? ' / ' + clock(n.dur) : ''}`,
      watched: 'Watched ' + dur(S.w[id]?.sec || 0),
      u: u == null ? 'Not checked yet' : 'Understanding ' + u + '%'
    };
  }

  function liveTerms() {
    const t = (S.now && S.now.t) || 0;
    const max = { beginner: 8, intermediate: 6, advanced: 4 }[pace().level];
    const list = ((S.prep && S.prep.terms) || [])
      .filter(x => x.t != null && x.t <= t + 15 && x.t >= t - 150 && memState(x.term) !== 2)
      .sort((a, b) => b.t - a.t)
      .slice(0, max);
    for (const x of list) {
      const k = S.now.id + '|' + mkey(x.term);
      if (!S.seen.has(k)) { S.seen.add(k); memTouch(x.term, 'seen'); }
    }
    return list;
  }

  function liveHTML(list) {
    if (!list.length) return `<span class="small muted">No hard words in this part.</span>`;
    const open = list.find(x => x.term === S.openTerm);
    return `<div class="chips">${list.map(x => `<button class="chip${x.term === S.openTerm ? ' on' : ''}${memState(x.term) === 1 ? ' again' : ''}" data-act="term" data-term="${esc(x.term)}">${esc(x.term)}</button>`).join('')}</div>` +
      (open ? `<div class="answer"><b>${esc(open.term)}</b> <span class="small muted">${clock(open.t)}</span>\n${esc(open.simple)}<div class="row" style="margin-top:8px"><button class="btn sm" data-act="know" data-term="${esc(open.term)}">I know this now</button><button class="btn sm" data-act="more" data-term="${esc(open.term)}">Explain more</button></div></div>` : `<div class="small muted" style="margin-top:6px">Tap a word or phrase to see what it means.</div>`);
  }

  function patchLive(force = false) {
    const el = $('#live');
    if (!el) return;
    const list = liveTerms(), key = list.map(x => x.term).join('|') + '#' + S.openTerm;
    if (!force && key === S.liveKey) return;
    S.liveKey = key;
    el.innerHTML = liveHTML(list);
  }

  function patchHead() {
    patchLive();
    if (S.tab !== 'now' || !S.now || !$('#hLine')) return;
    const h = headNumbers();
    $('#hLine').textContent = h.line;
    if ($('#hBar')) {
      $('#hBar').style.width = h.cov + '%';
      $('#hCov').textContent = h.cov + '% covered';
      $('#hWatched').textContent = h.watched;
      $('#hU').textContent = h.u;
    }
  }

  // ---------- Recap ----------
  const R = { data: new Map(), busy: new Set(), failed: new Map(), offered: new Set(), known: new Set() };
  const recapCheckKey = (id, i) => `recap-known:${id}:${i}`;

  function refreshRecap(id) {
    if (S.tab === 'now' && S.now?.id === id && S.nowTab === 'recap' && !S.quiz) render();
  }

  async function loadRecap({ id } = {}) {
    id ||= S.now?.id;
    if (!id || R.busy.has(id) || R.data.has(id)) return;
    R.busy.add(id); R.failed.delete(id); refreshRecap(id);
    try {
      const recap = await chrome.runtime.sendMessage({ type: 'lesson-recap', id });
      if (!recap?.items?.length) throw new Error(recap?.error || 'The checklist could not be built.');
      const checks = await get(recap.items.map((_, i) => recapCheckKey(id, i)));
      for (const [key, known] of Object.entries(checks)) if (known) R.known.add(key);
      R.data.set(id, recap);
    } catch (error) { R.failed.set(id, error.message); }
    finally { R.busy.delete(id); refreshRecap(id); }
  }

  function offerRecap(now) {
    if (!now?.ended || now.verdict !== 'yes' || !S.v[now.id] || R.offered.has(now.id)) return;
    R.offered.add(now.id);
    if (S.tab === 'now') S.nowTab = 'recap';
    loadRecap({ id: now.id });
  }

  function recapStatus(id, item, index, items) {
    if (R.known.has(recapCheckKey(id, index))) return ['known', 'Understood'];
    const checkpoints = S.prep?.checkpoints || [], results = S.v[id]?.cpDone || {};
    if (checkpoints.some((cp, i) => Math.abs(cp.t - item.t) <= 35 && results[i]?.c < results[i]?.n)) return ['revisit', 'Missed checkpoint nearby'];
    const w = S.w[id], t = item.t;
    const end = Math.min(w?.dur || S.now?.dur || t + 45, items.slice(index + 1).find(next => next.t > t)?.t || t + 45, t + 45);
    if (w?.buckets && end > t) {
      const buckets = new Set(w.buckets), first = Math.floor(t / 10), last = Math.max(first, Math.ceil(end / 10) - 1);
      let seen = 0;
      for (let pos = first; pos <= last; pos++) if (buckets.has(pos)) seen++;
      if (seen / (last - first + 1) < 0.5) return ['revisit', 'Section mostly skipped'];
    }
    return ['practice', 'Check your understanding'];
  }

  function recapView(id) {
    if (R.busy.has(id)) return '<section class="card"><h3>Recap</h3><p class="small" role="status">Reading the transcript and building your checklist…</p></section>';
    const recap = R.data.get(id);
    if (!recap) {
      return `<section class="card"><h3>Lesson recap</h3>${R.failed.has(id) ? `<p class="small">${esc(R.failed.get(id))}</p>` : '<p class="small">Check the main ideas from this lesson and jump back to weak spots.</p>'}<button class="btn pri" data-act="loadRecap">${R.failed.has(id) ? 'Try again' : 'Build recap checklist'}</button></section>`;
    }
    const rows = recap.items.map((item, index) => ({ item, index, status: recapStatus(id, item, index, recap.items) }));
    const known = rows.filter(row => row.status[0] === 'known').length;
    const ordered = [...rows.filter(row => row.status[0] === 'revisit'), ...rows.filter(row => row.status[0] !== 'revisit')];
    return `<section class="card"><div class="row between"><h3>What did you take away?</h3><span class="small">${known} of ${rows.length} understood</span></div>
      <div class="bar"><i style="width:${Math.round((100 * known) / rows.length)}%"></i></div>
      ${known === rows.length ? '<p class="recap-complete">You checked every idea in this lesson.</p>' : '<p class="small">Answer from memory, reveal the key, or jump back to that timestamp.</p>'}
      <ul class="recap-list">${ordered.map(({ item, index, status: [kind, label] }) => `<li class="recap-item">
        <div class="row between"><span class="recap-status ${kind}">${label}</span><button class="btn sm" data-act="seek" data-t="${item.t}">${clock(item.t)} ↗</button></div>
        <strong>${esc(item.question)}</strong>
        ${item.answer ? `<details class="recap-answer"><summary>Show answer</summary><p>${esc(item.answer)}</p></details>` : ''}
        <button class="btn sm" data-act="toggleRecapKnown" data-id="${id}" data-index="${index}">${kind === 'known' ? 'Mark for review' : 'I understand this'}</button>
      </li>`).join('')}</ul></section>`;
  }

  // ---------- Notes & Review ----------
  const N = { records: new Map(), drafts: new Map(), mode: 'practice', filter: '', edit: null, revealed: null, dueCount: 0 };
  const notePrefix = 'note:';
  const noteDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

  function updateNote(key, note) {
    const id = key.slice(notePrefix.length);
    if (/^[\da-f-]{36}$/.test(id) && note && typeof note.text === 'string' && typeof note.prompt === 'string' &&
      /^[\w-]{11}$/.test(note.videoId) && Number.isSafeInteger(note.time) && Number.isFinite(note.dueAt)) {
      N.records.set(id, { ...note, id });
    } else N.records.delete(id);
  }

  async function loadNotes() {
    const keys = (await chrome.storage.local.getKeys()).filter(k => k.startsWith(notePrefix));
    const items = await get(keys);
    for (const [key, note] of Object.entries(items)) if (key.startsWith(notePrefix)) updateNote(key, note);
  }

  function captureView(now) {
    if (!/^[\w-]{11}$/.test(now.id)) return '';
    const draft = N.drafts.get(now.id);
    if (!draft) return '<div class="row note-actions"><button class="btn sm" data-act="startNote">Take timestamped note</button></div>';
    return `<section class="note-editor"><h3>Note at ${clock(draft.source.time)}</h3>
      <label>Note<textarea data-note-target="${now.id}" data-note-field="text" maxlength="4000" placeholder="What would you want to remember?">${esc(draft.text)}</textarea></label>
      <label>Recall question (optional)<input type="text" data-note-target="${now.id}" data-note-field="prompt" maxlength="300" value="${esc(draft.prompt)}" placeholder="Ask a question your note answers"></label>
      <div class="row"><button class="btn pri sm" data-act="saveNote" data-video="${now.id}">Save note</button><button class="btn sm" data-act="cancelNote" data-video="${now.id}">Cancel</button></div></section>`;
  }

  function reviewDue() {
    const now = Date.now();
    return [...N.records.values()].filter(note => note.prompt && note.dueAt <= now).sort((a, b) => a.dueAt - b.dueAt);
  }

  function reviewQueue(due = reviewDue()) {
    N.dueCount = due.length;
    const revealed = due.find(note => note.revision === N.revealed);
    const note = revealed || due[0];
    if (!note) {
      const hasCards = [...N.records.values()].some(item => item.prompt);
      return `<h3>Recall practice</h3><p class="title">${hasCards ? 'You’re caught up' : 'No recall cards yet'}</p><p class="small">${hasCards ? 'Your next review time is shown next to each card in Notes.' : 'Add a recall question when taking a note in Now. The note becomes your flashcard answer.'}</p>`;
    }
    return `<div class="row between"><h3>Recall practice</h3><span class="small">${due.length} due</span></div>
      <p class="title note-body">${esc(note.prompt)}</p>` + (revealed
      ? `<p class="answer note-body">${esc(note.text)}</p>
         <p class="small"><button class="btn sm" data-act="jumpNote" data-id="${note.videoId}" data-t="${note.time}">${clock(note.time)} ↗</button> ${esc(note.title || note.videoId)}</p>
         <div class="row"><button class="btn" data-act="rateNote" data-rating="again" data-id="${note.id}">Again in 10 min</button><button class="btn pri" data-act="rateNote" data-rating="remembered" data-id="${note.id}">Remembered</button></div>`
      : `<p class="small">Try answering from memory first.</p><button class="btn pri" data-act="revealNote" data-id="${note.id}">Show answer</button>`);
  }

  const newestNotes = () => [...N.records.values()].sort((a, b) => b.created - a.created);

  function noteResults() {
    const words = N.filter.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const matches = newestNotes().filter(note => {
      const searchable = [note.text, note.prompt, note.title, note.channel].join(' ').toLowerCase();
      return words.every(word => searchable.includes(word));
    });
    if (!matches.length) return `<p class="small">${N.records.size ? 'No notes match your search.' : 'No saved notes yet. Take a timestamped note in the Now tab.'}</p>`;
    return matches.map(note => `<article class="note-entry">
      <div class="title">${esc(note.title || note.videoId)}</div>
      <div class="sub row"><button class="btn sm" data-act="jumpNote" data-id="${note.videoId}" data-t="${note.time}">${clock(note.time)} ↗</button>${note.channel ? `<span>${esc(note.channel)}</span>` : ''}</div>
      <p class="note-body">${esc(note.text)}</p>
      ${note.prompt ? `<p class="small note-body"><strong>Recall:</strong> ${esc(note.prompt)}<br>${note.dueAt <= Date.now() ? 'Review due' : 'Next review ' + esc(noteDate.format(note.dueAt))}</p>` : ''}
      <button class="btn sm" data-act="editNote" data-id="${note.id}">Edit note</button></article>`).join('');
  }

  function viewReview() {
    const tabs = `<div class="seg" aria-label="Review sections">${[['practice', 'Practice'], ['notes', 'Notes']].map(([id, label]) =>
      `<button class="${N.mode === id ? 'on' : ''}" data-act="reviewMode" data-mode="${id}">${label}</button>`).join('')}</div>`;
    if (N.mode === 'practice') return tabs + `<section class="card" id="reviewQueue">${reviewQueue()}</section>`;
    if (N.edit) {
      const edit = N.edit;
      if (edit.deleting) {
        return tabs + `<section class="card"><h3>Delete this note?</h3><p class="small">The note and its review schedule will be removed.</p><div class="row"><button class="btn" data-act="keepNote">Keep note</button><button class="btn danger" data-act="deleteNote">Delete note</button></div></section>`;
      }
      return tabs + `<section class="card"><h3>Edit note</h3>
        <label>Note<textarea data-note-target="edit" data-note-field="text" maxlength="4000">${esc(edit.text)}</textarea></label>
        <label>Recall question (optional)<input type="text" data-note-target="edit" data-note-field="prompt" maxlength="300" value="${esc(edit.prompt)}"></label>
        <div class="row"><button class="btn pri" data-act="saveNoteEdit">Save changes</button><button class="btn" data-act="closeNoteEdit">Cancel</button><button class="btn danger" data-act="deleteNote">Delete</button></div></section>`;
    }
    return tabs + `<section class="card"><div class="row between"><h3>Saved notes</h3><button class="btn sm" data-act="exportNotes"${N.records.size ? '' : ' disabled'}>Export Markdown</button></div>
      <input type="text" id="noteFilter" placeholder="Search notes, videos, or channels" value="${esc(N.filter)}"><div id="noteResults">${noteResults()}</div></section>`;
  }

  // ---------- View: Now ----------
  function viewNow() {
    let out = `<div class="card"><div class="link-bar"><input type="url" data-bind="link" value="${esc(S.draft.link)}" placeholder="Paste YouTube link or video ID…"><button class="btn pri" data-act="loadLink">Load</button></div></div>`;
    const n = S.now;
    if (!n) {
      const next = F.data?.resume?.[0] || F.data?.chapters?.[0] || F.data?.suggestions?.[0];
      out += `<div class="card"><div class="title">Ready to study</div><p class="small">Paste a YouTube link above, share any video from the YouTube app to Retain, or pick a lesson from your Feed.</p>${next ? `<div style="margin-bottom:10px">${feedCard(next, true)}</div>` : ''}<button class="btn pri" data-act="tab" data-tab="feed">Open Feed</button></div>`;
      return out;
    }

    const id = n.id, v = n.verdict === 'no' ? null : S.v[id], h = headNumbers();
    const originParam = location.origin && location.origin.startsWith('https://') ? `&origin=${encodeURIComponent(location.origin)}` : '';
    const embedSrc = `https://www.youtube.com/embed/${id}?enablejsapi=1&playsinline=1&rel=0${originParam}${n.t > 0 ? '&start=' + Math.floor(n.t) : ''}`;
    out += `<div class="card player-card">
      <div class="player-wrap"><iframe id="ytPlayerFrame" src="${embedSrc}" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen title="${esc(n.title)}"></iframe></div>
      <div class="row between player-controls">
        <button class="btn sm" data-act="watchInFocusPlayer">Watch in Focus Player ↗</button>
        <button class="btn sm" data-act="openYouTubeApp">Open in YouTube app ↗</button>
        <button class="btn sm ${n.manualStudy ? 'pri' : ''}" data-act="toggleManualStudy">${n.manualStudy ? 'Timer running ●' : 'Track study timer'}</button>
        <button class="btn sm" data-act="fetchTxNow">${S.tx ? 'Transcript ready ✓' : 'Load transcript'}</button>
      </div>
    </div>`;

    out += `<div class="card"><div class="title">${esc(S.pt[id] || n.title)}</div><div class="sub">${esc(n.channel)}${n.channel ? ' · ' : ''}<span id="hLine">${h.line}</span></div>`;
    const capture = captureView(n);
    if (!v) {
      if (n.verdict === 'no') {
        return out + capture + `</div><div class="card"><h3>Not counted as learning</h3><p class="small">${esc(n.why || 'Classified as non-learning.')}</p><button class="btn pri" data-act="countIt">Count as learning anyway</button></div>`;
      }
      return out + `<p class="small" style="margin:8px 0 0">${n.verdict === 'checking' ? 'Checking lesson metadata…' : 'Ready to track when you play or start the study timer.'}</p>${capture}</div>`;
    }

    out += `<div class="bar"><i id="hBar" style="width:${h.cov}%"></i></div><div class="row between small"><span id="hWatched">${h.watched}</span><span id="hCov">${h.cov}% covered</span><span id="hU">${h.u}</span></div>${S.quiz ? '' : capture}</div>`;

    if (S.quiz && S.prep) {
      const q = S.quiz, cp = S.prep.checkpoints[q.idx], qu = cp.questions[q.qi];
      out += `<div class="card"><h3>Checkpoint ${q.idx + 1} of ${S.prep.checkpoints.length} · question ${q.qi + 1} of ${cp.questions.length}</h3>
        <div class="title">${esc(qu.q)}</div>
        <div class="opts">${qu.options.map((o, i) => `<button data-act="pick" data-i="${i}" class="${q.picked == null ? '' : i === qu.answer ? 'right' : i === q.picked ? 'wrong' : ''}">${esc(o)}</button>`).join('')}</div>
        ${q.picked != null ? `<div class="answer"><b>${q.picked === qu.answer ? 'Correct.' : 'Not quite.'}</b> ${esc(qu.why)}</div><div class="row" style="margin-top:10px"><button class="btn pri" data-act="nextq">${q.qi + 1 < cp.questions.length ? 'Next question' : 'Finish and resume'}</button></div>` : ''}
      </div>`;
      return out;
    }

    const sec = S.nowTab || 'live';
    out += `<div class="seg" role="tablist">${[['live', 'Study'], ['outline', 'Outline'], ['check', 'Check'], ['recap', 'Recap']].map(([k, l]) => `<button role="tab" aria-selected="${sec === k}" class="${sec === k ? 'on' : ''}" data-act="nowTab" data-k="${k}">${l}</button>`).join('')}</div>`;
    if (sec === 'recap') return out + recapView(id);

    const needBuild = () => `<div class="card"><h3>Structure</h3><p class="small" style="margin:0 0 10px">${S.settings.key ? 'Generate outline, hard terms, and checkpoints from the transcript.' : 'Add an AI API key in Settings (⚙) to build the outline, key terms, and checkpoints.'}</p><button class="btn pri" data-act="build">Build structure</button>` +
      (S.needPaste || !S.tx ? `<div style="margin-top:12px"><textarea data-bind="paste" placeholder="Paste transcript here if YouTube captions are unavailable">${esc(S.draft.paste)}</textarea><div class="row" style="margin-top:6px"><button class="btn sm" data-act="usePaste">Use pasted transcript</button></div></div>` : '') + `</div>`;

    if (sec === 'live') {
      if (S.prep && S.prep.terms.some(x => x.t != null)) {
        const list = liveTerms();
        S.liveKey = list.map(x => x.term).join('|') + '#' + S.openTerm;
        out += `<div class="card"><h3>Words & phrases in this part</h3><div id="live">${liveHTML(list)}</div></div>`;
      } else if (!S.prep) {
        out += needBuild();
      }
      out += `<div class="card"><h3>Simplify something</h3>
        <input type="text" data-bind="term" value="${esc(S.draft.term)}" placeholder="Enter a word or phrase (or leave blank for current section)">
        <div class="row" style="margin-top:10px"><button class="btn pri" data-act="explain">${S.draft.term.trim() ? 'Explain word' : 'Simplify current section'}</button></div>
        ${S.simp ? `<div class="answer"><b>${esc(S.simp.head)}</b>\n${esc(S.simp.text)}</div>` : ''}</div>`;
    } else if (sec === 'outline') {
      if (!S.prep) out += needBuild();
      else {
        const p = S.prep;
        out += `<div class="card"><h3>What this video teaches</h3><p class="lede">${esc(p.summary)}</p></div>
          <div class="card"><h3>Outline</h3><ol class="outline">${p.outline.map(o => `<li class="${o.t < (n.t || 0) - 5 ? 'past' : ''}"><button data-act="seek" data-t="${o.t}"><span class="ts">${clock(o.t)}</span><span>${esc(o.title)}</span></button></li>`).join('')}</ol></div>
          ${p.terms.length ? `<div class="card"><h3>Key terms (${p.terms.length})</h3><dl class="terms">${p.terms.map(t => `<div><dt>${esc(t.term)}</dt><dd>${esc(t.simple)}</dd></div>`).join('')}</dl></div>` : ''}`;
      }
    } else {
      const done = v.cpDone || {}, ex = v.explain;
      if (S.prep) {
        out += `<div class="card"><h3>Checkpoints</h3><div class="row between"><span class="cps small">${S.prep.checkpoints.map((c, i) => `<b class="${done[i] ? 'done' : ''}" title="${clock(c.t)}"></b>`).join('')}</span><button class="btn" data-act="test">Test me now</button></div><p class="small muted" style="margin:8px 0 0">Checkpoints trigger automatically during playback or when you tap Test me now.</p></div>`;
      } else out += needBuild();
      out += `<div class="card"><h3>Explain it back</h3><textarea data-bind="explain" placeholder="In your own words: what did this video teach?">${esc(S.draft.explain)}</textarea>
        <div class="row" style="margin-top:10px"><button class="btn pri" data-act="grade">Grade my explanation</button></div>
        ${ex ? `<div class="answer"><div class="row between"><span class="score">${ex.score}<span class="small"> / 100</span></span><span class="small">${new Date(ex.ts).toLocaleDateString()}</span></div>${ex.got.length ? `<div style="margin-top:8px"><b>You got</b><ul class="plain">${ex.got.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}${ex.missed.length ? `<div style="margin-top:8px"><b>You missed</b><ul class="plain">${ex.missed.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}<div style="margin-top:8px">${esc(ex.feedback)}</div></div>` : ''}</div>`;
      out += `<div class="card"><h3>This video</h3><label>Track<select data-move="${id}">${[...new Set([...S.tracks, v.track])].map(t => `<option${t === v.track ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select></label>
        <div class="row"><button class="btn danger sm" data-act="notIt">Not learning: remove</button>${S.prep ? '<button class="btn sm" data-act="build">Rebuild structure</button>' : ''}</div></div>`;
    }
    return out;
  }

  // ---------- View: Clean YouTube ----------
  async function runYouTubeSearch(query) {
    const q = String(query || '').trim();
    if (!q) return;
    S.yt.query = q;
    S.yt.loading = true;
    S.yt.error = '';
    S.yt.searched = q;
    render();
    try {
      const raw = await rtSearch(q, { anonymous: true });
      S.yt.results = (raw || []).filter(v => v && v.id && v.len > 60 && !/#shorts\b/i.test(v.title || ''));
    } catch (e) {
      S.yt.error = e?.message || 'YouTube search failed.';
      S.yt.results = [];
    } finally {
      S.yt.loading = false;
      render();
    }
  }

  function viewYouTube() {
    const thumbMode = S.settings.yt_thumb_mode || 'plain';
    const interestTopics = (F.data?.interests || []).filter(t => t.state !== 'muted').map(t => t.label).slice(0, 6);
    const defaultTopics = ['Python tutorial', 'Machine learning', 'AI filmmaking', 'Linear algebra', 'Design systems'];
    const pills = interestTopics.length ? interestTopics : defaultTopics;

    let out = `<div class="card">
      <div class="row between" style="margin-bottom:8px">
        <div class="title">Clean YouTube</div>
        <button class="btn sm" data-act="focusYoutube">YouTube Web Focus ↗</button>
      </div>
      <div class="link-bar">
        <input type="text" id="ytSearchInput" value="${esc(S.yt.query)}" placeholder="Search lessons on YouTube (no Shorts, no algorithm)…">
        <button class="btn pri" data-act="ytSearchGo">Search</button>
      </div>
      <div class="chips" style="margin-top:10px">${pills.map(p => `<button class="chip sm" data-act="ytSearchPill" data-q="${esc(p)}">${esc(p)}</button>`).join('')}</div>
      <div class="seg" style="margin-top:10px" aria-label="Thumbnail mode">
        ${[['none', 'No thumbnails'], ['plain', 'Plain frames'], ['normal', 'Normal']].map(([k, l]) =>
          `<button class="${thumbMode === k ? 'on' : ''}" data-act="ytThumbMode" data-mode="${k}">${l}</button>`).join('')}
      </div>
    </div>`;

    if (S.yt.loading) {
      return out + `<div class="card"><p class="small">Searching YouTube for "${esc(S.yt.searched)}"…</p></div>`;
    }
    if (S.yt.error) {
      return out + `<div class="card"><p class="small" style="color:var(--bad)">${esc(S.yt.error)}</p></div>`;
    }
    if (!S.yt.results.length) {
      return out + `<div class="card"><div class="title">${S.yt.searched ? 'No regular videos found' : 'Search without the rabbit hole'}</div><p class="small">${S.yt.searched ? 'Try a broader search phrase.' : 'Type any topic above or tap one of your interests. Shorts are filtered out automatically, and you can hide clickbait thumbnails completely.'}</p></div>`;
    }

    out += `<div class="yt-list">` + S.yt.results.map(v => {
      const kind = typeof rtContext !== 'undefined' ? rtContext.video(v) : 'unknown';
      const isLearn = kind === 'learning';
      const inLib = !!S.v[v.id];
      const title = S.pt[v.id] || v.title;
      const thumbUrl = thumbMode === 'plain' ? `https://i.ytimg.com/vi/${v.id}/hq2.jpg` : thumbMode === 'normal' ? `https://i.ytimg.com/vi/${v.id}/mqdefault.jpg` : '';
      return `<article class="yt-card${isLearn ? ' yt-learning' : ''}">
        <div class="yt-row">
          ${thumbUrl ? `<div class="yt-thumb"><img src="${thumbUrl}" alt="" loading="lazy"></div>` : ''}
          <div class="yt-info">
            <div class="yt-title">${esc(title)}</div>
            <div class="small">${esc(v.channel || 'YouTube')} · ${dur(v.len)}${v.views ? ' · ' + esc(v.views) : ''}</div>
            <div class="yt-badges">
              ${isLearn ? '<span class="yt-badge good">Learning</span>' : '<span class="yt-badge">' + esc(rtContext.labels[kind] || 'Video') + '</span>'}
              ${inLib ? '<span class="yt-badge saved">In Library</span>' : ''}
            </div>
          </div>
        </div>
        <div class="row">
          <button class="btn pri sm" data-act="ytWatch" data-id="${v.id}">Watch & Study</button>
          ${inLib ? `<button class="btn sm" data-act="open" data-id="${v.id}">Open in Now</button>` : `<button class="btn sm" data-act="ytSave" data-id="${v.id}">+ Library</button>`}
        </div>
      </article>`;
    }).join('') + `</div>`;
    return out;
  }

  // ---------- View: Library ----------
  function viewLibrary() {
    const lib = S.lib.filter(id => S.learningChoices[id] === true || (S.learningChoices[id] !== false && !rtContext.entertainment(S.v[id]) && rtContext.video(S.v[id]) !== 'music'));
    const known = new Set(S.tracks);
    const tracks = [...S.tracks, ...new Set(lib.map(id => S.v[id].track).filter(t => !known.has(t)))];
    const shownTracks = S.libFilter === 'all' ? tracks : tracks.filter(t => t === S.libFilter);

    let out = `<div class="card"><div class="chips"><button class="chip${S.libFilter === 'all' ? ' on' : ''}" data-act="libFilter" data-track="all">All (${lib.length})</button>${tracks.map(t => `<button class="chip${S.libFilter === t ? ' on' : ''}" data-act="libFilter" data-track="${esc(t)}">${esc(t)}</button>`).join('')}</div></div>`;

    for (const t of shownTracks) {
      const ids = lib.filter(id => S.v[id].track === t), und = ids.filter(id => status(id) === 'understood').length;
      out += `<details class="card trk" open><summary><span>${esc(t)}</span><span class="small">${und}/${ids.length} understood${!ids.length && S.tracks.length > 1 ? ` <button class="btn x" data-act="delTrack" data-name="${esc(t)}">×</button>` : ''}</span></summary>` +
        (ids.length ? ids.map(id => {
          const v = S.v[id], st = status(id), u = U(id), d = (S.w[id] && S.w[id].dur) || v.dur;
          return `<div class="vrow"><span class="dot ${st}"></span><div class="t" data-act="open" data-id="${id}"><div>${esc(vt(id))}</div><div class="small muted">${esc(STATUS[st])}${d ? ' · ' + clock(d) : ''}${u != null ? ' · ' + u + '%' : ''}</div></div>
            <select style="width:auto;min-height:36px;padding:4px 8px;font-size:12px" data-move="${id}" aria-label="Move track">${tracks.map(tr => `<option${tr === v.track ? ' selected' : ''}>${esc(tr)}</option>`).join('')}</select>
            <button class="btn x" data-act="remove" data-id="${id}" title="Remove">×</button></div>`;
        }).join('') : `<p class="small muted" style="margin:8px 0 0">No videos yet.</p>`) + `</details>`;
    }

    out += `<div class="card"><h3>Add videos</h3><textarea data-bind="links" placeholder="Paste YouTube links, one per line">${esc(S.draft.links)}</textarea>
      <div class="row" style="margin-top:8px"><select class="grow" data-bind="track">${tracks.map(t => `<option${t === (S.draft.track || S.tracks[0]) ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select><button class="btn pri" data-act="addLinks">Add</button></div></div>
      <div class="card"><h3>New track</h3><div class="row"><input id="newTrack" class="grow" type="text" placeholder="e.g. Python fundamentals"><button class="btn" data-act="addTrack">Add track</button></div></div>`;
    return out;
  }

  // ---------- Tutor ----------
  const activePlan = () => S.plans.find(p => p.id === S.planActive) || S.plans[0] || null;
  const planVideos = p => p.modules.flatMap(m => m.videos);
  const LEVELS = { beginner: 'a complete beginner', some: 'someone with some experience who wants to fill the gaps', advanced: 'advanced and wants depth' };

  async function tutorBuild() {
    const T = S.tutor, goal = T.goal.trim();
    if (goal.length < 8) throw new Error('Say what you want to learn in a sentence or two.');
    if (!S.settings.key) throw new Error('Add your AI API key in Settings (⚙) first.');
    const lvl = LEVELS[T.level] || LEVELS.beginner, mins = Math.max(5, Number(T.mins) || 30);
    setMsg('busy', 'Designing the curriculum…');
    const sys = 'You are an expert teacher who designs self-study curricula that use YouTube videos. Reply with one valid JSON object and nothing else.';
    const c = parseJSON(await ai(sys, `A learner wants this: "${goal}". They are ${lvl} and can study about ${mins} minutes a day.\n${memPrompt()}\nDesign the curriculum. Return JSON: {"topic": "plan title, at most 6 words", "summary": "two sentences on what they will be able to do at the end, in ${S.settings.lang || 'simple English'}", "modules": [4 to 7 items in the order they should be learned, each {"title": "module title", "why": "one sentence on why it comes here", "queries": ["one or two YouTube search queries that would find a good teaching video for this module: specific, plain words, no clickbait"]}]}.`, 2500));
    const mods = (c.modules || []).filter(m => m && m.title && Array.isArray(m.queries) && m.queries.length).slice(0, 7);
    if (mods.length < 2) throw new Error('The AI did not return a usable curriculum. Try again.');

    const total = mods.reduce((a, m) => a + Math.min(2, m.queries.length), 0);
    const seen = new Set(), cand = [];
    let n = 0, ok = 0, lastErr = null;
    for (const m of mods) {
      const list = [];
      for (const q of m.queries.slice(0, 2)) {
        setMsg('busy', `Searching YouTube: ${q} (${++n} of ${total})…`);
        try {
          for (const v of await rtSearch(String(q))) {
            if (!seen.has(v.id) && v.len >= 180 && v.len <= 8 * 3600) { seen.add(v.id); list.push(v); }
          }
          ok++;
        } catch (e) { lastErr = e; }
        await wait(300);
      }
      cand.push(list.slice(0, 10));
    }
    if (!ok) throw new Error('YouTube search failed: ' + (lastErr?.message || 'no response'));

    setMsg('busy', 'Choosing the best lessons…');
    const lines = cand.map((l, i) => `MODULE ${i + 1}: ${mods[i].title} (${mods[i].why || ''})\n` + (l.length ? l.map(v => `${v.id} | ${v.title} | ${v.channel} | ${Math.round(v.len / 60)} min | ${v.views} | ${v.age} | ${(v.snip || '').slice(0, 140)}`).join('\n') : '(no results)')).join('\n\n');
    const pick = parseJSON(await ai('You pick the best videos for a self-study plan. Reply with one valid JSON object and nothing else.',
      `Learner goal: "${goal}". Level: ${lvl}. Time: ${mins} minutes a day.\n${memPrompt()}\n\nFor each module pick 1 to 3 videos from ITS OWN list only, using the ids exactly.\n\n${lines}\n\nReturn JSON: {"modules": [{"module": 1, "picks": [{"id": "...", "why": "one short sentence on why this one"}]}]}`, 2500));

    const modules = [];
    mods.forEach((m, i) => {
      const row = (pick.modules || []).find(x => Number(x.module) === i + 1) || (pick.modules || [])[i];
      const byId = new Map(cand[i].map(v => [v.id, v]));
      const videos = ((row && row.picks) || []).filter(p => p && byId.has(p.id)).slice(0, 3).map(p => {
        const v = byId.get(p.id);
        return { id: v.id, title: v.title, channel: v.channel, len: v.len, why: String(p.why || '').slice(0, 160) };
      });
      modules.push({ title: String(m.title), why: String(m.why || ''), queries: m.queries.slice(0, 2), videos });
    });

    const topic = String(c.topic || goal).slice(0, 60), track = 'Plan: ' + topic;
    if (!S.tracks.includes(track)) { S.tracks.push(track); await set({ tracks: S.tracks }); }
    for (const m of modules) for (const v of m.videos) await addVideo(v.id, { title: v.title, channel: v.channel, dur: v.len, topic }, track);
    const plan = { id: 'p' + Date.now(), topic, goal, level: T.level, mins, summary: String(c.summary || ''), created: Date.now(), modules };
    S.plans.unshift(plan); S.planActive = plan.id; S.tutor.form = false; S.tutor.goal = '';
    await set({ plans: S.plans, plan_active: plan.id });
  }

  function viewTutor() {
    const p = activePlan(), T = S.tutor, form = !p || T.form;
    let out = '';
    if (form) {
      out += `<div class="card"><h3>What do you want to learn?</h3>
        <textarea data-tbind="goal" placeholder="e.g. Build a REST API in Python with FastAPI. I know basic Python.">${esc(T.goal)}</textarea>
        <div class="row" style="margin-top:8px">
          <label class="grow">Level<select data-tbind="level">${Object.entries({ beginner: 'Beginner', some: 'Some experience', advanced: 'Advanced' }).map(([k, l]) => `<option value="${k}"${T.level === k ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
          <label style="width:120px">Minutes / day<input type="number" min="5" max="600" data-tbind="mins" value="${esc(T.mins)}"></label>
        </div>
        <div class="row"><button class="btn pri" data-act="tutorBuild">Build my plan</button>${p ? '<button class="btn" data-act="tutorForm">Cancel</button>' : ''}</div>
        <p class="small muted" style="margin:8px 0 0">Your AI designs the curriculum, Retain searches YouTube for each module, and picks the best videos.</p></div>`;
    }
    if (p && !form) {
      const vids = planVideos(p), done = v => ['watched', 'understood'].includes(status(v.id)), und = vids.filter(v => status(v.id) === 'understood').length, left = vids.filter(v => !done(v)), next = left[0];
      out += `<div class="card"><div class="row between"><div class="title">${esc(p.topic)}</div>${S.plans.length > 1 ? `<select style="width:auto" data-plan="1">${S.plans.map(x => `<option value="${x.id}"${x.id === p.id ? ' selected' : ''}>${esc(cut(x.topic, 26))}</option>`).join('')}</select>` : ''}</div>
        <div class="sub">${esc(p.summary)}</div><div class="bar"><i style="width:${vids.length ? (100 * (vids.length - left.length)) / vids.length : 0}%"></i></div>
        <div class="row between small"><span>${vids.length - left.length} of ${vids.length} watched · ${und} understood</span><span>${left.length ? longDur(left.reduce((a, v) => a + (v.len || 0), 0)) + ' left' : 'Plan finished'}</span></div></div>`;
      if (next) {
        out += `<div class="card next"><h3>Next up</h3><div class="vrow" style="border:0;padding:0"><div class="t" data-act="open" data-id="${next.id}"><div style="white-space:normal">${esc(vt(next.id))}</div><div class="small muted">${esc(next.channel)} · ${clock(next.len)}${next.why ? ' · ' + esc(next.why) : ''}</div></div><button class="btn pri" data-act="open" data-id="${next.id}">Watch</button></div></div>`;
      }
      out += `<div class="card">` + p.modules.map((m, i) => `<div class="mod"><div class="mt">${i + 1}. ${esc(m.title)}</div><div class="small muted">${esc(m.why)}</div>` +
        m.videos.map(v => { const st = status(v.id); return `<div class="vrow" style="border:0;padding:8px 0 0"><span class="dot ${st}"></span><div class="t" data-act="open" data-id="${v.id}"><div>${esc(vt(v.id))}</div><div class="small muted">${esc(v.channel)} · ${clock(v.len)}</div></div></div>`; }).join('') +
        (m.queries?.length ? `<div class="row" style="margin-top:6px">${m.queries.map(q => `<button class="btn sm" data-act="ytSearchExt" data-q="${esc(q)}">Search YouTube: ${esc(cut(q, 26))} ↗</button>`).join('')}</div>` : '') +
        `</div>`).join('') + `</div>
        <div class="row"><button class="btn pri" data-act="tutorForm">New plan</button><button class="btn danger" data-act="delPlan">${S.confirmDel ? 'Tap again to delete plan' : 'Delete plan'}</button></div>`;
    }
    return out;
  }

  // ---------- Stats & Digital Wellbeing ----------
  const SLOTS = ['#d8fa78', '#6be08e', '#f4b942', '#5cc8ff', '#d49eff', '#ff9f6e', '#76e4d8', '#b5c0ae'];
  const DRIFT = '#7f8c78';
  const DW_COLORS = { learn: '#d8fa78', youtube: '#5cc8ff', drift: '#ff7b72' };
  const DW_APPS = {
    instagram: { name: 'Instagram', icon: 'I', color: '#e1306c' },
    x:         { name: 'X / Twitter', icon: 'X', color: '#94a3b8' },
    tiktok:    { name: 'TikTok', icon: 'T', color: '#25f4ee' },
    reddit:    { name: 'Reddit', icon: 'R', color: '#ff4500' },
    facebook:  { name: 'Facebook', icon: 'F', color: '#1877f2' },
    youtube:   { name: 'YouTube', icon: 'Y', color: '#ff3b30' }
  };
  const trackColor = t => { const i = S.tracks.indexOf(t); return i < 0 ? DRIFT : SLOTS[i % SLOTS.length]; };

  function buildWellbeingRing({ learnSec = 0, ytSec = 0, driftSec = 0, goalSec = 1800, compact = false, dayLabel = 'Today' }) {
    const size = compact ? 96 : 196;
    const stroke = compact ? 9 : 14;
    const cx = size / 2;
    const r = cx - stroke;
    const C = 2 * Math.PI * r;
    const totalScreen = learnSec + ytSec + driftSec;
    const denom = Math.max(goalSec, totalScreen, 1);
    const segments = [
      { key: 'learn', label: 'Learning', sec: learnSec, color: DW_COLORS.learn },
      { key: 'youtube', label: 'YouTube', sec: ytSec, color: DW_COLORS.youtube },
      { key: 'drift', label: 'Social Drift', sec: driftSec, color: DW_COLORS.drift }
    ].filter(s => s.sec > 0);
    const gap = segments.length > 1 ? (compact ? 6 : 8) : 0;

    let accLen = 0;
    const arcs = segments.map(seg => {
      const rawLen = (seg.sec / denom) * C;
      const len = Math.max(compact ? 3 : 4, rawLen - gap);
      const startDeg = -90 + (accLen / C) * 360;
      const targetOffset = Math.max(0, C - len);
      accLen += rawLen;
      return `<circle class="dw-ring-arc" cx="${cx}" cy="${cx}" r="${r}" stroke="${seg.color}" stroke-width="${stroke}" stroke-dasharray="${C} ${C}" stroke-dashoffset="${targetOffset}" data-circ="${C.toFixed(2)}" data-offset="${targetOffset.toFixed(2)}" transform="rotate(${startDeg.toFixed(2)} ${cx} ${cx})" />`;
    }).join('');

    const goalMin = Math.max(5, Number(S.settings.goal) || 30);
    const goalMet = learnSec >= goalSec;
    const readout = learnSec > 0 && learnSec < 60 ? `${Math.round(learnSec)}s` : dur(learnSec);

    return `<div class="dw-ring-wrap${compact ? ' compact' : ''}">
      <svg class="dw-ring-svg" viewBox="0 0 ${size} ${size}" role="img" aria-label="${esc(dayLabel)} screen time and learning ring">
        <circle class="dw-ring-track" cx="${cx}" cy="${cx}" r="${r}" stroke-width="${stroke}" />
        ${arcs}
      </svg>
      <div class="dw-ring-center">
        <div class="dw-ring-val">${readout}</div>
        <div class="dw-ring-sub">${compact ? 'today' : 'learning'}</div>
        ${compact ? '' : `<div class="dw-ring-goal">Goal ${goalMin}m${goalMet ? ' ✓' : ''}</div>`}
      </div>
    </div>`;
  }

  function buildWellbeingHero({ learnSec = 0, ytSec = 0, driftSec = 0, compact = false, dayLabel = 'Today' }) {
    const goalMin = Math.max(5, Number(S.settings.goal) || 30);
    const goalSec = goalMin * 60;
    const pct = Math.min(100, Math.round((100 * learnSec) / goalSec));
    const st = streak();
    const ring = buildWellbeingRing({ learnSec, ytSec, driftSec, goalSec, compact, dayLabel });

    if (compact) {
      const blockerOn = window.isDriftGuardRunning();
      return `<section class="card dw-hero dw-hero-compact">
        <div class="dw-compact-row">
          ${ring}
          <div class="dw-compact-body">
            <div class="row between">
              <span class="dw-pill-accent">Digital Wellbeing · ${pct}% goal</span>
              ${st ? `<span class="small">${st}d streak</span>` : ''}
            </div>
            <div class="dw-mini-legend">
              <span><i class="dw-dot" style="background:${DW_COLORS.learn}"></i>Learn ${dur(learnSec)}</span>
              <span><i class="dw-dot" style="background:${DW_COLORS.youtube}"></i>YT ${dur(ytSec)}</span>
              <span><i class="dw-dot" style="background:${DW_COLORS.drift}"></i>Drift ${dur(driftSec)}</span>
            </div>
            <div class="row between">
              <span class="small muted">Goal ${goalMin}m${blockerOn ? ' · Blocker active' : ''}</span>
              <button class="btn sm" data-act="tab" data-tab="stats">Wellbeing →</button>
            </div>
          </div>
        </div>
      </section>`;
    }

    return `<section class="card dw-hero">
      <div class="row between dw-hero-head">
        <div>
          <h2 class="wbh" style="margin:0">Digital Wellbeing</h2>
          <div class="small">${esc(dayLabel)} · ${pct}% of ${goalMin}m learning goal</div>
        </div>
        ${st ? `<span class="dw-pill-accent">${st} ${st === 1 ? 'day' : 'days'} streak</span>` : `<span class="dw-pill-accent">Goal ${goalMin}m</span>`}
      </div>
      ${ring}
      <div class="dw-legend">
        <div class="dw-legend-item">
          <div class="dw-legend-top"><i class="dw-dot" style="background:${DW_COLORS.learn}"></i><span>Learning</span></div>
          <div class="dw-legend-val">${fineDur(learnSec)}</div>
        </div>
        <div class="dw-legend-item">
          <div class="dw-legend-top"><i class="dw-dot" style="background:${DW_COLORS.youtube}"></i><span>YouTube</span></div>
          <div class="dw-legend-val">${fineDur(ytSec)}</div>
        </div>
        <div class="dw-legend-item">
          <div class="dw-legend-top"><i class="dw-dot" style="background:${DW_COLORS.drift}"></i><span>Social Drift</span></div>
          <div class="dw-legend-val">${fineDur(driftSec)}</div>
        </div>
      </div>
    </section>`;
  }

  function weekChart(ds, sel) {
    const W = 340, H = 132, L = 42, R = 336, T = 16, B = 104, band = (R - L) / ds.length, bw = Math.min(26, band - 12);
    const top = Math.max(...ds.map(d => d.learn / 3600), 0.5), step = top <= 1 ? 0.5 : top <= 3 ? 1 : 2;
    const max = Math.ceil(top / step) * step + (top % step > step * 0.8 ? step : 0);
    const y = h => B - (h / max) * (B - T);
    let g = `<text x="7" y="${(T + B) / 2}" text-anchor="middle" transform="rotate(-90 7 ${(T + B) / 2})">Hours</text>`;
    for (let h = 0; h <= max + 1e-9; h += step) g += `<line class="grid" x1="${L}" x2="${R}" y1="${y(h)}" y2="${y(h)}"/><text x="${L - 4}" y="${y(h) + 3}" text-anchor="end">${h.toFixed(1)} h</text>`;
    ds.forEach((d, i) => {
      const x = L + i * band + (band - bw) / 2, hrs = d.learn / 3600, yy = y(hrs);
      if (B - yy >= 0.5) g += `<rect x="${x}" y="${yy}" width="${bw}" height="${B - yy}" rx="4" fill="var(--wb)"/>`;
      g += `<text class="val" x="${x + bw / 2}" y="${yy - 4}" text-anchor="middle">${hrs.toFixed(1)}</text>`;
      g += `<text class="${i === sel ? 'sel' : ''}" x="${x + bw / 2}" y="${B + 13}" text-anchor="middle">${d.date.toLocaleDateString(undefined, { weekday: 'short' })}</text>`;
      if (i === sel) g += `<rect x="${x}" y="${B + 18}" width="${bw}" height="2" rx="1" fill="var(--wb)"/>`;
      g += `<rect class="hit" data-act="pickDay" data-i="${i}" x="${L + i * band}" y="${T - 10}" width="${band}" height="${B - T + 30}"/>`;
    });
    return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Learning hours last 7 days">${g}</svg>`;
  }

  function donut(parts, total) {
    const W = 340, H = 200, cx = 170, cy = 100, r = 64, C = 2 * Math.PI * r, gap = parts.length > 1 ? 4 : 0;
    let acc = 0, g = '';
    for (const p of parts) {
      const len = C * p.sec / total, mid = ((acc + len / 2) / C) * 2 * Math.PI - Math.PI / 2;
      g += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${p.color}" stroke-width="13" stroke-dasharray="${Math.max(1, len - gap)} ${C}" stroke-dashoffset="${-acc}" transform="rotate(-90 ${cx} ${cy})"/>`;
      if (p.sec / total >= 0.08) {
        const lx = cx + Math.cos(mid) * (r + 16), ly = cy + Math.sin(mid) * (r + 16) + 3, c = Math.cos(mid);
        g += `<text class="lab" x="${lx}" y="${ly}" text-anchor="${c > 0.25 ? 'start' : c < -0.25 ? 'end' : 'middle'}">${esc(cut(p.label, 14))}</text>`;
      }
      acc += len;
    }
    return `<svg class="chart donut" viewBox="0 0 ${W} ${H}" role="img" aria-label="Share of time by video">${g}</svg>`;
  }

  function viewStats() {
    const ds = lastDays(7), sel = Math.max(0, Math.min(6, 6 - (S.statBack || 0))), d = ds[sel], rec = S.days[d.k] || {};
    const todayRec = ds[6];
    const goalSec = Math.max(5, Number(S.settings.goal) || 30) * 60;
    const totalLearnAll = Object.values(S.days).reduce((a, x) => a + (x?.learn || 0), 0);

    const nativeUsage = window.getNativeAppUsageToday();
    const nativeApps = nativeUsage?.apps || {};
    const socialDriftSec = Number(nativeUsage?.driftTotalSec) || 0;
    const ytNativeSec = Number(nativeApps.youtube) || 0;

    const rows = Object.entries(rec.vids || {}).map(([id, sec]) => ({ id, sec, v: S.v[id] })).sort((a, b) => b.sec - a.sec)
      .map(r => ({ ...r, label: r.v ? vt(r.id) : 'Removed video', track: r.v ? r.v.track : null, color: r.v ? trackColor(r.v.track) : DRIFT }));
    const total = d.learn + d.drift;

    const by = {};
    for (const r of rows) by[r.track || 'Removed'] = (by[r.track || 'Removed'] || 0) + r.sec;
    const cats = Object.entries(by).map(([name, sec]) => ({ name, sec, color: trackColor(name) })).sort((a, b) => b.sec - a.sec);
    if (d.drift) cats.push({ name: 'Drift', sec: d.drift, color: DRIFT });
    const strip = total ? `<div class="strip">${cats.map(c => `<span style="flex:${c.sec} 0 0;background:${c.color}">${c.sec / total >= 0.16 ? esc(c.name) : ''}</span>`).join('')}</div>` : '';

    const parts = rows.slice(0, 4).map(r => ({ label: r.label, sec: r.sec, color: r.color }));
    const rest = rows.slice(4).reduce((a, r) => a + r.sec, 0);
    if (rest) parts.push({ label: 'Other', sec: rest, color: '#8a9684' });
    if (d.drift) parts.push({ label: 'Drift', sec: d.drift, color: DRIFT });

    const wl = ds.reduce((a, x) => a + x.learn, 0), wd = ds.reduce((a, x) => a + x.drift, 0);
    const us = S.lib.map(U).filter(x => x != null), avg = us.length ? Math.round(us.reduce((a, b) => a + b, 0) / us.length) : null, st = streak();
    const dayName = (sel === 6 ? 'Today, ' : sel === 5 ? 'Yesterday, ' : '') + d.date.toLocaleDateString(undefined, sel >= 5 ? { weekday: 'long' } : { weekday: 'long', day: 'numeric', month: 'short' });
    const maxSec = Math.max(d.drift, ...rows.map(r => r.sec), 1);

    let out = buildWellbeingHero({
      learnSec: d.learn,
      ytSec: sel === 6 ? ytNativeSec : 0,
      driftSec: d.drift + (sel === 6 ? socialDriftSec : 0),
      compact: false,
      dayLabel: dayName
    });

    out += `<div class="card"><div class="row between"><h3>Today vs daily goal</h3><span class="small dw-stat-val">${fineDur(todayRec.learn)} / ${S.settings.goal || 30}m</span></div>
      <div class="bar"><i style="width:${Math.min(100, Math.round((100 * todayRec.learn) / goalSec))}%"></i></div>
      <div class="row between small"><span>Total all-time: ${longDur(totalLearnAll)}</span><span>${S.lib.length} saved lessons</span></div></div>`;

    const isBlockerActive = window.isDriftGuardRunning();
    const hasNativeBridge = typeof window.RetainAndroid?.hasUsageAccess === 'function';
    const hasWellbeingLauncher = typeof window.RetainAndroid?.openDigitalWellbeing === 'function';
    out += `<div class="card">
      <div class="row between" style="margin-bottom:8px">
        <div class="title">Focus &amp; Social Blocker</div>
        <span class="dw-status-pill ${isBlockerActive ? 'active' : 'paused'}">${isBlockerActive ? 'Active' : 'Paused'}</span>
      </div>
      <p class="small" style="margin:0">Automatically shows a full-screen Retain focus prompt over Instagram, X, TikTok, Reddit, and Facebook so feeds stay intentional.</p>`;
    if (hasNativeBridge) {
      const hasUsage = window.hasUsageAccess();
      const hasOverlay = window.hasOverlayPermission();
      out += `<div class="dw-step-pills">
        <button class="dw-step-pill ${hasUsage ? 'done' : 'need'}" data-act="grantUsageAccess">${hasUsage ? '✓ Usage Access' : '1. Usage Access'}</button>
        <button class="dw-step-pill ${hasOverlay ? 'done' : 'need'}" data-act="grantOverlayPermission">${hasOverlay ? '✓ Appear on Top' : '2. Appear on Top'}</button>
      </div>
      <div class="row">
        <button class="btn sm ${isBlockerActive ? 'danger' : 'pri'}" data-act="toggleDriftGuard">${isBlockerActive ? 'Stop Blocker' : 'Start Blocker'}</button>
        <button class="btn sm" data-act="refreshStats">Refresh</button>
        ${hasWellbeingLauncher ? '<button class="btn sm" data-act="openDigitalWellbeing">Open Digital Wellbeing ↗</button>' : ''}
      </div>`;
    } else if (hasWellbeingLauncher) {
      out += `<div class="row" style="margin-top:10px"><button class="btn sm" data-act="openDigitalWellbeing">Open Digital Wellbeing ↗</button></div>`;
    }
    out += `</div>`;

    out += `<div class="card"><div class="row between"><h3>App timers &amp; usage today</h3>${nativeUsage ? `<button class="btn sm" data-act="refreshStats">Refresh</button>` : ''}</div>`;
    if (nativeUsage && nativeUsage.granted) {
      const entries = Object.entries(nativeApps).filter(([, sec]) => Number(sec) > 0).sort((a, b) => b[1] - a[1]);
      const maxAppSec = Math.max(...entries.map(([, sec]) => Number(sec) || 0), 60);
      out += `<div class="sub" style="margin-bottom:6px">Social drift today: <b class="dw-stat-val">${fineDur(socialDriftSec)}</b></div>` +
        (entries.length
          ? `<div class="dw-app-list">` + entries.map(([k, sec]) => {
            const meta = DW_APPS[k] || { name: k, icon: String(k || '?').slice(0, 1).toUpperCase(), color: '#94a3b8' };
            const pct = Math.min(100, Math.round((100 * sec) / maxAppSec));
            return `<div class="dw-app-row">
              <div class="dw-app-badge" style="color:${meta.color};background:color-mix(in srgb, ${meta.color} 18%, var(--surface2));border-color:color-mix(in srgb, ${meta.color} 42%, transparent)">${esc(meta.icon)}</div>
              <div class="dw-app-meta">
                <div class="dw-app-top">
                  <span class="dw-app-name">${esc(meta.name)}</span>
                  <span class="dw-app-time">${fineDur(sec)}</span>
                </div>
                <div class="dw-bar"><i class="dw-bar-fill" style="width:${pct}%;background:${meta.color}"></i></div>
              </div>
            </div>`;
          }).join('') + `</div>`
          : '<p class="small muted">No social or YouTube app usage recorded yet today.</p>');
    } else if (hasNativeBridge) {
      out += `<p class="small">Grant Usage Access so Retain can measure time spent in Instagram, X, TikTok, Reddit, Facebook, and YouTube.</p>
        <div class="row"><button class="btn pri sm" data-act="grantUsageAccess">Grant Usage Access</button><button class="btn sm" data-act="refreshStats">Check again</button></div>`;
    } else {
      out += `<p class="small muted">Native Android app usage tracking activates inside the Android app.</p>`;
    }
    out += `<div class="row" style="margin-top:14px">
        <button class="btn sm" data-act="focusYoutube">YouTube Focus (No Shorts) ↗</button>
        <button class="btn sm" data-act="focusSocial" data-url="https://www.instagram.com/">Ugly Instagram ↗</button>
        <button class="btn sm" data-act="focusSocial" data-url="https://x.com/">Ugly X ↗</button>
        <button class="btn sm" data-act="focusSocial" data-url="https://www.reddit.com/">Ugly Reddit ↗</button>
      </div></div>`;

    out += `<div class="card"><h2 class="wbh">Last 7 days</h2>${weekChart(ds, sel)}${strip}
      <div class="wbtotal">${longDur(d.learn)}</div>
      <div class="daynav"><button class="navb" data-act="day" data-d="1" ${sel === 0 ? 'disabled' : ''}>&lt;</button><span>${dayName}</span><button class="navb" data-act="day" data-d="-1" ${sel === 6 ? 'disabled' : ''}>&gt;</button></div>` +
      (!total ? `<p class="small muted" style="text-align:center;margin:12px 0">Nothing tracked on this day.</p>` : donut(parts, total) + `<table class="utable"><thead><tr><th>Video</th><th>Track</th><th class="c-d">Time</th></tr></thead><tbody>` +
        rows.map(r => `<tr${r.v ? ` data-act="open" data-id="${r.id}"` : ''}><td><div class="ut">${esc(r.label)}</div>${r.v ? `<div class="small muted">${U(r.id) == null ? 'Not checked' : U(r.id) + '%'} · ${Math.round(cov(r.id) * 100)}% covered</div>` : ''}<div class="ubar"><i style="width:${(100 * r.sec) / maxSec}%"></i></div></td><td class="c-t"><span class="pill" style="background:${r.color}">${esc(r.track || 'Removed')}</span></td><td class="c-d">${fineDur(r.sec)}</td></tr>`).join('') +
        (d.drift ? `<tr><td><div class="ut">Non-learning / Drift</div><div class="ubar"><i style="width:${(100 * d.drift) / maxSec}%"></i></div></td><td class="c-t"><span class="pill" style="background:${DRIFT}">Drift</span></td><td class="c-d">${fineDur(d.drift)}</td></tr>` : '') + `</tbody></table>`) + `</div>`;

    const ml = memLists();
    const focusWithNative = wl + wd + (sel === 6 ? socialDriftSec : 0);

    out += `<div class="card"><div class="wbfacts"><div><b>${st} ${st === 1 ? 'day' : 'days'}</b><span>Streak</span></div><div><b>${avg == null ? '–' : avg + '%'}</b><span>Understanding</span></div><div><b>${focusWithNative ? Math.round((100 * wl) / focusWithNative) + '%' : '–'}</b><span>Focus (7d)</span></div></div>
      <h2 class="wbh2">Track progress</h2>` +
      (S.tracks.map(t => {
        const ids = S.lib.filter(id => S.v[id]?.track === t);
        if (!ids.length) return '';
        const und = ids.filter(id => status(id) === 'understood').length;
        return `<div class="urow"><div class="uh"><span>${esc(t)}</span><span class="small dw-stat-val">${und}/${ids.length} understood</span></div><div class="ubar"><i style="width:${(100 * und) / ids.length}%;background:${trackColor(t)}"></i></div></div>`;
      }).join('') || '<p class="small muted">Add lessons to tracks to see progress here.</p>') + `</div>`;

    out += `<div class="card"><h2 class="wbh2">Vocabulary memory</h2><div class="wbfacts"><div><b>${ml.known.length}</b><span>Known</span></div><div><b>${ml.learning.length}</b><span>Learning</span></div><div><b>${pace().level}</b><span>Pace</span></div></div>
      ${ml.learning.length ? `<div class="chips">${ml.learning.slice(0, 30).map(k => `<button class="chip" data-act="know" data-term="${esc(k)}">${esc(k)} ✓</button>`).join('')}</div>` : ''}
      <div class="row" style="margin-top:10px"><button class="btn sm danger" data-act="forget">${S.confirmForget ? 'Tap again to clear word memory' : 'Clear word memory'}</button></div></div>`;
    return out;
  }

  // ---------- Settings ----------
  function viewSettings() {
    const s = S.settings;
    return `<div class="card"><h3>AI provider</h3>
      <label>Provider<select id="setProvider" data-set="provider">
        <option value="muse"${s.provider === 'muse' ? ' selected' : ''}>Meta Muse (Muse Spark)</option>
        <option value="gemini"${s.provider === 'gemini' ? ' selected' : ''}>Google Gemini (AI Studio)</option>
        <option value="anthropic"${s.provider === 'anthropic' ? ' selected' : ''}>Anthropic (Claude)</option>
        <option value="openai"${s.provider === 'openai' ? ' selected' : ''}>OpenAI-compatible (OpenAI, OpenRouter)</option>
      </select></label>
      <label>API key (stored locally on device)<input id="setKey" type="password" data-set="key" value="${esc(s.key)}" placeholder="Paste API key (LLM_... auto-selects Muse)"></label>
      <label>Model<input id="setModel" type="text" list="models" data-set="model" value="${esc(s.model)}"></label>
      <datalist id="models">
        <option value="muse-spark-1.3"><option value="muse-spark-1.1">
        <option value="gemini-3.5-flash"><option value="gemini-2.5-flash">
        <option value="claude-haiku-5-5"><option value="claude-sonnet-5-5">
        <option value="gpt-4o-mini"><option value="gpt-4o">
      </datalist>
      <label>Base URL (OpenAI-compatible only)<input type="text" data-set="base" value="${esc(s.base)}"></label>
      <div class="row" style="margin-bottom:12px">
        <button class="btn pri" data-act="saveSettings">Save settings</button>
        <button class="btn" data-act="testApiKey">Test API key</button>
      </div>
      ${S.apiTest ? `<div class="answer" style="margin-bottom:12px">${esc(S.apiTest)}</div>` : ''}
      <h3>Preferences</h3>
      <label>Explain things in<input type="text" data-set="lang" value="${esc(s.lang)}"></label>
      <label>How I like answers<textarea data-set="style" placeholder="e.g. concise, plain words, one concrete example">${esc(s.style)}</textarea></label>
      <label>Daily learning goal (minutes)<input type="number" min="5" max="600" data-set="goal" value="${esc(s.goal)}"></label>
      <label class="chk"><input type="checkbox" data-set="auto_build"${s.auto_build !== false ? ' checked' : ''}> Build outline & checkpoints automatically</label>
      <label class="chk"><input type="checkbox" data-set="feed_discovery"${s.feed_discovery !== false ? ' checked' : ''}> Automatically find YouTube lessons for interests</label>
      <h3>Focus & Drift Controls</h3>
      <label class="chk"><input type="checkbox" data-set="no_shorts"${s.no_shorts !== false ? ' checked' : ''}> Hide YouTube Shorts in Focus Browser</label>
      <label class="chk"><input type="checkbox" data-set="plain_thumbs"${s.plain_thumbs !== false ? ' checked' : ''}> Replace clickbait thumbnails with plain frames</label>
      <label class="chk"><input type="checkbox" data-set="ugly_on"${s.ugly_on !== false ? ' checked' : ''}> Ugly mode &amp; blocker on social feeds</label>
      <label class="chk"><input type="checkbox" data-set="guard_strict"${s.guard_strict ? ' checked' : ''}> Strict blocker (hide 2-min allow button on native apps)</label>
      ${[['ugly_instagram', 'Instagram'], ['ugly_facebook', 'Facebook'], ['ugly_x', 'X / Twitter'], ['ugly_tiktok', 'TikTok'], ['ugly_reddit', 'Reddit']].map(([k, l]) => `<label class="chk"><input type="checkbox" data-set="${k}"${s[k] !== false ? ' checked' : ''}> ${l}</label>`).join('')}
      <div class="row" style="margin:6px 0 10px">
        <button class="btn sm" data-act="focusYoutube">Launch YouTube Focus ↗</button>
        ${typeof window.RetainAndroid?.hasUsageAccess === 'function' ? `<button class="btn sm" data-act="grantUsageAccess">${window.hasUsageAccess() ? 'Usage Access ✓' : 'Grant Usage Access'}</button>` : ''}
        ${typeof window.RetainAndroid?.hasOverlayPermission === 'function' ? `<button class="btn sm" data-act="grantOverlayPermission">${window.hasOverlayPermission() ? 'Appear on Top ✓' : 'Allow Appear on Top'}</button>` : ''}
      </div>
      <button class="btn pri" data-act="saveSettings" style="margin-top:8px">Save</button>
    </div>
    <div class="card"><h3>Backup & reset</h3>
      <p class="small" style="margin:0 0 10px">${S.bytes == null ? '' : 'Storage used: ' + (S.bytes / 1048576).toFixed(2) + ' MB. '}API keys are omitted from exported backups.</p>
      <div class="row">
        <button class="btn" data-act="exportData">Export JSON</button>
        <label class="btn" style="margin:0">Import JSON<input id="importFile" type="file" accept="application/json,.json" hidden></label>
      </div>
      <details style="margin-top:12px"><summary>Paste backup JSON</summary>
        <textarea data-bind="importJson" style="margin-top:8px" placeholder="Paste exported Retain backup JSON here"></textarea>
        <button class="btn sm" style="margin-top:6px" data-act="importPastedJson">Import pasted JSON</button>
      </details>
      <div class="row" style="margin-top:12px"><button class="btn danger" data-act="resetAll">${S.confirmReset ? 'Tap again to erase ALL Retain data' : 'Reset all data'}</button></div>
    </div>`;
  }

  // ---------- Actions & Event Delegation ----------
  async function writeNote(label, data, done) {
    await run(label, async () => {
      const reply = await chrome.runtime.sendMessage({ type: 'change-note', ...data });
      if (!reply?.ok) throw new Error(reply?.error || 'Could not save the change.');
      done();
    });
  }

  function exportNotesMarkdown() {
    const mdText = s => String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])).replace(/[\\`*_[\]~#]/g, '\\$&');
    const quote = s => mdText(s).split(/\r?\n/).map(line => '> ' + line).join('\n');
    const body = newestNotes().map(note => `## ${mdText(note.title || note.videoId).replace(/\s+/g, ' ')}\n\n[${clock(note.time)}](https://www.youtube.com/watch?v=${note.videoId}&t=${note.time}s)\n\n${quote(note.text)}` +
      (note.prompt ? `\n\n**Recall question**\n\n${quote(note.prompt)}` : '')).join('\n\n');
    const out = `# Retain notes\n\n${body}\n`;
    return window.shareOrCopyText('Retain notes', out, `retain-notes-${dkey(new Date())}.md`);
  }

  const acts = {
    tab: d => {
      S.tab = d.tab;
      S.confirmForget = false;
      S.confirmReset = false;
      setMsg('', '');
      render();
      if (d.tab === 'settings') refreshBytes().then(render);
      if (d.tab === 'feed') loadFeed(true);
    },
    loadLink: () => run('Loading lesson…', async () => {
      const id = window.extractYouTubeId(S.draft.link);
      if (!id) throw new Error('Paste a valid YouTube link or 11-character video ID.');
      S.draft.link = '';
      await openVideoInNow(id, { switchTab: true, autoplay: false });
    }),
    open: d => openVideoInNow(d.id, { switchTab: true, autoplay: false }),
    watchFeed: d => openVideoInNow(d.id, { time: Number(d.time) || 0, switchTab: true, autoplay: false }),
    jumpNote: d => openVideoInNow(d.id, { time: Number(d.t) || 0, switchTab: true, autoplay: false }),
    refreshFeed: () => loadFeed(true),
    expandFeed: () => loadFeed(true, true),
    moreFeedCards: d => { F.visible[d.section] = Number(d.limit); render(); },
    feedProfile: () => { F.profile = !F.profile; render(); if (F.profile) $('#feedTopic')?.focus(); },
    addFeedTopic: () => feedFeedback({ action: 'pin', label: F.draft }),
    pinFeedTopic: d => feedFeedback({ action: 'pin', label: d.label }),
    muteFeedTopic: d => feedFeedback({ action: 'mute', label: d.label }),
    unmuteFeedTopic: d => feedFeedback({ action: 'unmute', label: d.label }),
    resetFeedTopic: d => feedFeedback({ action: 'reset', label: d.label }),
    hideFeed: d => feedFeedback({ action: 'hide', id: d.id }),
    rejectFeedLesson: d => feedFeedback({ action: 'not-learning', id: d.id }),
    saveFeed: d => run('Saving to Library…', async () => {
      const v = F.data?.suggestions.find(x => x.id === d.id);
      if (!v) return;
      const track = v.topic || 'Inbox';
      if (!S.tracks.includes(track)) { S.tracks.push(track); await set({ tracks: S.tracks }); }
      await addVideo(v.id, { title: v.title, channel: v.channel, dur: v.len, topic: v.topic }, track);
      await loadFeed();
    }),
    openYouTubeApp: () => {
      if (!S.now) return;
      const t = Math.floor(S.now.t || 0);
      window.openExternalUrl(`https://www.youtube.com/watch?v=${S.now.id}${t > 0 ? '&t=' + t + 's' : ''}`);
    },
    watchInFocusPlayer: () => {
      if (!S.now) return;
      const t = Math.floor(S.now.t || 0);
      window.openFocusBrowser(`https://m.youtube.com/watch?v=${S.now.id}${t > 0 ? '&t=' + t + 's' : ''}`, 'youtube');
    },
    ytSearchGo: () => runYouTubeSearch(S.yt.query),
    ytSearchPill: d => runYouTubeSearch(d.q),
    ytThumbMode: async d => {
      S.settings.yt_thumb_mode = d.mode;
      await set({ settings: S.settings });
      render();
    },
    ytWatch: d => {
      const v = S.yt.results.find(x => x.id === d.id);
      return openVideoInNow(d.id, {
        meta: v ? { title: v.title, channel: v.channel, dur: v.len } : null,
        switchTab: true,
        autoplay: false
      });
    },
    ytSave: d => run('Saving to Library…', async () => {
      const v = S.yt.results.find(x => x.id === d.id);
      if (!v) return;
      const topic = rtContext.infer(v.title + ' ' + (v.channel || '')) || 'Inbox';
      if (topic !== 'Inbox' && !S.tracks.includes(topic)) { S.tracks.push(topic); await set({ tracks: S.tracks }); }
      await addVideo(v.id, { title: v.title, channel: v.channel, dur: v.len, topic: topic === 'Inbox' ? '' : topic }, topic);
    }),
    toggleManualStudy: () => {
      if (!S.now) return;
      S.now.manualStudy = !S.now.manualStudy;
      if (!S.now.manualStudy) flushWatch();
      render();
    },
    fetchTxNow: () => run('Loading transcript…', async () => { await ensureTx(); }),
    countIt: () => run('Adding lesson…', async () => {
      const n = S.now;
      if (!n) return;
      await chrome.runtime.sendMessage({ type: 'override', id: n.id, learning: true });
      n.verdict = 'yes'; n.kind = 'learning';
      await addVideo(n.id, { title: n.title, channel: n.channel, dur: n.dur, topic: n.topic }, 'Inbox');
      maybeAutoBuild();
    }),
    notIt: async () => {
      if (!S.now) return;
      const id = S.now.id;
      delete S.v[id];
      S.lib = S.lib.filter(x => x !== id);
      await remove('v:' + id);
      await set({ lib: S.lib });
      await chrome.runtime.sendMessage({ type: 'override', id, learning: false });
      S.now.verdict = 'no';
      render();
    },
    nowTab: d => { S.nowTab = d.k; render(); if (d.k === 'recap' && !R.failed.has(S.now?.id)) loadRecap(); },
    build: () => run('Reading transcript and building structure…', buildStructure),
    usePaste: () => run('Saving transcript…', async () => {
      const segs = parsePasted(S.draft.paste, S.now?.dur);
      if (segs.length < 3) throw new Error('That does not look like a transcript.');
      S.tx = chunk(segs, 30); S.needPaste = false; S.draft.paste = '';
      await saveTx(S.now.id, S.tx, 'pasted');
    }),
    seek: d => {
      const t = Math.max(0, Math.floor(Number(d.t) || 0));
      if (S.now) S.now.t = t;
      ytCmd('seekTo', [t, true]);
      patchHead();
    },
    term: d => { S.openTerm = S.openTerm === d.term ? null : d.term; if (S.openTerm) memTouch(d.term, 'need'); patchLive(true); },
    know: d => { memTouch(d.term, 'know'); if (S.openTerm === d.term) S.openTerm = null; if (S.tab === 'stats') render(); else patchLive(true); },
    more: d => { S.draft.term = d.term; run('Simplifying…', () => simplify('term')); },
    explain: () => (S.draft.term.trim() ? run('Simplifying…', () => simplify('term')) : run('Simplifying current section…', () => simplify('last'))),
    test: () => {
      if (!S.prep?.checkpoints?.length || !S.now) return;
      const done = S.v[S.now.id]?.cpDone || {}, reach = Math.max(S.now.t || 0, S.w[S.now.id]?.maxPos || 0) + 2;
      let idx = S.prep.checkpoints.findIndex((c, i) => !done[i] && c.t <= reach);
      if (idx < 0) idx = S.prep.checkpoints.findIndex((_, i) => !done[i]);
      if (idx < 0) idx = 0;
      ytCmd('pauseVideo');
      S.quiz = { idx, qi: 0, c: 0, picked: null, auto: false };
      render();
    },
    pick: d => {
      const q = S.quiz;
      if (!q || q.picked != null) return;
      q.picked = Number(d.i);
      if (q.picked === S.prep.checkpoints[q.idx].questions[q.qi].answer) q.c++;
      render();
    },
    nextq: async () => {
      const q = S.quiz, qs = S.prep.checkpoints[q.idx].questions;
      q.qi++; q.picked = null;
      if (q.qi >= qs.length) {
        const v = S.v[S.now.id];
        v.cpDone = v.cpDone || {};
        v.cpDone[q.idx] = { c: q.c, n: qs.length, ts: Date.now() };
        S.quiz = null;
        await saveV(v.id);
        ytCmd('playVideo');
      }
      render();
    },
    grade: () => run('Grading your explanation…', gradeExplain),
    loadRecap,
    toggleRecapKnown: async ({ id, index }) => {
      const key = recapCheckKey(id, index);
      await set({ [key]: !R.known.has(key) });
      refreshRecap(id);
    },
    startNote: () => {
      if (!S.now) return;
      N.drafts.set(S.now.id, {
        source: { videoId: S.now.id, title: S.now.title, channel: S.now.channel, time: Math.floor(S.now.t || 0) },
        text: '',
        prompt: ''
      });
      render();
      $(`[data-note-target="${S.now.id}"][data-note-field="text"]`)?.focus();
    },
    cancelNote: ({ video }) => { N.drafts.delete(video); render(); },
    saveNote: ({ video }) => {
      const draft = N.drafts.get(video);
      if (!draft) return;
      return writeNote('Saving note…', { action: 'save', ...draft }, () => {
        N.drafts.delete(video);
        S.keepMsg = true;
        setMsg('ok', 'Note saved. Find it in Review → Notes.');
      });
    },
    editNote: ({ id }) => {
      const note = N.records.get(id);
      if (!note) return;
      N.edit = { id, revision: note.revision, text: note.text, prompt: note.prompt, deleting: false };
      render();
    },
    saveNoteEdit: () => N.edit && writeNote('Saving note…', { action: 'save', ...N.edit }, () => { N.edit = null; }),
    closeNoteEdit: () => { N.edit = null; render(); },
    keepNote: () => { if (N.edit) { N.edit.deleting = false; render(); } },
    deleteNote: () => {
      if (!N.edit) return;
      if (!N.edit.deleting) { N.edit.deleting = true; render(); return; }
      const { id, revision } = N.edit;
      return writeNote('Deleting note…', { action: 'delete', id, revision }, () => { N.edit = null; });
    },
    reviewMode: ({ mode }) => { N.mode = mode; N.revealed = null; render(); },
    revealNote: ({ id }) => { const n = N.records.get(id); if (n && n.dueAt <= Date.now()) { N.revealed = n.revision; render(); } },
    rateNote: ({ id, rating }) => {
      const n = N.records.get(id);
      if (!n || n.revision !== N.revealed) return;
      return writeNote('Scheduling next review…', { action: 'rate', id, revision: n.revision, rating }, () => { N.revealed = null; });
    },
    exportNotes: () => run('Preparing notes…', async () => {
      const how = await exportNotesMarkdown();
      S.keepMsg = true;
      setMsg('ok', how === 'copied' ? 'Notes copied as Markdown.' : how === 'shared' ? 'Notes shared.' : 'Notes exported.');
    }),
    libFilter: d => { S.libFilter = d.track; render(); },
    addTrack: async () => {
      const name = ($('#newTrack')?.value || '').trim();
      if (!name || S.tracks.includes(name)) return;
      S.tracks.push(name);
      await set({ tracks: S.tracks });
      render();
    },
    delTrack: async d => {
      S.tracks = S.tracks.filter(t => t !== d.name);
      if (!S.tracks.length) S.tracks = ['Inbox'];
      if (S.libFilter === d.name) S.libFilter = 'all';
      await set({ tracks: S.tracks });
      render();
    },
    addLinks: () => run('Adding videos…', async () => {
      const matches = S.draft.links.match(/(?:v=|youtu\.be\/|shorts\/|live\/|embed\/)([\w-]{11})|(?:^|\s)([\w-]{11})(?=\s|$)/gm) || [];
      const ids = [...new Set(matches.map(m => m.trim().slice(-11)).filter(x => /^[\w-]{11}$/.test(x)))];
      if (!ids.length) throw new Error('No YouTube links found.');
      const track = S.draft.track || S.tracks[0];
      for (const id of ids) {
        if (S.v[id]) continue;
        let meta = {};
        try {
          const j = await (await fetch('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent('https://www.youtube.com/watch?v=' + id))).json();
          meta = { title: j.title, channel: j.author_name };
        } catch {}
        await addVideo(id, meta, track);
      }
      S.draft.links = '';
    }),
    remove: async d => {
      delete S.v[d.id];
      S.lib = S.lib.filter(x => x !== d.id);
      await remove('v:' + d.id);
      await set({ lib: S.lib });
      render();
    },
    tutorBuild: () => run('Building study plan…', tutorBuild),
    tutorForm: () => { S.tutor.form = !S.tutor.form; S.confirmDel = false; render(); },
    delPlan: async () => {
      if (!S.confirmDel) { S.confirmDel = true; render(); return; }
      S.confirmDel = false;
      const id = (activePlan() || {}).id;
      S.plans = S.plans.filter(x => x.id !== id);
      S.planActive = S.plans[0] ? S.plans[0].id : null;
      await set({ plans: S.plans, plan_active: S.planActive });
      render();
    },
    ytSearchExt: d => window.openExternalUrl('https://www.youtube.com/results?search_query=' + encodeURIComponent(d.q || '')),
    day: d => { S.statBack = Math.max(0, Math.min(6, (S.statBack || 0) + Number(d.d))); render(); },
    pickDay: d => { S.statBack = 6 - Number(d.i); render(); },
    refreshStats: () => render(),
    grantUsageAccess: () => { window.openUsageAccessSettings(); },
    grantOverlayPermission: () => { window.openOverlayPermissionSettings(); },
    openDigitalWellbeing: () => {
      if (!(window.openDigitalWellbeing && window.openDigitalWellbeing())) {
        setMsg('err', 'Digital Wellbeing is unavailable on this device.');
      }
    },
    toggleDriftGuard: async () => {
      const next = !window.isDriftGuardRunning();
      if (next && (!window.hasUsageAccess() || !window.hasOverlayPermission())) {
        setMsg('err', 'Grant both "1. Usage Access" and "2. Allow Appear on Top" first so Retain can block Instagram.');
        if (!window.hasUsageAccess()) window.openUsageAccessSettings();
        else window.openOverlayPermissionSettings();
        return;
      }
      const ok = window.setDriftGuardEnabled(next);
      S.settings.guard_enabled = next && ok;
      S.settings.guard_paused = !next;
      await set({ settings: S.settings });
      setMsg('ok', next ? 'Instagram & Social Blocker active.' : 'Instagram & Social Blocker paused.');
      setTimeout(render, 250);
    },
    focusYoutube: () => { window.openFocusBrowser('https://m.youtube.com/', 'youtube'); },
    focusSocial: d => { window.openFocusBrowser(d.url || 'https://www.instagram.com/', 'social'); },
    forget: async () => {
      if (!S.confirmForget) { S.confirmForget = true; render(); return; }
      S.confirmForget = false; S.mem = {};
      await set({ mem: {} });
      render();
    },
    saveSettings: async () => {
      for (const el of document.querySelectorAll('[data-set]')) {
        S.settings[el.dataset.set] = el.type === 'checkbox' ? el.checked : el.type === 'number' ? (Number(el.value) || 30) : el.value.trim();
      }
      const st = S.settings;
      if (st.key.startsWith('LLM_') && st.provider !== 'muse') st.provider = 'muse';
      if (st.provider === 'gemini' && !/^gemini-\d/.test(st.model)) st.model = PROVIDER_DEFAULTS.gemini;
      if (st.provider === 'anthropic' && !/^claude/.test(st.model)) st.model = PROVIDER_DEFAULTS.anthropic;
      if (st.provider === 'muse' && !/^muse/.test(st.model)) st.model = PROVIDER_DEFAULTS.muse;
      if (!st.model) st.model = PROVIDER_DEFAULTS[st.provider] || PROVIDER_DEFAULTS.muse;
      await set({ settings: st });
      window.reloadDriftGuardSettings();
      setMsg('ok', 'Settings saved.');
      render();
      maybeAutoBuild();
    },
    testApiKey: () => run('Testing API key…', async () => {
      for (const el of document.querySelectorAll('[data-set]')) {
        S.settings[el.dataset.set] = el.type === 'checkbox' ? el.checked : el.type === 'number' ? (Number(el.value) || 30) : el.value.trim();
      }
      const st = S.settings;
      if (st.key.startsWith('LLM_')) st.provider = 'muse';
      if (!st.model) st.model = PROVIDER_DEFAULTS[st.provider] || PROVIDER_DEFAULTS.muse;
      await set({ settings: st });
      const t0 = Date.now();
      const reply = await rtAI(st, 'Reply with the single word OK.', 'Ping', 24);
      const ms = Date.now() - t0;
      S.apiTest = `Connected to ${st.provider} (${st.model}) in ${ms} ms: "${reply.trim().slice(0, 40)}"`;
      S.keepMsg = true;
      setMsg('ok', 'API key verified.');
    }),
    exportData: () => run('Exporting backup…', async () => {
      const all = await get(null);
      if (all.settings) all.settings = { ...all.settings, key: '' };
      const how = await window.shareOrCopyText('Retain backup', JSON.stringify(all, null, 2), `retain-backup-${dkey(new Date())}.json`);
      S.keepMsg = true;
      setMsg('ok', how === 'copied' ? 'Backup JSON copied to clipboard.' : 'Backup exported.');
    }),
    importPastedJson: () => run('Importing backup…', async () => {
      const data = JSON.parse(S.draft.importJson);
      if (!data || typeof data !== 'object') throw new Error('Invalid JSON backup.');
      if (data.settings) data.settings.key = data.settings.key || S.settings.key;
      await set(data);
      S.draft.importJson = '';
      await loadAll();
      await loadNotes();
      S.keepMsg = true;
      setMsg('ok', 'Backup imported.');
    }),
    resetAll: () => run('Resetting…', async () => {
      if (!S.confirmReset) { S.confirmReset = true; return; }
      S.confirmReset = false;
      await chrome.storage.local.clear();
      S.lib = []; S.v = {}; S.w = {}; S.learningChoices = {}; S.days = {}; S.pt = {}; S.plans = [];
      S.planActive = null; S.now = null; S.prep = null; S.tx = null; S.mem = {}; S.tracks = ['Inbox'];
      N.records.clear();
      F.data = null;
      await refreshBytes();
      S.keepMsg = true;
      setMsg('ok', 'All Retain data cleared.');
    })
  };

  document.addEventListener('click', e => {
    const a = e.target.closest('[data-act]');
    if (a && acts[a.dataset.act]) acts[a.dataset.act](a.dataset, a);
  });

  document.addEventListener('input', e => {
    const el = e.target;
    if (el.id === 'feedTopic') { F.draft = el.value; return; }
    if (el.id === 'ytSearchInput') { S.yt.query = el.value; return; }
    if (el.id === 'noteFilter') { N.filter = el.value; const r = $('#noteResults'); if (r) r.innerHTML = noteResults(); return; }
    if (el.dataset.noteField) {
      const draft = el.dataset.noteTarget === 'edit' ? N.edit : N.drafts.get(el.dataset.noteTarget);
      if (draft) draft[el.dataset.noteField] = el.value;
      return;
    }
    if (el.dataset.bind) { S.draft[el.dataset.bind] = el.value; return; }
    if (el.dataset.tbind) { S.tutor[el.dataset.tbind] = el.value; return; }
    // Auto-detect LLM_ -> Muse API key prefix
    if (el.id === 'setKey') {
      const val = el.value.trim();
      if (val.startsWith('LLM_')) {
        const prov = $('#setProvider'), mod = $('#setModel');
        if (prov && prov.value !== 'muse') {
          prov.value = 'muse';
          if (mod && !/^muse/.test(mod.value)) mod.value = PROVIDER_DEFAULTS.muse;
        }
      }
    }
  });

  document.addEventListener('change', e => {
    const el = e.target;
    if (el.id === 'setProvider') {
      const mod = $('#setModel');
      if (mod) mod.value = PROVIDER_DEFAULTS[el.value] || mod.value;
      return;
    }
    if (el.dataset.plan) { S.planActive = el.value; S.confirmDel = false; set({ plan_active: S.planActive }); render(); return; }
    if (el.dataset.move) {
      const v = S.v[el.dataset.move];
      if (v) { v.track = el.value; saveV(v.id); if (S.tab === 'library') render(); }
      return;
    }
    if (el.id === 'importFile' && el.files?.[0]) {
      run('Importing backup…', async () => {
        const data = JSON.parse(await el.files[0].text());
        if (data.settings) data.settings.key = data.settings.key || S.settings.key;
        await set(data);
        await loadAll();
        await loadNotes();
        S.keepMsg = true;
        setMsg('ok', 'Backup imported.');
      });
    }
  });

  document.addEventListener('keydown', e => {
    if (e.target.id === 'feedTopic' && e.key === 'Enter') { e.preventDefault(); acts.addFeedTopic(); }
    if (e.target.id === 'ytSearchInput' && e.key === 'Enter') { e.preventDefault(); acts.ytSearchGo(); }
  });

  chrome.storage.onChanged.addListener((ch, area) => {
    if (area !== 'local') return;
    let needFeedRefresh = false;
    for (const [k, change] of Object.entries(ch)) {
      if (k.startsWith('note:')) {
        updateNote(k, change.newValue);
        if (S.tab === 'review') render();
      } else if (k.startsWith('recap-known:')) {
        if (change.newValue) R.known.add(k); else R.known.delete(k);
        refreshRecap(k.split(':')[1]);
      } else if (k === 'lib' || k === 'plans' || k === 'plan_active' || k === 'learningProfile' || k === 'feedSearch' || k === 'feedProof' || k.startsWith('learning:')) {
        needFeedRefresh = true;
      }
    }
    if (needFeedRefresh) scheduleFeed(false);
  });

  let renderRafId = null;

  function renderDirect() {
    for (const b of document.querySelectorAll('#bottomNav button, .top-actions [data-tab]')) {
      b.classList.toggle('on', b.dataset.tab === S.tab);
    }
    document.body.className = 'tab-' + S.tab;

    const statusEl = $('#topStatus');
    if (statusEl) {
      const todayLearn = S.days[dkey(new Date())]?.learn || 0;
      const due = reviewDue().length;
      statusEl.textContent = `${fineDur(todayLearn)} today${due ? ' · ' + due + ' due' : ''}`;
    }

    const view = $('#view');
    if (!view) return;
    view.innerHTML =
      S.tab === 'feed' ? viewFeed() :
      S.tab === 'youtube' ? viewYouTube() :
      S.tab === 'now' ? viewNow() :
      S.tab === 'library' ? viewLibrary() :
      S.tab === 'review' ? viewReview() :
      S.tab === 'tutor' ? viewTutor() :
      S.tab === 'stats' ? viewStats() :
      viewSettings();

    const frame = $('#ytPlayerFrame');
    if (frame && S.now && embedReadyId !== S.now.id) {
      embedReadyId = S.now.id;
      frame.addEventListener('load', () => {
        try {
          frame.contentWindow.postMessage(JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }), '*');
        } catch {}
      }, { once: true });
    }
    animateView(view);
  }

  function render(sync = false) {
    if (sync) {
      if (renderRafId) {
        cancelAnimationFrame(renderRafId);
        renderRafId = null;
      }
      renderDirect();
    } else {
      if (renderRafId) return;
      renderRafId = requestAnimationFrame(() => {
        renderRafId = null;
        renderDirect();
      });
    }
  }

  window.__retainRegisterShareHandler(rawText => {
    const id = window.extractYouTubeId(rawText);
    if (!id) {
      setMsg('err', 'Shared link did not contain a recognizable YouTube video.');
      return;
    }
    run('Opening shared video…', () => openVideoInNow(id, { switchTab: true, autoplay: false }));
  });

  window.__retainHandleBack = function () {
    if (S.quiz) { S.quiz = null; render(); return true; }
    if (S.tab === 'review' && N.edit) { N.edit = null; render(); return true; }
    if (S.tab === 'feed' && F.profile) { F.profile = false; render(); return true; }
    if (S.tab === 'tutor' && S.tutor.form && activePlan()) { S.tutor.form = false; render(); return true; }
    if (S.tab !== 'feed') { S.tab = 'feed'; render(); return true; }
    return false;
  };

  window.__retainOnResume = function () {
    if (S.tab === 'stats' || S.tab === 'settings') render();
  };

  Promise.all([loadAll(), loadNotes()]).then(() => {
    const pendingShare = window.consumePendingShareNative();
    if (pendingShare) window.__retainHandleShare(pendingShare);
    if (!S.settings.guard_paused && window.hasUsageAccess() && window.hasOverlayPermission()) {
      window.setDriftGuardEnabled(true);
    }
    bindChromePress();
    render();
    loadFeed(false);
  });
})();

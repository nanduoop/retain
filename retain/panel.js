// Side panel: Now (structure, simplify, checks), Library, Review, Tutor, Stats, Settings.
// All tracking data lives in chrome.storage.local. Only AI calls leave the machine.
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const get = k => chrome.storage.local.get(k);
const set = o => chrome.storage.local.set(o);
const pad = n => String(n).padStart(2, '0');
const dkey = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const clock = t => { t = Math.max(0, Math.floor(t || 0)); const h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), s = t % 60; return (h ? h + ':' + pad(m) : m) + ':' + pad(s); };
const dur = s => { s = Math.round(s || 0); if (s < 60) return s + 's'; const m = Math.round(s / 60); return m < 60 ? m + 'm' : Math.floor(m / 60) + 'h ' + pad(m % 60) + 'm'; };
const DAYS = 60;
const Q = new URLSearchParams(location.search);
const nativeSidePanel = !Q.has('embed') && !Q.has('feed') && !Q.has('settings');
const compactPanel = nativeSidePanel || Q.has('watch');
if (compactPanel) {
  document.documentElement.classList.add('compact-panel');
  if (Q.has('watch') || chrome.sidePanel?.close) {
    const close = $('#closeRetainPanel');
    close.hidden = false;
    close.textContent = Q.has('watch') ? 'Hide panel' : 'Close panel';
  }
}
if (Q.get('theme')) document.documentElement.dataset.theme = Q.get('theme');
if (Q.has('feed')) document.documentElement.classList.add('wide-feed');
if (Q.has('search')) document.documentElement.classList.add('search-feed');
const minimalHome = Q.has('feed') && !Q.has('search');
const nativeYouTubeSearch = Q.has('embed') && Q.has('feed');
if (minimalHome) document.documentElement.classList.add('minimal-home');

if (nativeYouTubeSearch && Q.has('search')) {
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      window.parent.postMessage({ type: 'retain-close-lesson-search' }, 'https://www.youtube.com');
    }
  });
}

const S = {
  tab: Q.has('settings') ? 'settings' : Q.has('feed') ? 'feed' : 'now',
  settings: { provider: 'anthropic', key: '', model: 'claude-haiku-5-5', base: 'https://api.openai.com/v1', lang: 'simple English', goal: 30, background_ai: false, watch_api: false, auto_build: true, plain_thumbs: true, own_ai: 'chatgpt', style: '', mem_sync: false, ugly_on: true, ugly_instagram: true, ugly_facebook: true, ugly_x: true, ugly_tiktok: true, ugly_reddit: true, no_shorts: true, smart_titles: true, focus_on: false },
  tracks: ['Inbox'], lib: [], v: {}, w: {}, learningChoices: {}, askMusic: {}, days: {}, pt: {}, plans: [], planActive: null,
  tutor: { goal: '', level: 'beginner', mins: 30, form: false },
  now: null, prep: null, tx: null, quiz: null, simp: null, needPaste: false, openTerm: null, liveKey: '', autoTried: {}, mem: {}, seen: new Set(), bytes: null, confirmForget: false,
  draft: { ask: '', explain: '', term: '', paste: '', links: '', track: '', own: '' }
};

// ---------- derived numbers ----------
function U(id) {
  const v = S.v[id]; if (!v) return null;
  let c = 0, n = 0;
  for (const k in (v.cpDone || {})) { c += v.cpDone[k].c; n += v.cpDone[k].n; }
  const q = n ? 100 * c / n : null, e = v.explain ? v.explain.score : null;
  if (q != null && e != null) return Math.round(.6 * q + .4 * e);
  return q != null ? Math.round(q) : e != null ? Math.round(e) : null;
}
function cov(id) {
  const w = S.w[id], d = (w && w.dur) || (S.v[id] && S.v[id].dur) || 0;
  return w && d ? Math.min(1, w.buckets.length * 10 / d) : 0;
}
function status(id) {
  const c = cov(id), u = U(id);
  if (!S.w[id] || !S.w[id].sec) return 'new';
  if (c < .9) return 'watching';
  return u != null && u >= 70 ? 'understood' : 'watched';
}
const STATUS = { new: 'Not started', watching: 'In progress', watched: 'Watched, not yet understood', understood: 'Understood' };
function lastDays(n) {
  const out = [], d = new Date();
  for (let i = n - 1; i >= 0; i--) { const x = new Date(d); x.setDate(d.getDate() - i); const k = dkey(x); out.push({ k, date: x, learn: S.days[k]?.learn || 0, drift: S.days[k]?.drift || 0 }); }
  return out;
}
function streak() {
  const ds = lastDays(DAYS).reverse(); let n = 0;
  for (let i = 0; i < ds.length; i++) { if (ds[i].learn >= 300) n++; else if (i > 0) break; }
  return n;
}

// ---------- learner memory ----------
// One small entry per word or phrase: term -> [state, timesShown, timesNeeded, dayLastSeen]
// state 0 = new, 1 = learning (you needed the meaning), 2 = known (you said so, or saw it 3+ times without needing it)
const MEM_MAX = 2500, dayNow = () => Math.floor(Date.now() / 864e5), mkey = t => String(t).toLowerCase().trim().slice(0, 60);
let memT = null, syncT = null;
function memSave() {
  clearTimeout(memT);
  memT = setTimeout(() => {
    const ks = Object.keys(S.mem);
    if (ks.length > MEM_MAX) ks.sort((a, b) => (S.mem[a][0] === 2) - (S.mem[b][0] === 2) || S.mem[b][3] - S.mem[a][3]).slice(MEM_MAX).forEach(k => delete S.mem[k]);
    set({ mem: S.mem });
    if (S.settings.mem_sync) { clearTimeout(syncT); syncT = setTimeout(() => pushSync().catch(() => {}), 20000); }
  }, 3000);
}
function memTouch(term, kind) {
  const k = mkey(term); if (!k) return;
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
  return { known: ents.filter(e => e[1][0] === 2).map(e => e[0]), learning: ents.filter(e => e[1][0] === 1).map(e => e[0]), total: ents.length };
}
// Pace is worked out from what is already tracked; nothing extra is stored for it.
function pace() {
  let rs = 0, rn = 0, sec = 0, rew = 0;
  for (const id in S.w) { const w = S.w[id]; rs += w.rs || 0; rn += w.rn || 0; sec += w.sec || 0; rew += w.rewinds || 0; }
  const ents = Object.values(S.mem), shown = ents.filter(e => e[1] > 0 || e[2] > 0).length, needed = ents.filter(e => e[2] > 0).length;
  const need = shown >= 10 ? needed / shown : null;
  const level = need == null ? 'intermediate' : need > .4 ? 'beginner' : need > .15 ? 'intermediate' : 'advanced';
  return { speed: rn ? rs / rn : null, rewinds: sec >= 600 ? rew / (sec / 600) : null, need, level, sure: need != null };
}
function memPrompt() {
  const l = memLists(), p = pace();
  let s = `About this learner: ${p.level} level for this kind of material.`;
  if (l.known.length) s += ` They already know these, so leave them out and do not explain them: ${l.known.slice(0, 150).join(', ')}.`;
  if (l.learning.length) s += ` They have needed help with these before, so include them whenever they come up and explain them with extra care: ${l.learning.slice(0, 60).join(', ')}.`;
  return s;
}
// Chrome sync: the memory only, packed into small items (sync allows 100 KB in total, 8 KB per item).
async function pushSync() {
  const ents = Object.entries(S.mem).sort((a, b) => b[1][3] - a[1][3]), o = {}; let cur = {}, size = 0, n = 0;
  for (const [k, v] of ents) {
    const s = k.length * 3 + 16;
    if (size + s > 6000) { o['mem' + n++] = cur; cur = {}; size = 0; if (n >= 12) break; }
    cur[k] = v; size += s;
  }
  if (n < 12 && Object.keys(cur).length) o['mem' + n++] = cur;
  o.memN = n;
  await chrome.storage.sync.set(o);
}
async function pullSync() {
  const r = await chrome.storage.sync.get(null); let changed = false;
  for (let i = 0; i < (r.memN || 0); i++) for (const k in (r['mem' + i] || {})) { const v = r['mem' + i][k]; if (!S.mem[k] || v[3] > S.mem[k][3]) { S.mem[k] = v; changed = true; } }
  if (changed) await set({ mem: S.mem });
}
// Transcripts are the only large thing stored, so only the latest 30 are kept.
async function saveTx(id, tx, source) {
  const ids = ((await get('txIds')).txIds || []).filter(x => x !== id); ids.push(id);
  const drop = ids.splice(0, Math.max(0, ids.length - 30));
  await set({ ['tx:' + id]: tx, ['tx-source:' + id]: source, txIds: ids });
  if (drop.length) await chrome.storage.local.remove(drop.flatMap(x => ['tx:' + x, 'tx-source:' + x]));
}
async function refreshBytes() { try { S.bytes = await chrome.storage.local.getBytesInUse(null); } catch (e) { S.bytes = null; } }

// ---------- load / sync ----------
async function loadAll() {
  const base = await get(['settings', 'tracks', 'lib', 'mem', 'pt', 'plans', 'plan_active']);
  S.mem = base.mem || {}; S.pt = base.pt || {}; S.plans = base.plans || []; S.planActive = base.plan_active || null;
  Object.assign(S.settings, base.settings || {});
  S.tracks = base.tracks && base.tracks.length ? base.tracks : ['Inbox'];
  S.lib = base.lib || [];
  const keys = [];
  for (const id of S.lib) keys.push('v:' + id, 'w:' + id, 'learning:' + id, 'ask-music:' + id);
  for (const d of lastDays(DAYS)) keys.push('d:' + d.k);
  const r = await get(keys);
  S.v = {}; S.w = {}; S.learningChoices = {}; S.askMusic = {}; S.days = {};
  for (const k in r) {
    if (k.startsWith('v:')) S.v[k.slice(2)] = r[k];
    else if (k.startsWith('w:')) S.w[k.slice(2)] = r[k];
    else if (k.startsWith('learning:')) S.learningChoices[k.slice(9)] = r[k];
    else if (k.startsWith('ask-music:')) S.askMusic[k.slice(10)] = r[k];
    else S.days[k.slice(2)] = r[k];
  }
  S.lib = S.lib.filter(id => S.v[id]);
  if (S.settings.mem_sync) { try { await pullSync(); } catch (e) {} }
  refreshBytes();
  await syncTabContext();
}
async function setNow(now, force) {
  const prev = S.now && S.now.id;
  const prevType = S.now && `${S.now.kind}:${S.now.verdict}`;
  S.now = now && now.id ? now : null;
  const id = S.now && S.now.id;
  if (id !== prev || force) {
    if (id !== prev) S.askFailure = null;
    if (S.nowTab === 'recap') S.nowTab = 'live';
    S.prep = null; S.tx = null; S.quiz = null; S.simp = null; S.needPaste = false; S.draft.ask = ''; S.draft.explain = ''; S.draft.term = ''; S.draft.paste = '';
    if (id) { const r = await get(['prep:' + id, 'tx:' + id]); if (S.now?.id !== id) return; S.prep = r['prep:' + id] || null; S.tx = r['tx:' + id] || null; }
    S.openTerm = null; S.seen = new Set();
    if (S.tab === 'now') render();
    maybeAutoBuild();
  } else if (S.tab === 'now' && S.now && prevType !== `${S.now.kind}:${S.now.verdict}` && !S.quiz) render();
  else patchHead();
  refreshActivity();
  syncMusicSpectrum();
  offerRecap(S.now);
}
// Build the structure without being asked, once per video, so word suggestions are ready.
async function maybeAutoBuild() {
  const n = S.now;
  if (!n || n.verdict === 'no' || n.kind === 'music' || S.settings.background_ai !== true || useYouTubeAsk(n) || S.settings.auto_build === false || !S.settings.key || S.prep || !S.v[n.id] || (n.dur || 0) < 120 || S.autoTried[n.id]) return;
  S.autoTried[n.id] = true;
  const lk = 'lock:' + n.id, r = await get([lk, 'prep:' + n.id]);
  if (r['prep:' + n.id]) { S.prep = r['prep:' + n.id]; if (S.tab === 'now') render(); return; }
  if (r[lk] && Date.now() - r[lk] < 180000) return;   // another open panel is already building it
  await set({ [lk]: Date.now() });
  acts.build();
}
async function fillMeta(id) {
  const v = S.v[id]; if (!v || (v.channel && v.title && v.title !== id)) return;
  try {
    const j = await (await fetch('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent('https://www.youtube.com/watch?v=' + id))).json();
    if (!S.v[id]) return;
    if (!v.title || v.title === id) v.title = j.title || v.title;
    v.channel = v.channel || j.author_name || '';
    await saveV(id);
  } catch (e) {}
}
chrome.storage.onChanged.addListener(ch => {
  let fresh = null, choicesChanged = false;
  for (const k in ch) {
    if (k.startsWith('w:')) { if (ch[k].newValue) S.w[k.slice(2)] = ch[k].newValue; }
    else if (k.startsWith('d:')) { S.days[k.slice(2)] = ch[k].newValue; if (S.tab === 'stats') render(); }
    else if (k.startsWith('v:') && ch[k].newValue) { const id = k.slice(2); if (!S.v[id]) fresh = id; S.v[id] = ch[k].newValue; }
    else if (k.startsWith('learning:')) { S.learningChoices[k.slice(9)] = ch[k].newValue; choicesChanged = true; }
    else if (k.startsWith('ask-music:')) { S.askMusic[k.slice(10)] = ch[k].newValue; choicesChanged = true; }
  }
  if (ch.lib) S.lib = (ch.lib.newValue || []).filter(id => S.v[id]);
  if (fresh) { fillMeta(fresh); if (S.tab === 'library' || (S.tab === 'now' && S.now && S.now.id === fresh)) render(); if (S.now && S.now.id === fresh) maybeAutoBuild(); }
  if (S.now && ch['prep:' + S.now.id] && ch['prep:' + S.now.id].newValue && !S.prep) { S.prep = ch['prep:' + S.now.id].newValue; if (S.tab === 'now' && !S.quiz) render(); }
  if (ch.settings && ch.settings.newValue) Object.assign(S.settings, ch.settings.newValue);
  if (ch.mem && ch.mem.newValue && !memT) S.mem = ch.mem.newValue;
  if (ch.pt) { S.pt = ch.pt.newValue || {}; if (S.tab === 'library' || S.tab === 'tutor') render(); }
  if (ch.plans) { S.plans = ch.plans.newValue || []; if (S.tab === 'tutor' && !busyN) render(); }
  if (ch.plan_active) S.planActive = ch.plan_active.newValue || null;
  if (choicesChanged && S.tab === 'library') render();
  if (ch.now) {
    const relevant = validPanelVideo(ch.now.newValue);
    if (relevant) setNow(relevant);
  } else patchHead();
});
chrome.runtime.onMessage.addListener((m, _s, send) => {
  if (m.type === 'retain-ask-manual-send' && activeAsk && activeAsk.requestId === m.requestId &&
      activeAsk.tabId === _s.tab?.id && S.now?.id === m.id &&
      rtContext.site(_s.url).id === m.id) {
    $('#msg').textContent = 'In YouTube’s Ask panel, click Copy Retain question, paste it into the question box, and click Send. The reply will appear here.';
  }
  if (m.type === 'checkpoint' && S.now && m.id === S.now.id && S.prep && S.prep.checkpoints[m.idx] && !S.quiz) {
    S.quiz = { idx: m.idx, qi: 0, c: 0, picked: null, auto: true };
    S.tab = 'now'; render(); send({ ok: true });
  }
});

// ---------- tab + video control ----------
async function ytTab() { const [t] = await chrome.tabs.query({ active: true, currentWindow: true }); return t || null; }
async function cmd(c, extra) { const t = await ytTab(); if (!t) return; try { await chrome.tabs.sendMessage(t.id, { type: 'cmd', cmd: c, ...extra }); } catch (e) {} }
async function openVideo(id) {
  const url = 'https://www.youtube.com/watch?v=' + id;
  const [t] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (t) await chrome.tabs.update(t.id, { url }); else await chrome.tabs.create({ url });
  S.tab = 'now'; render();
}

// ---------- AI ----------
const ai = (system, user, maxTokens) => rtAI(S.settings, system, user, maxTokens);
const parseJSON = rtParse;

// ---------- transcript ----------
function chunk(segs, size) {
  const out = [];
  for (const s of segs) { const b = Math.floor(s.t / size) * size; const l = out[out.length - 1]; if (l && l.t === b) l.text += ' ' + s.text; else out.push({ t: b, text: s.text }); }
  return out;
}
function parsePasted(text, d) {
  const lines = text.split(/\n/).map(l => l.trim()).filter(Boolean), out = []; let t = null, stamped = false;
  for (const l of lines) {
    const m = l.match(/^((?:\d+:)?\d+:\d\d)\s*(.*)$/);
    if (m) { t = m[1].split(':').map(Number).reduce((a, b) => a * 60 + b, 0); stamped = true; if (m[2]) out.push({ t, text: m[2] }); }
    else out.push({ t: t ?? 0, text: l });
  }
  if (!stamped && out.length) out.forEach((s, i) => { s.t = Math.floor((d || out.length * 5) * i / out.length); });
  return out;
}
const wait = ms => new Promise(r => setTimeout(r, ms));
// For embedded players (HackerTube etc.) there is no transcript on the page, so the
// video's YouTube page is opened in a background tab, read, and closed again.
async function helperTranscript(id) {
  const tab = await chrome.tabs.create({ url: 'https://www.youtube.com/watch?v=' + id, active: false });
  try {
    for (let i = 0; i < 30; i++) {
      await wait(1000);
      let resp = null;
      try { resp = await chrome.tabs.sendMessage(tab.id, { type: 'transcript', id, helper: true }, { frameId: 0 }); } catch (e) { continue; }
      return resp;
    }
    return null;
  } finally { try { await chrome.tabs.remove(tab.id); } catch (e) {} }
}
async function ensureTx() {
  if (S.tx) return S.tx;
  const id = S.now.id, t = await ytTab();
  let resp = null;
  if (t && /^https:\/\/www\.youtube\.com\/watch/.test(t.url || '')) { try { resp = await chrome.tabs.sendMessage(t.id, { type: 'transcript', id }, { frameId: 0 }); } catch (e) {} }
  if (!resp || !resp.ok) { try { resp = await helperTranscript(id); } catch (e) {} }
  if (!resp || !resp.ok) { S.needPaste = true; throw new Error((resp && resp.error || 'Could not read the transcript') + '. Paste the transcript below instead.'); }
  S.tx = chunk(resp.segs, 30); S.needPaste = false;
  await saveTx(id, S.tx, 'youtube');
  return S.tx;
}
function txText(tx, limit) {
  const per = Math.max(120, Math.floor(limit / Math.max(1, tx.length)));
  return tx.map(c => '[' + clock(c.t) + '] ' + c.text.slice(0, per)).join('\n');
}
function txNear(t, back) { return (S.tx || []).filter(c => c.t >= t - back && c.t <= t + 5).map(c => c.text).join(' '); }


// ---------- tutor ----------
const activePlan = () => S.plans.find(p => p.id === S.planActive) || S.plans[0] || null;
const planVideos = p => p.modules.flatMap(m => m.videos);
const LEVELS = { beginner: 'a complete beginner', some: 'someone with some experience who wants to fill the gaps', advanced: 'advanced and wants depth' };
async function tutorBuild() {
  const T = S.tutor, goal = T.goal.trim(), msg = t => { const m = $('#msg'); m.className = 'busy'; m.textContent = t; };
  if (goal.length < 8) throw new Error('Say what you want to learn, in a sentence or two.');
  if (!S.settings.key) throw new Error('The Tutor needs your AI key. Add it in Settings (⚙).');
  const lvl = LEVELS[T.level] || LEVELS.beginner, mins = Math.max(5, Number(T.mins) || 30);
  msg('Designing the curriculum…');
  const sys = 'You are an expert teacher who designs self-study curricula that use YouTube videos. Reply with one valid JSON object and nothing else.';
  const c = parseJSON(await ai(sys, `A learner wants this: "${goal}". They are ${lvl} and can study about ${mins} minutes a day.
${memPrompt()}
Design the curriculum. Return JSON: {"topic": "plan title, at most 6 words", "summary": "two sentences on what they will be able to do at the end, in ${S.settings.lang || 'simple English'}", "modules": [4 to 7 items in the order they should be learned, each {"title": "module title", "why": "one sentence on why it comes here", "queries": ["one or two YouTube search queries that would find a good teaching video for this module: specific, plain words, no clickbait"]}]}.`, 2500));
  const mods = (c.modules || []).filter(m => m && m.title && Array.isArray(m.queries) && m.queries.length).slice(0, 7);
  if (mods.length < 2) throw new Error('The AI did not return a usable curriculum. Try again with a little more detail.');

  const total = mods.reduce((a, m) => a + Math.min(2, m.queries.length), 0), seen = new Set(), cand = []; let n = 0, ok = 0, lastErr = null;
  for (const m of mods) {
    const list = [];
    for (const q of m.queries.slice(0, 2)) {
      msg(`Searching YouTube: ${q} (${++n} of ${total})…`);
      try { for (const v of await rtSearch(String(q))) if (!seen.has(v.id) && v.len >= 180 && v.len <= 8 * 3600) { seen.add(v.id); list.push(v); } ok++; } catch (e) { lastErr = e; }
      await wait(400);
    }
    cand.push(list.slice(0, 10));
  }
  if (!ok) throw new Error('YouTube could not be searched: ' + (lastErr ? lastErr.message : 'no response'));

  msg('Choosing the best videos…');
  const lines = cand.map((l, i) => `MODULE ${i + 1}: ${mods[i].title} (${mods[i].why || ''})\n` + (l.length ? l.map(v => `${v.id} | ${v.title} | ${v.channel} | ${Math.round(v.len / 60)} min | ${v.views} | ${v.age} | ${(v.snip || '').slice(0, 140)}`).join('\n') : '(no results)')).join('\n\n');
  const pick = parseJSON(await ai('You pick the best videos for a self-study plan. You only see titles, channels, lengths, view counts, ages and snippets, so judge from those. Reply with one valid JSON object and nothing else.',
    `Learner goal: "${goal}". Level: ${lvl}. Time: ${mins} minutes a day.
${memPrompt()}

For each module pick 1 to 3 videos from ITS OWN list only, using the ids exactly. Prefer a clear teaching video from a channel known for teaching, the right level, specific over vague, recent enough when the field changes fast, and a sensible length (a full course is fine for an early module if it really covers it). Avoid clickbait, reactions, news, promotions, near-duplicates of each other and anything off the goal. If nothing in a module's list is good, return an empty list for it.

${lines}

Return JSON: {"modules": [{"module": 1, "picks": [{"id": "...", "why": "one short sentence on why this one"}]}]}`, 2500));
  const modules = [];
  mods.forEach((m, i) => {
    const row = (pick.modules || []).find(x => Number(x.module) === i + 1) || (pick.modules || [])[i], byId = new Map(cand[i].map(v => [v.id, v]));
    const videos = ((row && row.picks) || []).filter(p => p && byId.has(p.id)).slice(0, 3).map(p => { const v = byId.get(p.id); return { id: v.id, title: v.title, channel: v.channel, len: v.len, why: String(p.why || '').slice(0, 160) }; });
    if (videos.length) modules.push({ title: String(m.title), why: String(m.why || ''), videos });
  });
  if (!modules.length) throw new Error('No good videos were found for this topic. Try describing it differently.');

  const topic = String(c.topic || goal).slice(0, 60), track = 'Plan: ' + topic;
  if (!S.tracks.includes(track)) { S.tracks.push(track); await set({ tracks: S.tracks }); }
  for (const m of modules) for (const v of m.videos) { await addVideo(v.id, { title: v.title, channel: v.channel, dur: v.len }, track); }
  const plan = { id: 'p' + Date.now(), topic, goal, level: T.level, mins, summary: String(c.summary || ''), created: Date.now(), modules };
  S.plans.unshift(plan); S.planActive = plan.id; S.tutor.form = false; S.tutor.goal = '';
  await set({ plans: S.plans, plan_active: plan.id });
}
function viewTutor() {
  const p = activePlan(), T = S.tutor, form = !p || T.form;
  let out = '';
  if (form) out += `<div class="card"><h3>What do you want to learn?</h3><textarea data-tbind="goal" placeholder="e.g. Build and deploy a small web API in Python. I know basic Python but nothing about servers.">${esc(T.goal)}</textarea>
    <div class="row" style="margin-top:8px"><label class="small">Level <select data-tbind="level">${Object.entries({ beginner: 'Beginner', some: 'Some experience', advanced: 'Advanced' }).map(([k, l]) => `<option value="${k}"${T.level === k ? ' selected' : ''}>${l}</option>`).join('')}</select></label><label class="small">Minutes a day <input type="number" min="5" max="600" data-tbind="mins" value="${esc(T.mins)}" style="width:64px"></label></div>
    <div class="row" style="margin-top:8px"><button class="btn pri" data-act="tutorBuild">Research and build my plan</button>${p ? '<button class="btn" data-act="tutorForm">Cancel</button>' : ''}</div>
    <p class="small muted" style="margin:9px 0 0">Your AI designs the curriculum, Retain searches YouTube for each step, then your AI picks the best videos from what it found. It judges by titles, channels, lengths and view counts. It does not watch the videos. Takes about a minute.</p></div>`;
  if (p && !form) {
    const vids = planVideos(p), done = v => ['watched', 'understood'].includes(status(v.id)), und = vids.filter(v => status(v.id) === 'understood').length, left = vids.filter(v => !done(v)), next = left[0];
    out += `<div class="card"><div class="row between"><div class="title">${esc(p.topic)}</div>${S.plans.length > 1 ? `<select data-plan="1">${S.plans.map(x => `<option value="${x.id}"${x.id === p.id ? ' selected' : ''}>${esc(cut(x.topic, 28))}</option>`).join('')}</select>` : ''}</div>
      <div class="sub">${esc(p.summary)}</div><div class="bar"><i style="width:${vids.length ? 100 * (vids.length - left.length) / vids.length : 0}%"></i></div>
      <div class="row between small"><span>${vids.length - left.length} of ${vids.length} watched · ${und} understood</span><span>${left.length ? longDur(left.reduce((a, v) => a + (v.len || 0), 0)) + ' to go' : 'Plan finished'}</span></div></div>`;
    if (next) out += `<div class="card next"><h3>Next up</h3><div class="vrow" style="border:0;padding:0"><div class="t" data-act="open" data-id="${next.id}"><div style="white-space:normal;font-weight:600">${esc(vt(next.id))}</div><div class="small muted">${esc(next.channel)} · ${clock(next.len)}${next.why ? ' · ' + esc(next.why) : ''}</div></div><button class="btn pri" data-act="open" data-id="${next.id}">Watch</button></div></div>`;
    out += `<div class="card">` + p.modules.map((m, i) => `<div class="mod"><div class="mt">${i + 1}. ${esc(m.title)}</div><div class="small muted">${esc(m.why)}</div>` + m.videos.map(v => { const st = status(v.id); return `<div class="vrow" style="border:0;padding:5px 0 0"><span class="dot ${st}" data-tip="${STATUS[st]}"></span><div class="t" data-act="open" data-id="${v.id}"${v.why ? ` data-tip="${esc(v.why)}"` : ''}><div>${esc(vt(v.id))}</div><div class="small muted">${esc(v.channel)} · ${clock(v.len)}</div></div></div>`; }).join('') + `</div>`).join('') + `</div>
      <div class="row"><button class="btn" data-act="tutorForm">New plan</button><button class="btn" data-act="delPlan">${S.confirmDel ? 'Click again to delete this plan' : 'Delete this plan'}</button></div>
      <p class="small muted" style="margin:0">Deleting a plan keeps its videos in your Library. Your next lessons from each plan appear in the learning feed.</p>`;
  }
  return out;
}

// ---------- actions ----------
async function addVideo(id, meta, track) {
  if (S.v[id]) return;
  const v = { id, title: meta.title || id, channel: meta.channel || '', dur: meta.dur || 0, topic: meta.topic || '', track, added: Date.now(), cpDone: {} };
  S.v[id] = v; S.lib.push(id);
  await set({ ['v:' + id]: v, lib: S.lib });
}
const saveV = id => set({ ['v:' + id]: S.v[id] });
const vt = id => S.pt[id] || (S.v[id] && S.v[id].title) || id;   // plain title when there is one

// ---- your own AI in a real tab (ChatGPT / Claude / Gemini): nothing is automated there ----
const OWN = { chatgpt: ['ChatGPT', 'https://chatgpt.com/'], claude: ['Claude', 'https://claude.ai/new'], gemini: ['Gemini', 'https://gemini.google.com/app'] };
const ownName = () => (OWN[S.settings.own_ai] || OWN.chatgpt)[0];
async function openOwn(prompt, prefill, which) {
  which = which || S.settings.own_ai;
  let copied = true;
  try { await navigator.clipboard.writeText(prompt); } catch (e) { copied = false; }
  const m = $('#msg'); m.className = 'busy'; S.keepMsg = true;   // run() must not wipe this message
  if (which === 'copy') { m.textContent = copied ? 'Prompt copied. Paste it into the AI extension you already have open.' : 'Copying the prompt was blocked by the browser.'; return; }
  const [name, url] = OWN[which] || OWN.chatgpt;
  const q = prefill && which !== 'gemini' && prompt.length < 3500 ? '?q=' + encodeURIComponent(prompt) : '';
  await chrome.tabs.create({ url: url + q });
  m.textContent = copied ? `Opened ${name}. The prompt is copied: paste it if the box is empty.` : `Opened ${name}, but copying the prompt was blocked.`;
}
function useYouTubeAsk(now = S.now) {
  return S.settings.watch_api !== true && !!now?.id && !F.context?.embedded;
}

const askErrorStages = {
  unavailable: 'Ask button unavailable', composer: 'Question box missing', send: 'Send control unavailable',
  answer: 'Completed answer unreadable or late', connection: 'Retain could not connect to the watch page'
};
let askUpdateCheckAt = -Infinity;
let askProbeVideo;

function checkAskInBackground(tab, id) {
  if (!tab?.id || !id || !useYouTubeAsk({ id }) || (askProbeVideo?.tabId === tab.id && askProbeVideo.id === id)) return;
  const probe = askProbeVideo = { tabId: tab.id, id, status: 'checking' };
  chrome.tabs.sendMessage(tab.id, { type: 'retain-watch-ask-health', id }, { frameId: 0 })
    .then(reply => { probe.status = reply?.status || reply?.code || 'connection'; })
    .catch(() => { probe.status = 'connection'; });
}

function recordAskFailure(n, code, message, prompt) {
  if (!askErrorStages[code] || S.now?.id !== n.id) return;
  S.askFailure = { id: n.id, code, message, prompt };
  if (performance.now() - askUpdateCheckAt > 60000) {
    askUpdateCheckAt = performance.now();
    updateReleaseUI('check').catch(() => {});
  }
}

function reportAskError(code) {
  const stage = askErrorStages[code] || 'YouTube Ask did not complete';
  const version = chrome.runtime.getManifest().version;
  const browser = /Brave/.test(navigator.userAgent) || navigator.brave ? 'Brave' : 'Chromium';
  const probe = askProbeVideo && askProbeVideo.id === S.now?.id ? askProbeVideo.status : 'not checked';
  const body = [
    'Retain Ask diagnostic', '', '- Extension version: ' + version, '- Browser: ' + browser,
    '- Failure: ' + stage, '- Background check: ' + probe, '', 'What were you trying to do?', '', 'What happened?',
    '', 'You can add a public video URL if useful. Please leave out private information.'
  ].join('\n');
  const query = new URLSearchParams({ title: '[Ask error] ' + stage, body });
  return chrome.tabs.create({ url: 'https://github.com/nanduoop/retain/issues/new?' + query });
}

let activeAsk;

async function askWatchVideo(n, prompt) {
  const tab = await currentPanelTab();
  if (!n?.id || !tab?.id || rtContext.site(tab.url).id !== n.id || S.now?.id !== n.id) {
    throw new Error('Open this video on YouTube first.');
  }
  if (activeAsk) throw new Error('YouTube Ask is already working on a Retain question.');
  const request = activeAsk = { requestId: crypto.randomUUID(), tabId: tab.id };
  let reply;
  try {
    reply = await chrome.tabs.sendMessage(tab.id, { type: 'retain-watch-ask', id: n.id, prompt, requestId: request.requestId }, { frameId: 0 });
  } catch {
    reply = { code: 'connection', error: 'Reload YouTube to reconnect Retain to its Ask panel.' };
  } finally {
    activeAsk = null;
  }
  if (S.now?.id !== n.id) throw new Error('The video changed. Ask again on the current video.');
  if (!reply?.answer) {
    const code = reply?.code || 'answer';
    const message = reply?.error || 'YouTube Ask did not return an answer.';
    recordAskFailure(n, code, message, code === 'send' || code === 'answer' ? '' : prompt);
    throw new Error(message);
  }
  S.askFailure = null;
  return reply.answer;
}

const askLanguage = () => (S.settings.lang || 'simple English').slice(0, 70);

async function structurePrompt() {
  const n = S.now, tx = await ensureTx(), lang = S.settings.lang || 'simple English';
  const cps = Math.max(2, Math.min(6, Math.round((n.dur || 600) / 60 / 8)));
  const sys = 'You are a patient learning coach. You turn a video transcript into a study structure. Use only what the transcript says. Reply with one valid JSON object and nothing else.';
  const user = `Video: "${n.title}" by ${n.channel || 'unknown'}, length ${clock(n.dur)}.

Transcript (timestamps in brackets):
${txText(tx, 90000)}

Return JSON with exactly these keys:
"summary": two sentences on what this video teaches, written in ${lang}.
"outline": 5 to 10 items in order, each {"t": start time in seconds, "title": short section title}.
"terms": 15 to 30 items spread across the whole video, each {"t": time in seconds where the speaker first says it, "term": a hard word, piece of jargon, acronym, reference, or a whole phrase or idiom that is hard to follow, exactly as the speaker says it, "simple": one sentence in ${lang} explaining what it means here, pitched at this learner's level}. Include both single words and phrases.

${memPrompt()}
"checkpoints": exactly ${cps} items spread across the video, each {"t": time in seconds placed just after the material it tests, "questions": 2 items of {"q": question, "options": 4 short options, "answer": index of the correct option, "why": one-sentence explanation in ${lang}}}. Questions must test understanding of the idea, not recall of trivia.`;
  return { sys, user };
}
async function buildStructure() {
  if (useYouTubeAsk()) {
    const answer = await askWatchVideo(S.now, `Make a brief study outline for this video in ${askLanguage()}. Use the video only. Return valid JSON with summary (string), outline (4–6 objects with numeric t in seconds and title), terms (up to 6 objects with t, term, simple), and checkpoints (up to 3 objects with t and questions, each question with q, 4 options, zero-based answer, and why). Keep all text short.`);
    const structure = parseJSON(answer);
    if (!Array.isArray(structure.outline) || !structure.outline.length) throw new Error('The outline could not be imported. The answer is still in YouTube Ask.');
    await applyStructure(structure);
    return;
  }
  const q = await structurePrompt();
  await applyStructure(parseJSON(await ai(q.sys, q.user, 8000)));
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
        q: String(q.q || ''), options: q.options.map(String),
        answer: Math.max(0, Math.min(q.options.length - 1, Number(q.answer) || 0)), why: String(q.why || '')
      }))
    })).filter(c => c.questions.length).sort((a, b) => a.t - b.t),
    ts: Date.now()
  };
  S.v[n.id].cpDone = {};
  await set({ ['prep:' + n.id]: S.prep, ['v:' + n.id]: S.v[n.id] });
}
async function simplify(mode) {
  const n = S.now, lang = S.settings.lang || 'simple English';
  if (useYouTubeAsk(n)) {
    const term = S.draft.term.trim();
    if (mode !== 'last' && !term) throw new Error('Type the word or phrase you want explained.');
    if (mode !== 'last') memTouch(term, 'need');
    const request = mode === 'last'
      ? `Explain what was said or shown from ${clock(Math.max(0, n.t - 60))} to ${clock(n.t)}. Briefly define any difficult words in that segment.`
      : `Explain ${JSON.stringify(term)} as it is used around ${clock(n.t)} in this video.`;
    const text = await askWatchVideo(n, `${request} Use ${askLanguage()} and one concrete example if it helps.`);
    S.simp = { head: mode === 'last' ? 'Last minute' : term, text };
    return;
  }
  const sys = `You explain things from a video to a learner in ${lang}. Short sentences, everyday words, one concrete example if it helps. No preamble. Under 120 words. ${memPrompt()}`;
  if (mode === 'last') {
    await ensureTx();
    const ctx = txNear(n.t, 75);
    if (!ctx) throw new Error('No transcript text around this point of the video.');
    S.simp = { head: 'Last minute, simply (up to ' + clock(n.t) + ')', text: await ai(sys, `Video: "${n.title}".\nThis was just said:\n${ctx}\n\nExplain what was just said. Then list any hard words from it with a few-word meaning each.`, 700) };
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
  if (mine.length < 40) throw new Error('Write a few sentences on what you understood first.');
  let answer;
  if (useYouTubeAsk(n)) {
    answer = await askWatchVideo(n, `Check this learner explanation against the video: ${JSON.stringify(mine)}. Return only JSON with score (0–100), got (array of correct ideas), missed (array of gaps), and feedback (short string in ${askLanguage()}).`);
  } else {
    const tx = await ensureTx(), lang = S.settings.lang || 'simple English';
    const sys = 'You grade a learner\'s explanation of a video against its transcript. Be strict and fair: reward correct ideas in their own words, do not reward vague or copied wording. Reply with one valid JSON object and nothing else.';
    const user = `Video: "${n.title}".\nTranscript:\n${txText(tx, 70000)}\n\nLearner's explanation:\n${mine}\n\nReturn JSON: {"score": 0-100 for how well they understood the main ideas, "got": up to 4 short points they understood correctly, "missed": up to 4 short points they missed or got wrong, "feedback": two sentences in ${lang} on what to rewatch or rethink}.`;
    answer = await ai(sys, user, 900);
  }
  const g = parseJSON(answer);
  S.v[n.id].explain = { score: Math.max(0, Math.min(100, Math.round(Number(g.score) || 0))), got: (g.got || []).map(String), missed: (g.missed || []).map(String), feedback: String(g.feedback || ''), ts: Date.now() };
  await saveV(n.id);
}
async function addLinks() {
  const ids = [...new Set((S.draft.links.match(/(?:v=|youtu\.be\/|shorts\/|embed\/)([\w-]{11})|(?:^|\s)([\w-]{11})(?=\s|$)/gm) || []).map(m => m.trim().slice(-11)))];
  if (!ids.length) throw new Error('No YouTube links found in what you pasted.');
  const track = S.draft.track || S.tracks[0];
  for (const id of ids) {
    if (S.v[id]) continue;
    let meta = {};
    try { const j = await (await fetch('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent('https://www.youtube.com/watch?v=' + id))).json(); meta = { title: j.title, channel: j.author_name }; } catch (e) {}
    await addVideo(id, meta, track);
  }
  S.draft.links = '';
}

let busyN = 0;
async function run(label, fn) {
  const m = $('#msg'); busyN++; S.keepMsg = false; m.className = 'busy'; m.textContent = label;
  try { await fn(); if (!--busyN && !S.keepMsg) { m.className = ''; m.textContent = ''; } }
  catch (e) {
    busyN--;
    const message = e.message || String(e);
    const inlineAskError = S.tab === 'now' && S.askFailure?.id === S.now?.id && S.askFailure?.message === message;
    m.className = inlineAskError ? '' : 'err';
    m.textContent = inlineAskError ? '' : message;
  }
  render();
}

const acts = {
  closeRetainPanel: () => run('Closing Retain…', async () => {
    if (Q.has('watch')) {
      await set({ watchSidebarHidden: true });
    } else if (nativeSidePanel) {
      const window = await chrome.windows.getCurrent();
      await chrome.sidePanel.close({ windowId: window.id });
    }
  }),
  ...releaseActions,
  ...noteActions,
  ...feedActions,
  ...recapActions,
  tab: d => { $('#compactNav').open = false; S.tab = d.tab; S.confirmForget = false; $('#msg').className = ''; render(); if (d.tab === 'settings') refreshBytes().then(render); if (d.tab === 'feed') feedEntry(); },
  track: () => run('Adding…', async () => {
    const n = S.now; let meta = { title: n.title, channel: n.channel, dur: n.dur };
    if (!meta.title || !meta.channel) { try { const j = await (await fetch('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent('https://www.youtube.com/watch?v=' + n.id))).json(); meta.title = meta.title || j.title; meta.channel = meta.channel || j.author_name; } catch (e) {} }
    await addVideo(n.id, meta, S.draft.track || S.tracks[0]);
  }),
  focus: async () => {
    S.settings.focus_on = !S.settings.focus_on;
    const enabled = S.settings.focus_on;
    const tab = await currentPanelTab();
    if (tab?.id && rtContext.site(tab.url).host === 'youtube.com') {
      chrome.tabs.sendMessage(tab.id, { type: 'retain-show-focus-transition', enabled }, { frameId: 0 }).catch(() => {});
    }
    await set({ settings: S.settings });
    render();
  },
  countIt: () => run('Adding…', async () => {
    const n = S.now;
    const reply = await chrome.runtime.sendMessage({ type: 'override', id: n.id, learning: true });
    if (!reply?.ok) throw new Error(reply?.error || 'Could not save your learning choice.');
    if (S.v[n.id]?.auto) { S.v[n.id].auto = false; await saveV(n.id); }
    else await addVideo(n.id, { title: n.title, channel: n.channel, dur: n.dur, topic: n.topic }, S.tracks[0]);
  }),
  tutorBuild: () => run('Starting…', tutorBuild),
  tutorForm: () => { S.tutor.form = !S.tutor.form; S.confirmDel = false; render(); },
  delPlan: async () => {
    if (!S.confirmDel) { S.confirmDel = true; render(); return; }
    S.confirmDel = false; const id = (activePlan() || {}).id;
    S.plans = S.plans.filter(x => x.id !== id); S.planActive = S.plans[0] ? S.plans[0].id : null;
    await set({ plans: S.plans, plan_active: S.planActive }); render();
  },
  build: () => run('Reading the transcript and building the structure…', buildStructure),
  nowTab: d => { S.nowTab = d.k; S.menu = false; render(); if (d.k === 'recap' && !R.failed.has(S.now?.id)) loadRecap({ cachedOnly: true }); },
  notIt: async () => {
    const id = S.now.id; delete S.v[id]; S.lib = S.lib.filter(x => x !== id);
    await chrome.storage.local.remove('v:' + id); await set({ lib: S.lib });
    try { chrome.runtime.sendMessage({ type: 'override', id, learning: false }); } catch (e) {}
    render();
  },
  reportAsk: d => run('Opening the report…', () => reportAskError(d.code)),
  copyAskPrompt: () => run('Copying the question…', async () => {
    if (S.askFailure?.id !== S.now?.id || !S.askFailure?.prompt) return;
    await navigator.clipboard.writeText(S.askFailure.prompt);
    S.keepMsg = true;
    $('#msg').textContent = 'Question copied. Paste it into YouTube Ask when available.';
  }),
  askQuestion: () => run('Asking YouTube…', async () => {
    const question = S.draft.ask.trim();
    if (!question) throw new Error('Enter a question about the video.');
    const text = await askWatchVideo(S.now, `Answer this question about the current video in ${askLanguage()}: ${question}`);
    S.simp = { head: 'YouTube Ask', text };
  }),
  askThisVideo: () => run('Asking YouTube…', async () => {
    const n = S.now;
    const answer = await askWatchVideo(n, `Summarize this video in ${askLanguage()} and give up to three useful takeaways. Identify its main content. Use "music" only if the video is primarily a song, instrumental, live performance, mix, or cover. Tutorials, interviews, reactions, and videos that just use background music are "other". If you cannot tell, use "uncertain". Return JSON only: {"kind":"music|other|uncertain","summary":"short paragraph","takeaways":["short takeaway"]}.`);
    let text = answer;
    let result;
    try { result = parseJSON(answer); } catch { /* A plain-text reply is still useful as a summary. */ }
    if (typeof result?.summary === 'string' && result.summary.trim()) {
      const takeaways = (Array.isArray(result.takeaways) ? result.takeaways : [])
        .filter(item => typeof item === 'string' && item.trim()).slice(0, 3);
      text = [result.summary.trim(), ...takeaways.map(item => '• ' + item.trim())].join('\n');
      if (result.kind === 'music') await set({ ['ask-music:' + n.id]: true });
    }
    if (S.now?.id === n.id) S.simp = { head: 'YouTube Ask', text };
  }),
  explain: () => (S.draft.term.trim() ? acts.simplify() : acts.simplifyLast()),
  customAI: () => { S.menu = !S.menu; render(); if (S.menu && M && !calm()) M.animate('#ownMenu', { opacity: [0, 1], transform: ['translateY(-6px)', 'translateY(0px)'] }, { duration: .22 }); },
  ownPick: d => { S.menu = false; return d.ai === 'x' ? 0 : (S.draft.term.trim() ? acts.ownTerm(d, null, d.ai) : acts.ownLast(d, null, d.ai)); },
  ownLast: (_d, _e, which) => run('Preparing…', async () => {
    await ensureTx(); const n = S.now, ctx = txNear(n.t, 75);
    if (!ctx) throw new Error('No transcript text around this point of the video.');
    await openOwn(`I am watching the video "${n.title}". This was just said (up to ${clock(n.t)}):\n\n${ctx}\n\nExplain what was just said in simple words. Then list the hard words from it with a short meaning each.`, true, which);
  }),
  ownTerm: (_d, _e, which) => run('Preparing…', async () => {
    const n = S.now, term = S.draft.term.trim();
    if (!term) throw new Error('Type the word or phrase you want explained.');
    const ctx = S.tx ? txNear(n.t, 120) : '';
    await openOwn(`I am watching the video "${n.title}".${ctx ? ' This is what was being said:\n\n' + ctx + '\n\n' : ' '}Explain "${term}" in simple words, as it is meant in this video.`, true, which);
  }),
  ownStructure: () => run('Reading the transcript…', async () => { const q = await structurePrompt(); await openOwn(q.sys + '\n\n' + q.user, false); }),
  ownImport: () => run('Importing…', async () => { await applyStructure(parseJSON(S.draft.own)); S.draft.own = ''; }),
  usePaste: () => run('Saving transcript…', async () => {
    const segs = parsePasted(S.draft.paste, S.now.dur);
    if (segs.length < 3) throw new Error('That does not look like a transcript.');
    S.tx = chunk(segs, 30); S.needPaste = false; S.draft.paste = '';
    await saveTx(S.now.id, S.tx, 'pasted');
  }),
  seek: d => cmd('seek', { t: Number(d.t) }),
  term: d => { S.openTerm = S.openTerm === d.term ? null : d.term; if (S.openTerm) memTouch(d.term, 'need'); patchLive(true); },
  know: d => { memTouch(d.term, 'know'); if (S.openTerm === d.term) S.openTerm = null; if (S.tab === 'stats') render(); else patchLive(true); },
  more: d => { S.draft.term = d.term; acts.simplify(); },
  forget: async () => {
    if (!S.confirmForget) { S.confirmForget = true; render(); return; }
    S.confirmForget = false; S.mem = {}; await set({ mem: {} });
    if (S.settings.mem_sync) { try { await chrome.storage.sync.clear(); } catch (e) {} }
    render();
  },
  simplify: () => run('Simplifying…', () => simplify('term')),
  simplifyLast: () => run('Simplifying the last minute…', () => simplify('last')),
  test: () => {
    const done = S.v[S.now.id].cpDone || {}, reach = Math.max(S.now.t || 0, S.w[S.now.id]?.maxPos || 0) + 2;
    const idx = S.prep.checkpoints.findIndex((c, i) => !done[i] && c.t <= reach);
    if (idx < 0) { const m = $('#msg'); m.className = 'err'; m.textContent = 'No untested checkpoint in what you have watched so far.'; return; }
    cmd('pause'); S.quiz = { idx, qi: 0, c: 0, picked: null, auto: false }; render();
  },
  pick: d => {
    const q = S.quiz; if (!q || q.picked != null) return;
    q.picked = Number(d.i);
    if (q.picked === S.prep.checkpoints[q.idx].questions[q.qi].answer) q.c++;
    render();
  },
  nextq: async () => {
    const q = S.quiz, qs = S.prep.checkpoints[q.idx].questions;
    q.qi++; q.picked = null;
    if (q.qi >= qs.length) {
      const v = S.v[S.now.id]; v.cpDone = v.cpDone || {}; v.cpDone[q.idx] = { c: q.c, n: qs.length, ts: Date.now() };
      S.quiz = null; await saveV(v.id); cmd('play');
    }
    render();
  },
  grade: () => run('Grading your explanation…', gradeExplain),
  open: d => openVideo(d.id),
  day: d => { S.statBack = Math.max(0, Math.min(6, (S.statBack || 0) + Number(d.d))); render(); },
  pickDay: d => { S.statBack = 6 - Number(d.i); render(); },
  remove: async d => {
    delete S.v[d.id]; S.lib = S.lib.filter(x => x !== d.id);
    await chrome.storage.local.remove('v:' + d.id); await set({ lib: S.lib }); render();
  },
  addTrack: async () => {
    const name = ($('#newTrack').value || '').trim();
    if (!name || S.tracks.includes(name)) return;
    S.tracks.push(name); await set({ tracks: S.tracks }); render();
  },
  delTrack: async d => { S.tracks = S.tracks.filter(t => t !== d.name); if (!S.tracks.length) S.tracks = ['Inbox']; await set({ tracks: S.tracks }); render(); },
  addLinks: () => run('Adding videos…', addLinks),
  addFallback: () => {
    const st = readSettingsForm({ ...S.settings });
    if ((st.fallbacks || []).length >= 3) return;
    st.fallbacks = [...(st.fallbacks || []), { preset: 'aistudio', ...fallbackPreset('aistudio'), key: '' }];
    S.settings = st; render();
  },
  removeFallback: d => {
    const st = readSettingsForm({ ...S.settings });
    st.fallbacks = (st.fallbacks || []).filter((_f, i) => i !== Number(d.i));
    S.settings = st; render();
  },
  freeKey: d => {
    const preset = FREE_PROVIDERS[d.p];
    if (!preset) return;
    // Fill the form only. Nothing is saved (and no saved key is touched) until the user pastes a key and clicks Save.
    const field = (name) => document.querySelector(`[data-set="${name}"]`);
    field('provider').value = preset.provider; field('model').value = preset.model; field('base').value = preset.base;
    const keyField = $('#aiKeyField'), input = keyField?.querySelector('input');
    if (keyField && input) { keyField.hidden = false; input.disabled = false; input.value = ''; input.focus(); }
    const m = $('#msg'); m.className = 'busy';
    m.textContent = `${preset.name} selected. Paste the key from the tab that just opened, then click Test API Key and Save.`;
    return chrome.tabs.create({ url: preset.keyUrl });
  },
  toggleAIKey: (_data, button) => {
    const field = $('#aiKeyField'), input = field?.querySelector('input');
    if (!input) return;
    field.hidden = !field.hidden;
    input.disabled = field.hidden;
    button.setAttribute('aria-expanded', String(!field.hidden));
    button.textContent = field.hidden ? 'Replace API key' : 'Cancel replacement';
    if (field.hidden) input.value = '';
    else input.focus();
  },
  saveSettings: async () => {
    const st = readSettingsForm({ ...S.settings });
    await set({ settings: st });
    S.settings = st;
    if (st.mem_sync) { try { await pullSync(); await pushSync(); } catch (e) { const m = $('#msg'); m.className = 'err'; m.textContent = 'Chrome sync failed: ' + (e.message || e); render(); return; } }
    const m = $('#msg'); m.className = 'busy'; m.textContent = 'Saved.'; render(); maybeAutoBuild();
  },
  testAI: async () => {
    const st = readSettingsForm({ ...S.settings });
    const m = $('#msg');
    if (!st.key) { m.className = 'err'; m.textContent = 'Enter an API key first.'; return; }
    m.className = 'busy'; m.textContent = `Testing ${st.provider} (${st.model})…`;
    try {
      const ans = await rtAI({ ...st, style: '' }, 'Reply with OK only.', 'Ping', 32, { signal: AbortSignal.timeout(15000) });
      m.className = 'busy'; m.textContent = `API key works: ${st.provider} · ${st.model} (${ans.trim().slice(0, 40)})`;
    } catch (e) {
      m.className = 'err'; m.textContent = e.message || String(e);
    }
  },
  exportData: async () => {
    const all = await get(null); if (all.settings) all.settings = { ...all.settings, key: '', fallbacks: (all.settings.fallbacks || []).map(f => ({ ...f, key: '' })) };
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(all)], { type: 'application/json' }));
    a.download = 'retain-backup-' + dkey(new Date()) + '.json'; a.click();
  }
};
// Backup key presets: the three free options plus the paid providers.
const FALLBACK_PRESETS = {
  aistudio: { label: 'Google AI Studio (free)', provider: 'gemini', model: 'gemini-3.5-flash-lite', base: '' },
  groq: { label: 'Groq (free)', provider: 'openai', model: 'openai/gpt-oss-20b', base: 'https://api.groq.com/openai/v1' },
  openrouter: { label: 'OpenRouter', provider: 'openai', model: 'google/gemma-4-31b-it:free', base: 'https://openrouter.ai/api/v1' },
  anthropic: { label: 'Anthropic (Claude)', provider: 'anthropic', model: 'claude-haiku-5-5', base: '' },
  muse: { label: 'Meta Muse', provider: 'muse', model: 'muse-spark-1.3', base: '' },
  openai: { label: 'OpenAI-compatible (custom)', provider: 'openai', model: '', base: 'https://api.openai.com/v1' }
};
const fallbackPreset = k => { const { provider, model, base } = FALLBACK_PRESETS[k]; return { provider, model, base }; };
function readFallbacks(old = []) {
  return [...document.querySelectorAll('[data-fb-row]')].map(row => {
    const i = Number(row.dataset.fbRow), field = f => row.querySelector(`[data-fb="${f}"]`)?.value.trim() || '';
    const preset = FALLBACK_PRESETS[field('preset')] ? field('preset') : 'openai';
    return { preset, provider: FALLBACK_PRESETS[preset].provider, model: field('model'), base: field('base'), key: field('key') || old[i]?.key || '' };
  });
}
// Free-tier providers. Model names change; they stay editable and Test API Key checks them.
const FREE_PROVIDERS = {
  aistudio: { name: 'Google AI Studio', provider: 'gemini', model: 'gemini-3.5-flash-lite', base: 'https://api.openai.com/v1', keyUrl: 'https://aistudio.google.com/apikey' },
  openrouter: { name: 'OpenRouter', provider: 'openai', model: 'google/gemma-4-31b-it:free', base: 'https://openrouter.ai/api/v1', keyUrl: 'https://openrouter.ai/settings/keys' },
  groq: { name: 'Groq', provider: 'openai', model: 'openai/gpt-oss-20b', base: 'https://api.groq.com/openai/v1', keyUrl: 'https://console.groq.com/keys' }
};
function defaultModelFor(provider, model) {
  if (provider === 'gemini' && !/^gemini-\d/.test(model)) return 'gemini-3.5-flash-lite';   // names like "gemini-flash" do not exist
  if (provider === 'anthropic' && !/^claude/.test(model)) return 'claude-haiku-5-5';
  if (provider === 'muse' && !/^muse/i.test(model)) return 'muse-spark-1.3';
  return model;
}
function readSettingsForm(target = {}) {
  for (const el of document.querySelectorAll('[data-set]:not(:disabled)')) {
    const key = el.dataset.set;
    if (key === 'key' && !el.value.trim()) continue;
    target[key] = el.type === 'checkbox' ? el.checked : el.type === 'number' ? Number(el.value) || 30 : el.value.trim();
  }
  if (target.key && target.key.startsWith('LLM_') && target.provider !== 'muse') {
    target.provider = 'muse';
    const p = document.querySelector('[data-set="provider"]'); if (p) p.value = 'muse';
  }
  if (document.querySelector('[data-fb-row]')) target.fallbacks = readFallbacks(S.settings.fallbacks);
  const nextModel = defaultModelFor(target.provider, target.model || '');
  if (nextModel !== target.model) {
    target.model = nextModel;
    const m = document.querySelector('[data-set="model"]'); if (m) m.value = nextModel;
  }
  return target;
}
document.addEventListener('click', e => { const a = e.target.closest('[data-act]'); if (a && acts[a.dataset.act]) acts[a.dataset.act](a.dataset, a); });
document.addEventListener('submit', e => {
  if (!e.target.matches('[data-watch-question]')) return;
  e.preventDefault();
  acts.askQuestion();
});
document.addEventListener('input', e => {
  const b = e.target.dataset && e.target.dataset.bind; if (b) S.draft[b] = e.target.value;
  const t = e.target.dataset && e.target.dataset.tbind; if (t) S.tutor[t] = e.target.value;
  if (e.target.dataset && e.target.dataset.set === 'key' && e.target.value.trim().startsWith('LLM_')) {
    const p = document.querySelector('[data-set="provider"]'), m = document.querySelector('[data-set="model"]');
    if (p && p.value !== 'muse') p.value = 'muse';
    if (m && !/^muse/i.test(m.value.trim())) m.value = 'muse-spark-1.3';
  }
});
document.addEventListener('change', e => {
  if (e.target.dataset?.fb === 'preset') {
    const row = e.target.closest('[data-fb-row]'), pre = FALLBACK_PRESETS[e.target.value];
    row.querySelector('[data-fb="model"]').value = pre.model; row.querySelector('[data-fb="base"]').value = pre.base;
    return;
  }
  if (e.target.dataset && e.target.dataset.set === 'provider') {
    const m = document.querySelector('[data-set="model"]');
    if (m) m.value = defaultModelFor(e.target.value, m.value.trim());
    return;
  }
  if (e.target.dataset.plan) { S.planActive = e.target.value; S.confirmDel = false; set({ plan_active: S.planActive }); render(); return; }
  if (e.target.dataset.move) { const v = S.v[e.target.dataset.move]; if (v) { v.track = e.target.value; saveV(v.id); } return; }
  if (e.target.id === 'importFile' && e.target.files[0]) run('Importing…', async () => {
    const data = JSON.parse(await e.target.files[0].text());
    if (data.settings) {
      data.settings.key = data.settings.key || S.settings.key;
      data.settings.fallbacks = (data.settings.fallbacks || []).map((f, i) => ({ ...f, key: f.key || S.settings.fallbacks?.[i]?.key || '' }));
    }
    await set(data); await loadAll();
  });
});
const tip = $('#tip');
document.addEventListener('mousemove', e => {
  const t = e.target.closest && e.target.closest('[data-tip]');
  if (!t) { tip.hidden = true; return; }
  tip.hidden = false; tip.innerHTML = t.dataset.tip;
  tip.style.left = Math.min(e.clientX + 10, innerWidth - tip.offsetWidth - 6) + 'px';
  tip.style.top = Math.max(4, e.clientY - tip.offsetHeight - 10) + 'px';
});

// ---------- views ----------
const trackSelect = () => `<select class="grow" data-bind="track">${S.tracks.map(t => `<option${t === (S.draft.track || S.tracks[0]) ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select>`;

function headNumbers() {
  const n = S.now, id = n.id, u = U(id);
  return { cov: Math.round(cov(id) * 100), line: `${clock(n.t)} / ${clock(n.dur)}`, watched: 'Watched ' + dur(S.w[id]?.sec || 0), u: u == null ? 'Not checked yet' : 'Understanding ' + u + '%' };
}
// Hard words and phrases from the part of the video being played right now.
// Words you already know are left out; how many are shown depends on your level.
function liveTerms() {
  const t = (S.now && S.now.t) || 0, max = { beginner: 8, intermediate: 6, advanced: 4 }[pace().level];
  const list = ((S.prep && S.prep.terms) || []).filter(x => x.t != null && x.t <= t + 15 && x.t >= t - 150 && memState(x.term) !== 2).sort((a, b) => b.t - a.t).slice(0, max);
  for (const x of list) { const k = S.now.id + '|' + mkey(x.term); if (!S.seen.has(k)) { S.seen.add(k); memTouch(x.term, 'seen'); } }
  return list;
}
function liveHTML(list) {
  if (!list.length) return `<span class="small muted">No hard words in this part.</span>`;
  const open = list.find(x => x.term === S.openTerm);
  return `<div class="chips">${list.map(x => `<button class="chip${x.term === S.openTerm ? ' on' : ''}${memState(x.term) === 1 ? ' again' : ''}" data-act="term" data-term="${esc(x.term)}"${memState(x.term) === 1 ? ' data-tip="You needed this one before"' : ''}>${esc(x.term)}</button>`).join('')}</div>` +
    (open ? `<div class="answer"><b>${esc(open.term)}</b> <span class="small muted">${clock(open.t)}</span>\n${esc(open.simple)}<div class="row" style="margin-top:8px"><button class="btn" data-act="know" data-term="${esc(open.term)}">I know this now</button><button class="btn" data-act="more" data-term="${esc(open.term)}">Explain more</button></div></div>` : `<div class="small muted" style="margin-top:6px">Tap a word or phrase to see what it means.</div>`);
}
function patchLive(force) {
  const el = $('#live'); if (!el) return;
  const list = liveTerms(), key = list.map(x => x.term).join('|') + '#' + S.openTerm;
  if (!force && key === S.liveKey) return;
  S.liveKey = key; el.innerHTML = liveHTML(list);
}
function patchHead() {
  patchLive();
  if (S.tab !== 'now' || !S.now || !$('#hLine')) return;
  const h = headNumbers();
  $('#hLine').textContent = h.line;
  if ($('#hBar')) { $('#hBar').style.width = h.cov + '%'; $('#hCov').textContent = h.cov + '% covered'; $('#hWatched').textContent = h.watched; $('#hU').textContent = h.u; }
}

function viewNow() {
  const n = S.now;
  if (!n) {
    const site = F.context;
    const headline = site?.kind === 'audio' ? 'Listening mode' : site?.kind === 'learning' || site?.kind === 'reference' ? 'Studying outside YouTube' : 'Your next lesson is ready when you are';
    const detail = site?.kind === 'audio' ? 'Audio here stays outside your study time.' : 'Open your feed to resume a lesson or explore what to learn next.';
    const next = site?.kind !== 'audio' && (F.data?.resume[0] || F.data?.chapters[0]);
    return `<div class="card"><div class="title">${headline}</div><p class="small">${detail}</p>${next ? `<div class="row" style="margin-bottom:10px">${feedCard(next)}</div>` : ''}<button class="btn pri" data-act="tab" data-tab="feed">Open learning feed</button></div>`;
  }
  if (n.id.startsWith('shorts:')) return `<div class="card"><div class="title">Shorts</div><p class="small">Shorts are counted as drift, not learning.</p></div>`;
  const id = n.id, v = n.verdict === 'no' ? null : S.v[id], h = headNumbers();
  let out = `<div class="card"><div class="title">${esc(S.pt[id] || n.title)}</div><div class="sub">${esc(n.channel)}${n.channel ? ' · ' : ''}<span id="hLine">${h.line}</span></div>`;
  if (!S.quiz && n.id === F.context?.id) {
    out += `<details style="margin-top:10px"${S.draft.ask || S.simp?.head === 'YouTube Ask' ? ' open' : ''}>
      <summary>Ask about this video</summary>
      <form class="row" data-watch-question style="margin-top:8px">
        <input type="text" class="grow" aria-label="Question for YouTube Ask" placeholder="Ask a question" data-bind="ask" maxlength="1600" value="${esc(S.draft.ask)}">
        <button class="btn pri" type="submit">Ask</button>
      </form>
      <button class="btn" data-act="askThisVideo" style="margin-top:8px">Summarize with YouTube Ask</button>
    </details>`;
  }
  const askFailure = S.askFailure?.id === id && S.askFailure;
  if (askFailure) {
    out += `<div class="answer" role="status"><p class="small">${esc(askFailure.message)}</p>
      <div class="row"><button class="btn" data-act="reportAsk" data-code="${esc(askFailure.code)}">Report error</button>
      ${askFailure.prompt ? '<button class="btn" data-act="copyAskPrompt">Copy question</button>' : ''}</div></div>`;
  }
  if (S.simp?.head === 'YouTube Ask') out += `<div class="answer">${esc(S.simp.text)}</div>`;
  const capture = captureView(n);
  if (n.kind === 'music') return out + musicSpectrumView() + `<button class="btn" data-act="countIt">Count as a lesson</button>${capture}</div>`;
  if (!v) {
    if (n.verdict === 'no') return out + capture + `</div><div class="card"><h3>Not counted as learning</h3><p class="small" style="margin:0 0 8px">${esc(n.why || 'The AI judged that this video does not teach something.')}</p><p class="small muted" style="margin:0 0 8px">Time on it counts as drift, and it is not added to your library.</p><button class="btn" data-act="countIt">Count it as learning anyway</button></div>`;
    return out + `<p class="small" style="margin:9px 0 0">${n.verdict === 'checking' ? 'Checking whether this video is learning…' : 'After 10 seconds of playback Retain checks whether this video is learning, then tracks it.'}</p>${capture}</div>`;
  }
  out += `<div class="bar"><i id="hBar" style="width:${h.cov}%"></i></div><div class="row between small"><span id="hWatched">${h.watched}</span><span id="hCov">${h.cov}% covered</span><span id="hU">${h.u}</span></div>${S.quiz ? '' : capture}</div>`;

  // quiz takes over when active
  if (S.quiz && S.prep) {
    const q = S.quiz, cp = S.prep.checkpoints[q.idx], qu = cp.questions[q.qi];
    out += `<div class="card"><h3>Checkpoint ${q.idx + 1} of ${S.prep.checkpoints.length} · question ${q.qi + 1} of ${cp.questions.length}</h3><div class="title">${esc(qu.q)}</div><div class="opts">` +
      qu.options.map((o, i) => `<button data-act="pick" data-i="${i}" class="${q.picked == null ? '' : i === qu.answer ? 'right' : i === q.picked ? 'wrong' : ''}">${esc(o)}</button>`).join('') + `</div>` +
      (q.picked != null ? `<div class="answer"><b>${q.picked === qu.answer ? 'Correct.' : 'Not quite.'}</b> ${esc(qu.why)}</div><div class="row" style="margin-top:8px"><button class="btn pri" data-act="nextq">${q.qi + 1 < cp.questions.length ? 'Next question' : 'Finish and resume video'}</button></div>` : '') + `</div>`;
    return out;
  }

  // three sections, one at a time: what you need while watching, the map of the video, and checking yourself
  const sec = S.nowTab || 'live';
  out += `<div class="seg" role="tablist">${[['live', 'While watching'], ['outline', 'Outline'], ['check', 'Check'], ['recap', 'Recap']].map(([k, l]) => `<button role="tab" aria-selected="${sec === k}" class="${sec === k ? 'on' : ''}" data-act="nowTab" data-k="${k}">${l}</button>`).join('')}</div>`;
  if (sec === 'recap') return out + recapView(id);

  const needBuild = () => `<div class="card"><h3>Structure</h3><p class="small" style="margin:0 0 10px">${useYouTubeAsk(n) ? 'Get an outline, key terms, and checkpoints from YouTube Ask.' : S.settings.key ? 'Outline, hard words and checkpoints for this video.' : 'Add an AI key in Settings (⚙) to get the outline, hard words and checkpoints.'}</p><button class="btn pri" data-act="build">Build structure</button>` +
    `<details style="margin-top:12px"><summary>Use my own ${ownName()} instead (no key)</summary><p class="small" style="margin:6px 0">1. The button copies the prompt and opens ${ownName()}. Paste and send it there. 2. Copy its whole answer and paste it below.</p><div class="row"><button class="btn" data-act="ownStructure">Copy prompt and open ${ownName()}</button></div><textarea data-bind="own" style="margin-top:6px" placeholder="Paste ${ownName()}'s answer here">${esc(S.draft.own)}</textarea><div class="row" style="margin-top:6px"><button class="btn" data-act="ownImport">Import</button></div></details>` +
    (S.needPaste ? `<div style="margin-top:12px"><textarea data-bind="paste" placeholder="Paste the transcript here (on the video's YouTube page: description → Show transcript → Copy Transcript)">${esc(S.draft.paste)}</textarea><div class="row" style="margin-top:6px"><button class="btn" data-act="usePaste">Use pasted transcript</button></div></div>` : '') + `</div>`;

  if (sec === 'live') {
    if (S.prep && S.prep.terms.some(x => x.t != null)) { const list = liveTerms(); S.liveKey = list.map(x => x.term).join('|') + '#' + S.openTerm; out += `<div class="card"><h3>Words and phrases in this part</h3><div id="live">${liveHTML(list)}</div></div>`; }
    else if (!S.prep) out += needBuild();
    out += `<div class="card"><h3>Didn't get something?</h3><input class="grow" type="text" data-bind="term" value="${esc(S.draft.term)}" placeholder="A word or phrase (or leave empty for the last minute)" style="width:100%"><div class="row" style="margin-top:10px;flex-wrap:nowrap"><button class="btn pri big" data-act="explain">Explain</button><button class="btn big2" data-act="customAI" aria-expanded="${!!S.menu}">Custom AI ▾</button></div>` +
      (S.menu ? `<div id="ownMenu" class="menu">${[['chatgpt', 'ChatGPT'], ['gemini', 'Gemini'], ['claude', 'Claude'], ['copy', 'Copy prompt only']].map(([k, l]) => `<button data-act="ownPick" data-ai="${k}">${l}${k === 'copy' ? '<span class="small muted"> · no new tab, paste into your extension</span>' : ' ↗'}</button>`).join('')}</div>` : '') +
      (S.simp && S.simp.head !== 'YouTube Ask' ? `<div class="answer"><b>${esc(S.simp.head)}</b>\n${esc(S.simp.text)}</div>` : '') + `</div>`;
  } else if (sec === 'outline') {
    if (!S.prep) out += needBuild();
    else {
      const p = S.prep;
      out += `<div class="card"><h3>What this video teaches</h3><p class="lede">${esc(p.summary)}</p></div><div class="card"><h3>Outline</h3><ol class="outline">` +
        p.outline.map(o => `<li class="${o.t < (n.t || 0) - 5 ? 'past' : ''}"><button data-act="seek" data-t="${o.t}"><span class="ts">${clock(o.t)}</span><span>${esc(o.title)}</span></button></li>`).join('') + `</ol></div>` +
        (p.terms.length ? `<div class="card"><h3>All hard words (${p.terms.length})</h3><dl class="terms">${p.terms.map(t => `<div><dt>${esc(t.term)}</dt><dd>${esc(t.simple)}</dd></div>`).join('')}</dl></div>` : '');
    }
  } else {
    const done = v.cpDone || {}, ex = v.explain;
    if (S.prep) out += `<div class="card"><h3>Checkpoints</h3><div class="row between"><span class="cps small">${S.prep.checkpoints.map((c, i) => `<b class="${done[i] ? 'done' : ''}" data-tip="${clock(c.t)}${done[i] ? ' · ' + done[i].c + '/' + done[i].n + ' correct' : ' · not taken'}"></b>`).join('')}</span><button class="btn" data-act="test">Test me now</button></div><p class="small muted" style="margin:10px 0 0">The video pauses at each checkpoint for two questions while the panel is open.</p></div>`;
    else out += needBuild();
    out += `<div class="card"><h3>Explain it back</h3><textarea data-bind="explain" placeholder="In your own words: what did this video teach?">${esc(S.draft.explain)}</textarea><div class="row" style="margin-top:10px"><button class="btn pri" data-act="grade">${useYouTubeAsk(n) ? 'Grade with YouTube Ask' : 'Grade my explanation'}</button></div>` +
      (ex ? `<div class="answer"><div class="row between"><span class="score">${ex.score}<span class="small"> / 100</span></span><span class="small">${new Date(ex.ts).toLocaleDateString()}</span></div>${ex.got.length ? `<div style="margin-top:8px"><b>You got</b><ul class="plain">${ex.got.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}${ex.missed.length ? `<div style="margin-top:8px"><b>You missed</b><ul class="plain">${ex.missed.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}<div style="margin-top:8px">${esc(ex.feedback)}</div></div>` : '') + `</div>`;
    out += `<div class="card"><h3>This video</h3><div class="row small"><span>Track</span><select class="grow" data-move="${id}">${[...new Set([...S.tracks, v.track])].map(t => `<option${t === v.track ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select></div>` +
      `<div class="row" style="margin-top:10px"><button class="btn" data-act="notIt">Not learning: remove it</button>${S.prep ? '<button class="btn" data-act="build">Rebuild structure</button>' : ''}</div><p class="small muted" style="margin:8px 0 0">Rebuilding replaces the outline and checkpoints and clears checkpoint results.</p></div>`;
  }
  return out;
}

function viewLibrary() {
  let out = '';
  const lib = S.lib.filter(id => S.learningChoices[id] === true || (S.learningChoices[id] !== false && S.askMusic[id] !== true && !rtContext.entertainment(S.v[id]) && rtContext.video(S.v[id]) !== 'music'));
  const known = new Set(S.tracks);
  const tracks = [...S.tracks, ...new Set(lib.map(id => S.v[id].track).filter(t => !known.has(t)))];
  for (const t of tracks) {
    const ids = lib.filter(id => S.v[id].track === t), und = ids.filter(id => status(id) === 'understood').length;
    out += `<details class="card trk" open><summary><span>${esc(t)}</span><span class="small">${und}/${ids.length} understood${!ids.length && S.tracks.length > 1 ? ` <button class="btn x" data-act="delTrack" data-name="${esc(t)}" title="Delete track">×</button>` : ''}</span></summary>` +
      (ids.length ? ids.map(id => {
        const v = S.v[id], st = status(id), u = U(id), d = (S.w[id] && S.w[id].dur) || v.dur;
        return `<div class="vrow"><span class="dot ${st}" data-tip="${STATUS[st]}"></span><div class="t" data-act="open" data-id="${id}"><div>${esc(vt(id))}</div><div class="small muted">${esc(STATUS[st])}${d ? ' · ' + clock(d) : ''}${u != null ? ' · ' + u + '%' : ''}</div></div><button class="btn x" data-act="remove" data-id="${id}" title="Remove from library">×</button></div>`;
      }).join('') : `<p class="small muted" style="margin:8px 0 0">No videos yet.</p>`) + `</details>`;
  }
  out += `<div class="card"><h3>Add videos</h3><textarea data-bind="links" placeholder="Paste YouTube links, one per line">${esc(S.draft.links)}</textarea><div class="row" style="margin-top:6px">${trackSelect()}<button class="btn pri" data-act="addLinks">Add</button></div></div>` +
    `<div class="card"><h3>New track</h3><div class="row"><input id="newTrack" class="grow" type="text" placeholder="e.g. Python fundamentals"><button class="btn" data-act="addTrack">Add track</button></div></div>`;
  return out;
}

// ---- stats: flat usage dashboard (week bars, track strip, day donut, per-video list) ----
const SLOTS = ['#b8431f', '#2f6f4a', '#c58a1b', '#3d5a80', '#8a4f7d', '#5f7a61', '#a8321c', '#6b6a5f'];
const DRIFT = '#8b8677';
const trackColor = t => { const i = S.tracks.indexOf(t); return i < 0 ? DRIFT : SLOTS[i % SLOTS.length]; };
const longDur = s => { const m = Math.round((s || 0) / 60), h = Math.floor(m / 60); return h ? `${h} hr, ${m % 60} min` : `${m} min`; };
const fineDur = s => { s = Math.round(s || 0); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; return (h ? h + 'h ' : '') + (h || m ? m + 'm ' : '') + x + 's'; };
const cut = (s, n) => s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s;

function weekChart(ds, sel) {
  const W = 340, H = 132, L = 42, R = 336, T = 16, B = 104, band = (R - L) / ds.length, bw = Math.min(26, band - 12);
  const top = Math.max(...ds.map(d => d.learn / 3600), .5), step = top <= 1 ? .5 : top <= 3 ? 1 : 2, max = Math.ceil(top / step) * step + (top % step > step * .8 ? step : 0);
  const y = h => B - (h / max) * (B - T);
  let g = `<text x="7" y="${(T + B) / 2}" text-anchor="middle" transform="rotate(-90 7 ${(T + B) / 2})">Hours</text>`;
  for (let h = 0; h <= max + 1e-9; h += step) g += `<line class="grid" x1="${L}" x2="${R}" y1="${y(h)}" y2="${y(h)}"/><text x="${L - 4}" y="${y(h) + 3}" text-anchor="end">${h.toFixed(1)} h</text>`;
  ds.forEach((d, i) => {
    const x = L + i * band + (band - bw) / 2, hrs = d.learn / 3600, yy = y(hrs);
    if (B - yy >= .5) g += `<rect x="${x}" y="${yy}" width="${bw}" height="${B - yy}" fill="var(--wb)"/>`;
    g += `<text class="val" x="${x + bw / 2}" y="${yy - 4}" text-anchor="middle">${hrs.toFixed(1)} h</text>`;
    g += `<text class="${i === sel ? 'sel' : ''}" x="${x + bw / 2}" y="${B + 13}" text-anchor="middle">${d.date.toLocaleDateString(undefined, { weekday: 'short' })}</text>`;
    if (i === sel) g += `<rect x="${x}" y="${B + 18}" width="${bw}" height="2" fill="var(--wb)"/>`;
    g += `<rect class="hit" data-act="pickDay" data-i="${i}" x="${L + i * band}" y="${T - 10}" width="${band}" height="${B - T + 30}" data-tip="<b>${d.date.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short' })}</b><br>Learning ${fineDur(d.learn)}<br>Drift ${fineDur(d.drift)}"/>`;
  });
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Hours of learning per day, last 7 days">${g}</svg>`;
}

function donut(parts, total) {
  const W = 340, H = 210, cx = 170, cy = 105, r = 68, C = 2 * Math.PI * r, gap = parts.length > 1 ? 4 : 0;
  let acc = 0, g = '';
  for (const p of parts) {
    const len = C * p.sec / total, mid = (acc + len / 2) / C * 2 * Math.PI - Math.PI / 2;
    g += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${p.color}" stroke-width="13" stroke-dasharray="${Math.max(1, len - gap)} ${C}" stroke-dashoffset="${-acc}" transform="rotate(-90 ${cx} ${cy})" data-tip="<b>${esc(esc(p.label))}</b><br>${fineDur(p.sec)} · ${Math.round(100 * p.sec / total)}%"/>`;
    if (p.sec / total >= .08) {
      const lx = cx + Math.cos(mid) * (r + 16), ly = cy + Math.sin(mid) * (r + 16) + 3, c = Math.cos(mid);
      g += `<text class="lab" x="${lx}" y="${ly}" text-anchor="${c > .25 ? 'start' : c < -.25 ? 'end' : 'middle'}">${esc(cut(p.label, 15))}</text>`;
    }
    acc += len;
  }
  return `<svg class="chart donut" viewBox="0 0 ${W} ${H}" role="img" aria-label="Share of time by video">${g}</svg>`;
}

function viewStats() {
  const ds = lastDays(7), sel = Math.max(0, Math.min(6, 6 - (S.statBack || 0))), d = ds[sel], rec = S.days[d.k] || {};
  const rows = Object.entries(rec.vids || {}).map(([id, sec]) => ({ id, sec, v: S.v[id] })).sort((a, b) => b.sec - a.sec)
    .map(r => ({ ...r, label: r.v ? vt(r.id) : 'Removed video', track: r.v ? r.v.track : null, color: r.v ? trackColor(r.v.track) : DRIFT }));
  const total = d.learn + d.drift;

  // track strip
  const by = {}; for (const r of rows) by[r.track || 'Removed'] = (by[r.track || 'Removed'] || 0) + r.sec;
  const cats = Object.entries(by).map(([name, sec]) => ({ name, sec, color: trackColor(name) })).sort((a, b) => b.sec - a.sec);
  if (d.drift) cats.push({ name: 'Drift', sec: d.drift, color: DRIFT });
  const strip = total ? `<div class="strip">${cats.map(c => `<span style="flex:${c.sec} 0 0;background:${c.color}" data-tip="<b>${esc(esc(c.name))}</b><br>${fineDur(c.sec)}">${c.sec / total >= .16 ? esc(c.name) : ''}</span>`).join('')}</div>` : '';

  // donut: top 4 videos, the rest folded, drift last
  const parts = rows.slice(0, 4).map(r => ({ label: r.label, sec: r.sec, color: r.color }));
  const rest = rows.slice(4).reduce((a, r) => a + r.sec, 0);
  if (rest) parts.push({ label: 'Other videos', sec: rest, color: '#b9b7af' });
  if (d.drift) parts.push({ label: 'Drift', sec: d.drift, color: DRIFT });

  const wk = lastDays(7), wl = wk.reduce((a, x) => a + x.learn, 0), wd = wk.reduce((a, x) => a + x.drift, 0);
  const us = S.lib.map(U).filter(x => x != null), avg = us.length ? Math.round(us.reduce((a, b) => a + b, 0) / us.length) : null, st = streak();
  const dayName = (sel === 6 ? 'Today, ' : sel === 5 ? 'Yesterday, ' : '') + d.date.toLocaleDateString(undefined, sel >= 5 ? { weekday: 'long' } : { weekday: 'long', day: 'numeric', month: 'short' });
  const maxSec = Math.max(d.drift, ...rows.map(r => r.sec), 1);
  const row = (title, tag, color, sec, extra, id) => `<tr class="tr"${id ? ` data-act="open" data-id="${id}"` : ''}><td class="c-v"><div class="ut">${esc(title)}</div>${extra ? `<div class="small muted">${extra}</div>` : ''}<div class="ubar"><i style="width:${100 * sec / maxSec}%"></i></div></td><td class="c-t"><span class="pill" style="background:color-mix(in srgb, ${color} 82%, #000)">${esc(tag)}</span></td><td class="c-d utime">${fineDur(sec)}</td></tr>`;

  let out = `<h2 class="wbh">Learning (Last 7 Days)</h2>${weekChart(ds, sel)}${strip}
    <div class="wbtotal">${longDur(d.learn)}</div>
    <div class="daynav"><button class="navb" data-act="day" data-d="1" ${sel === 0 ? 'disabled' : ''} aria-label="Previous day">&lt;</button><span>${dayName}</span><button class="navb" data-act="day" data-d="-1" ${sel === 6 ? 'disabled' : ''} aria-label="Next day">&gt;</button></div>`;
  if (!total) out += `<p class="small muted" style="text-align:center;margin:18px 0">Nothing tracked on this day.</p>`;
  else out += donut(parts, total) + `<table class="utable"><thead><tr><th>Video</th><th>Track</th><th class="c-d">Time</th></tr></thead><tbody>` +
    rows.map(r => row(r.label, r.track || 'Removed', r.color, r.sec, r.v ? (U(r.id) == null ? 'Not checked yet' : 'Understanding ' + U(r.id) + '%') + ' · ' + Math.round(cov(r.id) * 100) + '% covered' : '', r.v ? r.id : '')).join('') +
    (d.drift ? row('Shorts and distracting sites', 'Drift', DRIFT, d.drift, '', '') : '') + `</tbody></table>`;

  const count = {}; for (const id of S.lib) count[status(id)] = (count[status(id)] || 0) + 1;
  out += `<div class="wbfacts"><div><b>${st} ${st === 1 ? 'day' : 'days'}</b><span>Streak</span></div><div><b>${avg == null ? '–' : avg + '%'}</b><span>Understanding</span></div><div><b>${wl + wd ? Math.round(100 * wl / (wl + wd)) + '%' : '–'}</b><span>Focus, 7 days</span></div></div>`;
  out += `<h2 class="wbh2">Where you stand</h2><div class="small">${S.lib.length} videos · ${count.understood || 0} understood · ${count.watched || 0} watched, not yet understood · ${count.watching || 0} in progress · ${count.new || 0} not started</div>` +
    S.tracks.map(t => { const ids = S.lib.filter(id => S.v[id].track === t); if (!ids.length) return ''; const und = ids.filter(id => status(id) === 'understood').length; return `<div class="urow"><div class="uh"><span class="ut">${esc(t)}</span><span class="utime">${und}/${ids.length} understood</span></div><div class="ubar"><i style="width:${100 * und / ids.length}%;background:${trackColor(t)}"></i></div></div>`; }).join('');
  const ml = memLists(), pc = pace();
  out += `<h2 class="wbh2">What Retain remembers about you</h2>
    <div class="wbfacts" style="margin-top:4px"><div><b>${ml.known.length}</b><span>Words you know</span></div><div><b>${ml.learning.length}</b><span>Still learning</span></div><div><b>${pc.sure ? pc.level : '–'}</b><span>Level${pc.sure ? '' : ' (needs more data)'}</span></div></div>
    <div class="small" style="margin-top:6px">Usual speed ${pc.speed ? pc.speed.toFixed(2).replace(/0$/, '') + 'x' : '–'} · rewinds ${pc.rewinds == null ? '–' : pc.rewinds.toFixed(1)} per 10 min · needed help with ${pc.need == null ? '–' : Math.round(pc.need * 100) + '%'} of suggested words</div>` +
    (ml.learning.length ? `<div class="small muted" style="margin:8px 0 4px">Still learning. Tap one once you know it.</div><div class="chips">${ml.learning.slice(0, 40).map(k => `<button class="chip" data-act="know" data-term="${esc(k)}">${esc(k)}</button>`).join('')}</div>` : '') +
    `<div class="row" style="margin-top:10px"><button class="btn" data-act="forget">${S.confirmForget ? 'Click again to erase the memory' : 'Forget everything'}</button></div>`;
  return out;
}

function viewSettings() {
  const s = S.settings;
  return `<div class="card"><h3>AI</h3>
    <div class="small" style="margin-bottom:6px">No API key? Get a free one:</div>
    <div class="row" style="margin-bottom:10px">${Object.entries(FREE_PROVIDERS).map(([k, f]) => `<button class="btn" type="button" data-act="freeKey" data-p="${k}">${esc(f.name)} ↗</button>`).join('')}</div>
    <p class="small muted" style="margin:0 0 10px">Each opens the provider's key page. Free plans have rate limits and can change. Your key stays in this browser.</p>
    <label>Provider<select data-set="provider"><option value="anthropic"${s.provider === 'anthropic' ? ' selected' : ''}>Anthropic (Claude)</option><option value="gemini"${s.provider === 'gemini' ? ' selected' : ''}>Google Gemini (free key from AI Studio)</option><option value="muse"${s.provider === 'muse' ? ' selected' : ''}>Meta Muse (Muse Spark, Meta Model API key)</option><option value="openai"${s.provider === 'openai' ? ' selected' : ''}>OpenAI-compatible (OpenAI, OpenRouter)</option></select></label>
    ${s.key ? '<div class="row ai-key-status"><span class="small">API key saved</span><button class="btn" type="button" data-act="toggleAIKey" aria-expanded="false" aria-controls="aiKeyField">Replace API key</button></div>' : ''}
    <label id="aiKeyField"${s.key ? ' hidden' : ''}>API key<input type="password" data-set="key" autocomplete="new-password"${s.key ? ' disabled' : ''}></label>
    <label>Model<input type="text" list="models" data-set="model" value="${esc(s.model)}"></label><datalist id="models"><option value="gemini-3.5-flash-lite"><option value="gemini-4-hydrogen"><option value="gemini-4-neon"><option value="gemini-3.8-flash"><option value="gemini-3.6-flash"><option value="openai/gpt-oss-20b"><option value="openai/gpt-oss-120b"><option value="google/gemma-4-31b-it:free"><option value="muse-spark-1.3"><option value="muse-spark-1.2"><option value="muse-spark-1.1"><option value="muse-ember-1.0"><option value="muse-wonder-1.0"><option value="claude-haiku-5-5"><option value="claude-sonnet-5-5"></datalist>
    <div class="row" style="margin-bottom:10px"><button class="btn" type="button" data-act="testAI">Test API Key</button></div>
    <label>Base URL (OpenAI-compatible only; Muse and Gemini ignore it)<input type="text" data-set="base" value="${esc(s.base)}"></label>
    <div class="small" style="margin:6px 0">Backup keys: if the main key fails or hits its limit, Retain tries these in order.</div>
    ${(s.fallbacks || []).map((f, i) => `<div data-fb-row="${i}" style="border:1px solid var(--line, #8883);border-radius:8px;padding:8px;margin-bottom:8px">
      <label>Backup ${i + 1}<select data-fb="preset">${Object.entries(FALLBACK_PRESETS).map(([k, v]) => `<option value="${k}"${(f.preset || 'openai') === k ? ' selected' : ''}>${esc(v.label)}</option>`).join('')}</select></label>
      <label>API key<input type="password" data-fb="key" autocomplete="new-password" placeholder="${f.key ? 'Saved. Leave blank to keep it' : 'Paste the key'}"></label>
      <label>Model<input type="text" data-fb="model" value="${esc(f.model || '')}"></label>
      <label>Base URL (OpenAI-compatible only)<input type="text" data-fb="base" value="${esc(f.base || '')}"></label>
      <button class="btn" type="button" data-act="removeFallback" data-i="${i}">Remove backup ${i + 1}</button></div>`).join('')}
    ${(s.fallbacks || []).length < 3 ? '<div class="row" style="margin-bottom:10px"><button class="btn" type="button" data-act="addFallback">Add a backup key</button></div>' : ''}
    <label>Explain things in<input type="text" data-set="lang" value="${esc(s.lang)}"></label>
    <label>How I like answers (added to every AI request)<textarea data-set="style" placeholder="e.g. short, blunt, with one real-world example, no jargon">${esc(s.style)}</textarea></label>
    <label>My own AI, for the "↗" buttons that open a real tab<select data-set="own_ai">${Object.keys(OWN).map(k => `<option value="${k}"${s.own_ai === k ? ' selected' : ''}>${OWN[k][0]}</option>`).join('')}</select></label>
    <label class="chk"><input type="checkbox" data-set="watch_api"${s.watch_api === true ? ' checked' : ''}> Use my API key for watch-page study tools instead of YouTube Ask</label>
    <label class="chk"><input type="checkbox" data-set="background_ai"${s.background_ai === true ? ' checked' : ''}> Allow automatic AI requests</label>
    <p class="small">When off, video detection, title cleanup, and feed checks use local rules. AI search, Tutor, and study tools still work when you use them.</p>
    <label class="chk"><input type="checkbox" data-set="auto_build"${s.auto_build !== false ? ' checked' : ''}> Build study outlines automatically when API-based watch tools and background AI are on</label>
    <h3 style="margin-top:12px">Tracking</h3>
    <label>Daily learning goal (minutes)<input type="number" min="5" max="600" data-set="goal" value="${esc(s.goal)}"></label>
    <label class="chk"><input type="checkbox" data-set="mem_sync"${s.mem_sync ? ' checked' : ''}> Back up the word memory to my Google account (Chrome sync)</label>
    <label class="chk"><input type="checkbox" data-set="plain_thumbs"${s.plain_thumbs !== false ? ' checked' : ''}> Replace YouTube thumbnails with a plain frame from the video itself</label>
    <h3 style="margin-top:12px">Ugly mode</h3>
    <p class="small" style="margin:0 0 6px">Turns these feeds grey and swaps the font. Direct messages are left alone. Time there counts as drift.</p>
    ${[['ugly_on', 'Ugly mode on'], ['ugly_instagram', 'Instagram'], ['ugly_facebook', 'Facebook'], ['ugly_x', 'X / Twitter'], ['ugly_tiktok', 'TikTok'], ['ugly_reddit', 'Reddit']].map(([k, l]) => `<label class="chk"><input type="checkbox" data-set="${k}"${s[k] !== false ? ' checked' : ''}> ${l}</label>`).join('')}
    <h3 style="margin-top:12px">YouTube</h3>
    <label class="chk"><input type="checkbox" data-set="no_shorts"${s.no_shorts !== false ? ' checked' : ''}> Remove Shorts everywhere (shelves, results, sidebar, channel tab)</label>
    <label class="chk"><input type="checkbox" data-set="smart_titles"${s.smart_titles !== false ? ' checked' : ''}> Clean up clickbait titles</label>
    <label class="chk"><input type="checkbox" data-set="focus_on"${s.focus_on ? ' checked' : ''}> Use my learning feed on YouTube Home and show a next lesson while I study</label>
    <label class="chk"><input type="checkbox" data-set="feed_discovery"${s.feed_discovery !== false ? ' checked' : ''}> Automatically find YouTube lessons for my top interests</label>
    <button class="btn pri" data-act="saveSettings" style="margin-top:6px">Save</button></div>
    ${viewReleaseSettings()}<div class="card"><h3>Your data</h3><p class="small" style="margin:0 0 8px">${S.bytes == null ? '' : 'Using ' + (S.bytes / 1048576).toFixed(2) + ' MB on this computer. '}Watch-page transcripts are kept for the latest 30 videos. Captions used to check lessons are stored locally so they can be copied from the feed. Everything is kept in this browser. Back it up or move it with a file. The API key is left out of the backup.</p><div class="row"><button class="btn" data-act="exportData">Export backup</button><label class="btn" style="margin:0;display:inline-block;color:var(--text)">Import backup<input id="importFile" type="file" accept="application/json" hidden></label></div></div>`;
}

// ---------- motion (the `motion` library, bundled as motion-lib.js) ----------
const M = window.Motion, calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const SPRING = { type: 'spring', duration: .5, bounce: 0 };
let viewKey = '', inkSet = false;
function moveInk() {
  if (compactPanel) return;
  const ink = $('#ink'), b = document.querySelector('#tabs button.on'); if (!ink || !b) return;
  const t = `translateX(${b.offsetLeft + 8}px) scaleX(${Math.max(1, b.offsetWidth - 16)})`;
  if (!M || calm() || !inkSet) ink.style.transform = t; else M.animate(ink, { transform: t }, { type: 'spring', duration: .45, bounce: .15 });
  inkSet = true;
}
function enter() {
  if (!M || calm()) return;
  const kids = [...$('#view').children]; if (!kids.length) return;
  M.animate(kids, { opacity: [0, 1], transform: ['translateY(12px)', 'translateY(0px)'] }, { ...SPRING, delay: M.stagger(.05) });
  const bars = $('#view').querySelectorAll('.bar i, .ubar i'); if (bars.length) M.animate(bars, { transform: ['scaleX(0)', 'scaleX(1)'] }, { type: 'spring', duration: .8, bounce: 0, delay: .2 });
}
function render() {
  for (const button of document.querySelectorAll('.top button[data-tab]')) {
    const current = button.dataset.tab === S.tab;
    button.classList.toggle('on', current);
    if (current) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  document.body.className = 'tab-' + S.tab;
  for (const button of document.querySelectorAll('[data-act="focus"]')) {
    button.textContent = 'Focus mode';
    button.classList.toggle('on', !!S.settings.focus_on);
    button.setAttribute('aria-pressed', String(!!S.settings.focus_on));
  }
  refreshActivity();
  const active = document.activeElement;
  const selection = active?.id === 'lessonResearch' ? [active.selectionStart, active.selectionEnd] : null;
  $('#view').innerHTML = S.tab === 'now' ? viewNow() : S.tab === 'feed' ? viewFeed() : S.tab === 'library' ? viewLibrary() : S.tab === 'review' ? viewReview() : S.tab === 'tutor' ? viewTutor() : S.tab === 'stats' ? viewStats() : viewSettings();
  if (S.tab === 'feed' && (selection || (Q.has('search') && !F.searchFocused))) {
    const search = $('#lessonResearch');
    F.restoringSearchFocus = true;
    search?.focus();
    F.restoringSearchFocus = false;
    if (selection) search?.setSelectionRange(...selection);
    F.searchFocused = true;
  }
  syncMusicSpectrum();
  refreshSearchHint();
  if (S.tab === 'feed' && minimalHome && !F.animatedOverview && $('.topic-stacks')) {
    F.animatedOverview = true;
    animateStackOverview();
  }
  const key = S.tab + (S.tab === 'tutor' ? (activePlan() && !S.tutor.form ? 'p' : 'f') : '') + (S.quiz ? 'q' : ''); moveInk(); if (key !== viewKey) { viewKey = key; enter(); }
}

Promise.all([loadAll(), loadNotes()]).then(() => { render(); if (!Q.has('search')) loadFeed(S.tab === 'feed'); });

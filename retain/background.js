// Background worker: opens the side panel, and does the AI work that content scripts ask for
// (is this video learning? what is a plain title for it?). Content scripts cannot call the AI
// APIs themselves because pages enforce CORS on them, so they message this worker.
importScripts('update-install.js', 'update-check.js', 'ai.js', 'context.js', 'feed-verification.js', 'learning-feed.js', 'saved-lessons.js', 'recap-worker.js');

chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});

const get = k => chrome.storage.local.get(k);
const set = o => chrome.storage.local.set(o);
const CAP = 2500;
const keepAlive = () => setInterval(() => chrome.runtime.getPlatformInfo(() => {}), 20000);   // a worker with pending work is not put to sleep
async function withAlive(fn) { const t = keepAlive(); try { return await fn(); } finally { clearInterval(t); } }
async function settings() { return (await get('settings')).settings || {}; }

// ---------- two small caches, kept in storage ----------
// cls: id -> [learning flag, topic, reason, time, source, confidence, video kind, kind schema version]
// pt:  id -> plain title
const mem = { cls: null, pt: null }, timers = {};
async function load(name) { if (!mem[name]) mem[name] = (await get(name))[name] || {}; return mem[name]; }
function save(name) {
  clearTimeout(timers[name]);
  timers[name] = setTimeout(() => {
    const m = mem[name], ks = Object.keys(m);
    if (ks.length > CAP) {
      if (name === 'cls') ks.sort((a, b) => (m[a][3] || 0) - (m[b][3] || 0)).slice(0, ks.length - CAP).forEach(k => delete m[k]);
      else ks.slice(0, ks.length - CAP).forEach(k => delete m[k]);
    }
    set({ [name]: m });
  }, 1500);
}

// ---------- is it learning? ----------
const NOT_TITLE = /\b(official\s+)?(movie\s+|film\s+|game\s+|series\s+|teaser\s+)?(trailer|teaser)\b|official\s+(music\s+)?video|lyrics?\s+video|\bmusic\s+video\b|\bhighlights?\b|\breaction\b|\bvlog\b|\bprank\b|\bgameplay\b|\bfull\s+movie\b|\bsong\b|\bremix\b|\bepisode\s+\d+/i;
const LEARN_TITLE = /\b(tutorial|course|lecture|lesson|explained|how\s+(to|does|do|it\s+works|\w+(\s+\w+)?\s+works?)|introduction\s+to|intro\s+to|learn|guide|crash\s+course|masterclass|workshop|walkthrough|for\s+beginners|fundamentals|deep\s+dive|from\s+scratch|roadmap|documentary)\b/i;
const NOT_CAT = /^(music|gaming|entertainment|comedy|film\s*(&|and)\s*animation|sports|pets\s*(&|and)\s*animals|travel\s*(&|and)\s*events|shows|trailers|movies)$/i;
const LEARN_CAT = /^(education|science\s*(&|and)\s*technology|howto\s*(&|and)\s*style)$/i;

// Entertainment that is never learning, even when the uploader files it under Education or says it teaches values.
// Matched on title and channel. Only the user's own override beats this.
const DENY = /chh?ota\s*bheem|green\s*gold|tmkoc|taarak\s*mehta|ooltah|chashmah|sab\s*tv|sony\s*sab|peppa|cocomelon|little\s*baby\s*bum|pinkfong|baby\s*shark|tom\s*(and|&)\s*jerry|doraemon|shin[\s-]*chan|motu\s*patlu|oggy|ben\s*10|mr\.?\s*bean|mickey|paw\s*patrol|bluey|krishna\s*(cartoon|serial)|cartoon|kids?\s*(songs?|rhymes?|videos?|show)|nursery|rhymes?|sitcom|soap|serial|web\s*series|full\s*episodes?|latest\s*episode|episode\s*\d+|stand-?up|comedy\s*(show|scene|clip|video)|funny\s*(video|clip|moments)|bollywood|movie\s*scene|film\s*scene|trailer|teaser|music\s*video|lyrics?|\bsongs?\b|jukebox|remix|status\s*video|reels?|prank|asmr|let'?s\s*play|gameplay|bigg\s*boss|kapil\s*sharma|zee\s*tv|star\s*plus|colors\s*tv|netflix|amazon\s*prime|hotstar/i;

function rules(m) {
  const cat = (m.category || '').replace(/&amp;/g, '&').trim(), title = m.title || '', bad = NOT_TITLE.test(title), good = LEARN_TITLE.test(title);
  const kind = rtContext.video(m);
  let learning, why, sure = false;
  if (kind === 'music') { learning = false; why = 'The video metadata identifies this as music.'; sure = true; }
  else if (rtContext.entertainment(m) || (DENY.test(title + ' ' + (m.channel || '')) && !good)) { learning = false; why = 'The title or channel indicates entertainment.'; sure = true; }
  else if (m.inPlan) { learning = true; why = 'This video is part of your study plan.'; sure = true; }
  else if (bad && !good) { learning = false; why = 'The title reads like a trailer, clip, song or highlight reel.'; sure = true; }
  else if (NOT_CAT.test(cat) && !good) { learning = false; why = 'YouTube files this under ' + cat + '.'; }
  else if (LEARN_CAT.test(cat) && !bad) { learning = true; why = 'YouTube files this under ' + cat + '.'; }
  else if (good) { learning = true; why = 'The title promises a lesson or explanation.'; }
  else { learning = false; why = 'Nothing in the title or category says it teaches something.'; }
  return { learning, reason: why, sure, topic: learning ? rtContext.infer(title) : '', kind: learning ? 'learning' : kind, src: 'rules', conf: sure ? 80 : 50 };
}

async function classify(m, force) {
  const cls = await load('cls'), st = await settings(), old = cls[m.id];
  let v = rules(m);
  const allowAI = Boolean(st.key && (force || st.background_ai === true));
  const labels = await get(['learning:' + m.id, 'ask-music:' + m.id]);
  const preference = labels['learning:' + m.id];
  const askMusic = labels['ask-music:' + m.id] === true;
  if (typeof preference === 'boolean') return choiceVerdict(preference, askMusic ? 'music' : v.kind);
  if (askMusic) return { learning: false, kind: 'music', reason: 'YouTube Ask identified a song or performance.', topic: '', src: 'youtube-ask' };
  // Recheck earlier AI rejections that never distinguished music from other videos.
  const needsKind = allowAI && old?.[4] === 'ai' && !old[0] && old[7] !== 1;
  const matchesRules = !allowAI && Boolean(old?.[0]) === v.learning && old?.[6] === v.kind;
  const cached = old && (old[4] === 'user' ||
    (v.kind !== 'music' && !rtContext.entertainment(m) && (old[4] !== 'rules' || matchesRules)));
  if (cached && !force && !needsKind) {
    return { learning: !!old[0], topic: old[1] || (old[0] ? rtContext.infer(m.title || '') : ''), reason: old[2], src: old[4], conf: old[5], kind: old[0] ? 'learning' : old[6] || v.kind };
  }
  if (!v.sure && allowAI) {
    try {
      if (!m.plan) {
        const { plans = [], plan_active } = await get(['plans', 'plan_active']);
        m.plan = plans.find(p => p.id === plan_active)?.topic;
      }
      const goal = m.plan ? ` The learner is currently following a study plan on "${m.plan}".` : '';
      const sys = 'You decide whether a YouTube video is something a person learns from (it teaches a skill, a concept, or how something works) or is entertainment or distraction. Reply with one valid JSON object and nothing else.';
      const user = `Decide for this video.${goal}

Title: ${m.title}
Channel: ${m.channel || 'unknown'}
YouTube category: ${m.category || 'unknown'}
Length: ${m.dur ? Math.round(m.dur / 60) + ' minutes' : 'unknown'}
Description: ${(m.desc || '').slice(0, 600) || 'not available'}

It counts as LEARNING when it teaches or explains something the viewer could understand better or do afterwards: tutorials, courses, lectures, technical or scientific explainers, documentaries that explain how or why, long interviews where an expert explains their field.
It does NOT count when it is a movie, TV show, serial, sitcom or cartoon (including children's cartoons such as Chhota Bheem, Peppa Pig or Tom and Jerry, and Indian TV shows such as Taarak Mehta Ka Ooltah Chashmah), a trailer or teaser, music, kids' songs or rhymes, a clip, a highlight reel, gameplay for fun, a reaction, a vlog, comedy, celebrity or gossip news, sports, or a product ad. Entertainment that claims to teach morals, colours or letters is still entertainment. When in doubt, answer false. Set kind to "music" when the main content is a song, a concert performance, a cover, a remix, or a fan-made studio rendition of a track. Use the artist and track title, the description, and the category together. Reactions, music analysis, production tutorials, and discussions about a song use "other". A video ABOUT a movie is only learning if it teaches film-making or analysis in depth.

Return JSON: {"learning": true or false, "kind": "music or other", "confidence": 0-100, "topic": "two to four words, or empty if not learning", "reason": "one short sentence for the learner saying why"}`;
      const j = rtParse(await withAlive(() => rtAI(st, sys, user, 400)));
      const music = String(j.kind || '').trim().toLowerCase() === 'music';
      const learning = !music && j.learning === true;
      v = { learning, reason: String(j.reason || '').slice(0, 200), topic: String(j.topic || '').slice(0, 40), kind: music ? 'music' : learning ? 'learning' : v.kind === 'learning' ? 'unknown' : v.kind, src: 'ai', conf: Math.max(0, Math.min(100, Math.round(Number(j.confidence) || 70))), sure: true };
    } catch (e) { v.reason += ' (Using metadata because the AI could not be reached.)'; return { ...v, temp: true }; }
  }
  cls[m.id] = [v.learning ? 1 : 0, v.topic, v.reason, Date.now(), v.src, v.conf, v.kind, 1];
  save('cls');
  return v;
}

function choiceVerdict(learning, kind = 'unknown') {
  return { learning, reason: learning ? 'You marked this as learning.' : 'You marked this as entertainment or something else.', kind: learning ? 'learning' : kind, topic: '', src: 'user', conf: 100 };
}

async function setLearningChoice(id, learning) {
  if (!videoID(id) || typeof learning !== 'boolean') throw new Error('Invalid learning choice.');
  await set({ ['learning:' + id]: learning });
  return { ok: true };
}

// ---------- plain titles ----------
function jsonString(buf, i) {   // buf[i] is an opening quote; null until the closing quote has arrived
  for (let j = i + 1; j < buf.length; j++) { const c = buf[j]; if (c === '\\') j++; else if (c === '"') { try { return JSON.parse(buf.slice(i, j + 1)); } catch (e) { return ''; } } }
  return null;
}
// The description sits about 800 KB into a watch page, so the download is stopped as soon as it has arrived.
async function readDesc(id) {
  const r = await fetch('https://www.youtube.com/watch?v=' + id + '&hl=en', { credentials: 'include' });
  if (!r.ok || !r.body) return '';
  const rd = r.body.getReader(), dec = new TextDecoder(); let buf = '', total = 0;
  try {
    while (true) {
      const { done, value } = await rd.read(); if (done) break;
      buf += dec.decode(value, { stream: true }); total += value.length;
      const i = buf.indexOf('"shortDescription":"');
      if (i >= 0) { const s = jsonString(buf, i + 19); if (s != null) return s; }
      if (total > 3e6) break;
    }
  } finally { try { rd.cancel(); } catch (e) {} }
  return '';
}

const queue = new Map();   // id -> { title, channel }
let working = false;
async function pump() {
  if (working) return; working = true;
  try {
    await withAlive(async () => {
      while (queue.size) {
        const st = await settings(); if (!st.key || st.background_ai !== true || st.smart_titles === false) { queue.clear(); break; }
        const batch = [...queue.entries()].slice(0, 8); batch.forEach(([id]) => queue.delete(id));
        const descs = []; let next = 0;
        await Promise.all([0, 1].map(async () => { while (next < batch.length) { const k = next++; try { descs[k] = (await readDesc(batch[k][0])).replace(/\s+/g, ' ').slice(0, 450); } catch (e) { descs[k] = ''; } } }));
        const list = batch.map(([id, m], i) => `${id} | title: ${m.title} | channel: ${m.channel || '?'} | description: ${descs[i] || 'not available'}`).join('\n');
        const sys = 'You rewrite YouTube titles so they say plainly what the video is about. Reply with one valid JSON object and nothing else.';
        const user = `Rewrite each title from what the video really covers (use the description to check). Rules: plain and factual, no clickbait, no hype words, no emoji, no ALL CAPS, no cliffhangers or questions that tease; at most 80 characters; keep the specific names, versions and numbers that matter; do not add facts that are not in the title or description; if the title is already plain, return it unchanged.

${list}

Return JSON: {"titles": {"<id>": "<plain title>", ...}} with every id above.`;
        try {
          const j = rtParse(await rtAI(st, sys, user, 1200)), pt = await load('pt');
          for (const [id, m] of batch) { const t = j.titles && j.titles[id]; if (t && typeof t === 'string') pt[id] = t.replace(/\s+/g, ' ').trim().slice(0, 120); else pt[id] = m.title; }
          save('pt');
        } catch (e) { /* leave them out of the cache so they are tried again next time they are seen */ }
      }
    });
  } finally { working = false; if (queue.size) pump(); }
}
async function titles(items) {
  const pt = await load('pt'), out = {}, st = await settings();
  for (const it of items) {
    if (pt[it.id]) out[it.id] = pt[it.id];
    else if (st.key && st.background_ai === true && st.smart_titles !== false && !queue.has(it.id)) queue.set(it.id, { title: it.title, channel: it.channel });
  }
  if (queue.size) pump();
  return out;
}

const REVIEW_DAYS = [1, 3, 7, 14, 30];

async function changeNote(m) {
  if (m.action === 'save' && !m.id) {
    const source = m.source || {};
    if (!/^[\w-]{11}$/.test(source.videoId || '') || !Number.isSafeInteger(source.time) || source.time < 0) {
      throw new Error('The note needs a valid video and timestamp.');
    }
    const id = crypto.randomUUID(), now = Date.now();
    await set({ ['note:' + id]: {
      ...noteText(m), videoId: source.videoId, time: source.time,
      title: String(source.title || source.videoId).slice(0, 500), channel: String(source.channel || '').slice(0, 200),
      created: now, revision: crypto.randomUUID(), step: 0, dueAt: now
    } });
    return;
  }
  if (!/^[\da-f-]{36}$/.test(m.id || '')) throw new Error('Invalid note.');
  const key = 'note:' + m.id;
  await navigator.locks.request(key, async () => {
    const note = (await get(key))[key];
    if (!note || note.revision !== m.revision) throw new Error('This note changed in another panel. Reopen it and try again.');
    if (m.action === 'delete') {
      await chrome.storage.local.remove(key);
      return;
    }
    const now = Date.now();
    if (m.action === 'save') {
      const fields = noteText(m);
      if (fields.text === note.text && fields.prompt === note.prompt) return;
      Object.assign(note, fields, { step: 0, dueAt: now });
    } else if (m.action === 'rate' && note.prompt && note.dueAt <= now && ['again', 'remembered'].includes(m.rating)) {
      const remembered = m.rating === 'remembered';
      const delay = remembered ? REVIEW_DAYS[note.step] * 86400000 : 600000;
      note.step = remembered ? Math.min(note.step + 1, REVIEW_DAYS.length - 1) : 0;
      note.dueAt = now + delay;
    } else throw new Error('This card is no longer due.');
    note.revision = crypto.randomUUID();
    await set({ [key]: note });
  });
}

function noteText(m) {
  const text = String(m.text ?? '').trim(), prompt = String(m.prompt ?? '').trim();
  if (!text) throw new Error('Write a note before saving.');
  if (text.length > 4000 || prompt.length > 300) throw new Error('The note or recall question is too long.');
  return { text, prompt };
}

chrome.runtime.onMessage.addListener((m, _s, send) => {
  if (m.type === 'chrome-updates' && _s.url?.startsWith(chrome.runtime.getURL('panel.html'))) {
    withAlive(() => handleChromeUpdates(m)).then(send, e => send({ error: e.message }));
    return true;
  }
  if (m.type === 'roast-interests') {
    roastInterests().then(topics => send({ topics }), () => send({ topics: [] }));
    return true;
  }
  if (m.type === 'open-retain-feed' && _s.url?.startsWith('https://www.youtube.com/')) {
    chrome.tabs.create({ url: chrome.runtime.getURL('panel.html') + '?feed=1' }).then(() => send({ ok: true }), e => send({ error: e.message }));
    return true;
  }
  if (m.type === 'rename-feed-stack' && _s.url?.startsWith(chrome.runtime.getURL('panel.html'))) {
    renameFeedStack(m.key, m.name).then(send, e => send({ error: e.message }));
    return true;
  }
  if (m.type === 'native-lesson-search' && Number.isInteger(_s.tab?.id)) {
    const youtube = _s.frameId === 0 && _s.url?.startsWith('https://www.youtube.com/');
    const panel = _s.url?.startsWith(chrome.runtime.getURL('panel.html')) && new URL(_s.url).searchParams.has('embed');
    if ((youtube && ['start', 'clear'].includes(m.action)) || (panel && ['read', 'clear'].includes(m.action))) {
      withAlive(() => nativeLessonSearch(m, _s.tab.id)).then(send, e => send({ error: e.message }));
      return true;
    }
  }
  if (m.type === 'research-lesson' && _s.url?.startsWith(chrome.runtime.getURL(''))) {
    withAlive(() => researchLesson(m.query)).then(send, e => send({ error: e.message }));
    return true;
  }
  if (m.type === 'saved-lesson') {
    saveLesson(m, _s).then(send, e => send({ error: e.message }));
    return true;
  }
  if (m.type === 'copy-feed-transcript' && _s.url?.startsWith(chrome.runtime.getURL(''))) {
    withAlive(() => copyableTranscript(m.id)).then(send, e => send({ error: e.message }));
    return true;
  }
  if (m.type === 'lesson-recap') {
    requestRecap(m.id).then(send, e => send({ error: e.message }));
    return true;
  }
  if (m.type === 'learning-feed' || m.type === 'feed-feedback') {
    const fn = m.type === 'learning-feed' ? requestFeed : changeFeed;
    fn(m).then(send, e => send({ error: e.message }));
    return true;
  }
  if (m.type === 'change-note') {
    changeNote(m).then(() => send({ ok: true }), e => send({ error: e.message }));
    return true;
  }
  if (m.type === 'classify') { classify(m.item, m.force).then(send, e => send({ error: String(e.message || e) })); return true; }
  if (m.type === 'titles') { titles(m.items || []).then(send, () => send({})); return true; }
  if (m.type === 'override') {
    setLearningChoice(m.id, m.learning).then(send, e => send({ error: e.message }));
    return true;
  }
  if (m.type === 'pt_flush') { save('pt'); send({ ok: true }); }
});

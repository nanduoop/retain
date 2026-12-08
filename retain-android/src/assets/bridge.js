// Android WebView shim for Retain core scripts (Chrome Extension APIs, native HTTP fetch,
// storage persistence, locks, YouTube transcript fetcher, classification, and share intents).
(() => {
  'use strict';

  const android = () => window.RetainAndroid || null;
  const clone = v => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

  // ---------- polyfills: AbortSignal.timeout & crypto.randomUUID ----------
  if (typeof AbortSignal !== 'undefined' && !AbortSignal.timeout) {
    AbortSignal.timeout = ms => {
      const c = new AbortController();
      setTimeout(() => {
        try { c.abort(new DOMException('TimeoutError', 'TimeoutError')); }
        catch { c.abort(); }
      }, ms);
      return c.signal;
    };
  }

  if (typeof crypto !== 'undefined' && !crypto.randomUUID) {
    crypto.randomUUID = () => {
      const b = new Uint8Array(16);
      crypto.getRandomValues(b);
      b[6] = (b[6] & 0x0f) | 0x40;
      b[8] = (b[8] & 0x3f) | 0x80;
      const h = Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
      return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
    };
  }

  // ---------- navigator.locks polyfill ----------
  if (!navigator.locks || typeof navigator.locks.request !== 'function') {
    const queues = new Map();
    const locksPolyfill = {
      request(name, optionsOrCb, maybeCb) {
        const cb = typeof optionsOrCb === 'function' ? optionsOrCb : maybeCb;
        const prev = queues.get(name) || Promise.resolve();
        const next = prev.catch(() => {}).then(() => cb({ name, mode: 'exclusive' }));
        const cleanup = next.finally(() => {
          if (queues.get(name) === cleanup) queues.delete(name);
        });
        queues.set(name, cleanup);
        return next;
      }
    };
    try {
      Object.defineProperty(navigator, 'locks', { value: locksPolyfill, configurable: true });
    } catch {
      window.navigatorLocks = locksPolyfill;
    }
  }

  // ---------- Native Fetch Polyfill ----------
  const nativeFetch = typeof window.fetch === 'function' ? window.fetch.bind(window) : null;
  const httpPending = new Map();
  let httpSeq = 1;

  function makeAbortError() {
    try { return new DOMException('The operation was aborted.', 'AbortError'); }
    catch { const e = new Error('The operation was aborted.'); e.name = 'AbortError'; return e; }
  }

  function makeResponse(payload, fallbackUrl) {
    const bodyText = typeof payload.body === 'string'
      ? payload.body
      : typeof payload.text === 'string'
        ? payload.text
        : payload.data != null
          ? (typeof payload.data === 'string' ? payload.data : JSON.stringify(payload.data))
          : '';
    const status = Number.isFinite(Number(payload.status)) ? Number(payload.status) : (payload.ok ? 200 : 500);
    const ok = typeof payload.ok === 'boolean' ? payload.ok : (status >= 200 && status < 300);
    const headerObj = payload.headers && typeof payload.headers === 'object' ? payload.headers : {};
    let headers;
    try {
      headers = new Headers();
      for (const [k, v] of Object.entries(headerObj)) {
        if (k && v != null) {
          try { headers.set(k, Array.isArray(v) ? v.join(', ') : String(v)); } catch {}
        }
      }
    } catch {
      headers = { get: k => headerObj[k] || headerObj[String(k).toLowerCase()] || null };
    }
    let bodyUsed = false;
    const consume = () => { bodyUsed = true; return bodyText; };
    return {
      ok,
      status,
      statusText: String(payload.statusText || ''),
      url: String(payload.url || fallbackUrl || ''),
      headers,
      get bodyUsed() { return bodyUsed; },
      text: async () => consume(),
      json: async () => JSON.parse(consume()),
      arrayBuffer: async () => new TextEncoder().encode(consume()).buffer,
      blob: async () => new Blob([consume()]),
      clone() { return makeResponse({ ...payload, body: bodyText }, fallbackUrl); }
    };
  }

  window.__retainHttpDone = function (reqId, payloadJson) {
    const entry = httpPending.get(String(reqId));
    if (!entry) return;
    httpPending.delete(String(reqId));
    if (entry.signal && entry.onAbort) {
      try { entry.signal.removeEventListener('abort', entry.onAbort); } catch {}
    }
    let payload = payloadJson;
    if (typeof payloadJson === 'string') {
      try { payload = JSON.parse(payloadJson); }
      catch (e) { entry.reject(new Error('Invalid HTTP bridge payload: ' + e.message)); return; }
    }
    if (!payload || (payload.error && !payload.status)) {
      entry.reject(new Error(payload?.error || 'Network request failed'));
      return;
    }
    entry.resolve(makeResponse(payload, entry.url));
  };

  function invokeNativeHttpFetch(bridge, reqId, url, method, headersObj, body) {
    const headersJson = JSON.stringify(headersObj || {});
    const bodyStr = body == null ? '' : String(body);
    try {
      bridge.httpFetch(reqId, url, method, headersJson, bodyStr);
    } catch (e) {
      // Fallback for 2-arg or 3-arg Java bridge signatures if ever used.
      try {
        bridge.httpFetch(reqId, url, JSON.stringify({ method, headers: headersObj || {}, body: bodyStr }));
      } catch {
        try {
          bridge.httpFetch(reqId, JSON.stringify({ url, method, headers: headersObj || {}, body: bodyStr }));
        } catch {
          throw e;
        }
      }
    }
  }

  window.fetch = async function (input, init = {}) {
    let url = '';
    let method = init.method;
    const headersObj = {};
    let body = init.body;
    const signal = init.signal || (typeof Request !== 'undefined' && input instanceof Request ? input.signal : undefined);

    if (typeof Request !== 'undefined' && input instanceof Request) {
      url = input.url;
      method = method || input.method;
      input.headers.forEach((v, k) => { headersObj[k] = v; });
      if (body == null && method && method.toUpperCase() !== 'GET' && method.toUpperCase() !== 'HEAD') {
        try { body = await input.clone().text(); } catch {}
      }
    } else {
      url = String(input);
    }

    if (init.headers) {
      if (init.headers instanceof Headers) init.headers.forEach((v, k) => { headersObj[k] = v; });
      else if (Array.isArray(init.headers)) for (const [k, v] of init.headers) headersObj[k] = v;
      else Object.assign(headersObj, init.headers);
    }

    method = String(method || 'GET').toUpperCase();
    const isSameOrigin = location.origin && location.origin !== 'null' && (url.startsWith(location.origin + '/') || url === location.origin);
    const isExternal = /^https?:\/\//i.test(url) && !isSameOrigin;
    const bridge = android();

    if (!isExternal || !bridge || typeof bridge.httpFetch !== 'function') {
      if (!nativeFetch) throw new Error('fetch is unavailable');
      return nativeFetch(input, init);
    }

    if (signal?.aborted) throw signal.reason || makeAbortError();
    if (body instanceof URLSearchParams) body = body.toString();
    else if (body != null && typeof body !== 'string') body = String(body);

    const reqId = 'r' + (httpSeq++);
    return new Promise((resolve, reject) => {
      const entry = { resolve, reject, url, signal, onAbort: null };
      if (signal) {
        entry.onAbort = () => {
          if (httpPending.delete(reqId)) reject(signal.reason || makeAbortError());
        };
        signal.addEventListener('abort', entry.onAbort, { once: true });
      }
      httpPending.set(reqId, entry);
      try {
        invokeNativeHttpFetch(bridge, reqId, url, method, headersObj, body);
      } catch (err) {
        httpPending.delete(reqId);
        if (signal && entry.onAbort) signal.removeEventListener('abort', entry.onAbort);
        reject(err);
      }
    });
  };

  // ---------- Storage Shim (chrome.storage.local + global get/set/remove) ----------
  const LOCAL_FALLBACK_KEY = 'retain_android_storage_v1';
  const storageCache = {};
  const storageListeners = new Set();

  function loadInitialStorage() {
    const bridge = android();
    if (bridge && typeof bridge.storageGetAll === 'function') {
      try {
        const raw = bridge.storageGetAll();
        const parsed = typeof raw === 'string' ? (raw ? JSON.parse(raw) : {}) : (raw || {});
        if (parsed && typeof parsed === 'object') {
          for (const [k, v] of Object.entries(parsed)) {
            if (typeof v === 'string' && (v.startsWith('{') || v.startsWith('[') || v === 'true' || v === 'false' || v === 'null' || /^-?\d+(?:\.\d+)?$/.test(v))) {
              try { storageCache[k] = JSON.parse(v); continue; } catch {}
            }
            storageCache[k] = v;
          }
          return;
        }
      } catch (e) { console.warn('RetainAndroid.storageGetAll failed:', e); }
    }
    try {
      const raw = localStorage.getItem(LOCAL_FALLBACK_KEY);
      if (raw) Object.assign(storageCache, JSON.parse(raw));
    } catch {}
  }

  function persistLocalFallback() {
    try { localStorage.setItem(LOCAL_FALLBACK_KEY, JSON.stringify(storageCache)); } catch {}
  }

  function bridgeSet(entries) {
    const bridge = android();
    if (!bridge || typeof bridge.storageSet !== 'function') { persistLocalFallback(); return; }
    try {
      bridge.storageSet(JSON.stringify(entries));
    } catch {
      for (const [k, v] of Object.entries(entries)) {
        try { bridge.storageSet(k, JSON.stringify(v)); } catch {}
      }
    }
  }

  function bridgeRemove(keys) {
    const bridge = android();
    if (!bridge || typeof bridge.storageRemove !== 'function') { persistLocalFallback(); return; }
    try {
      bridge.storageRemove(JSON.stringify(keys));
    } catch {
      for (const k of keys) {
        try { bridge.storageRemove(k); } catch {}
      }
    }
  }

  function emitStorageChanges(changes) {
    if (!Object.keys(changes).length) return;
    queueMicrotask(() => {
      for (const fn of storageListeners) {
        try { fn(changes, 'local'); } catch (e) { console.error(e); }
      }
    });
  }

  loadInitialStorage();

  const localStorageArea = {
    async get(keys) {
      if (keys == null) return clone(storageCache);
      if (typeof keys === 'string') {
        return Object.prototype.hasOwnProperty.call(storageCache, keys)
          ? { [keys]: clone(storageCache[keys]) }
          : {};
      }
      if (Array.isArray(keys)) {
        const out = {};
        for (const k of keys) {
          if (Object.prototype.hasOwnProperty.call(storageCache, k)) out[k] = clone(storageCache[k]);
        }
        return out;
      }
      if (typeof keys === 'object') {
        const out = {};
        for (const [k, defVal] of Object.entries(keys)) {
          out[k] = Object.prototype.hasOwnProperty.call(storageCache, k) ? clone(storageCache[k]) : clone(defVal);
        }
        return out;
      }
      return {};
    },
    async getKeys() {
      return Object.keys(storageCache);
    },
    async set(obj) {
      if (!obj || typeof obj !== 'object') return;
      const changes = {}, written = {};
      for (const [k, rawVal] of Object.entries(obj)) {
        if (rawVal === undefined) continue;
        const val = clone(rawVal);
        const oldValue = Object.prototype.hasOwnProperty.call(storageCache, k) ? clone(storageCache[k]) : undefined;
        storageCache[k] = val;
        written[k] = val;
        changes[k] = { oldValue, newValue: clone(val) };
      }
      bridgeSet(written);
      emitStorageChanges(changes);
    },
    async remove(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      const changes = {}, removed = [];
      for (const k of list) {
        if (Object.prototype.hasOwnProperty.call(storageCache, k)) {
          const oldValue = clone(storageCache[k]);
          delete storageCache[k];
          removed.push(k);
          changes[k] = { oldValue, newValue: undefined };
        }
      }
      if (removed.length) {
        bridgeRemove(removed);
        emitStorageChanges(changes);
      }
    },
    async clear() {
      const changes = {};
      for (const k of Object.keys(storageCache)) {
        changes[k] = { oldValue: clone(storageCache[k]), newValue: undefined };
        delete storageCache[k];
      }
      const bridge = android();
      if (bridge && typeof bridge.storageClear === 'function') bridge.storageClear();
      else persistLocalFallback();
      emitStorageChanges(changes);
    },
    async getBytesInUse() {
      try { return new Blob([JSON.stringify(storageCache)]).size; }
      catch { return JSON.stringify(storageCache).length * 2; }
    }
  };

  window.get = k => localStorageArea.get(k);
  window.set = o => localStorageArea.set(o);
  window.remove = k => localStorageArea.remove(k);

  // ---------- chrome.* Extension API Stubs ----------
  const runtimeListeners = new Set();
  const noopEvent = () => ({ addListener() {}, removeListener() {}, hasListener: () => false });

  window.chrome = {
    runtime: {
      id: 'retain-android',
      lastError: null,
      getPlatformInfo(cb) { if (cb) cb({ os: 'android' }); return Promise.resolve({ os: 'android' }); },
      onMessage: {
        addListener(fn) { runtimeListeners.add(fn); },
        removeListener(fn) { runtimeListeners.delete(fn); },
        hasListener(fn) { return runtimeListeners.has(fn); }
      },
      sendMessage(message, cb) {
        const promise = dispatchRuntimeMessage(message);
        if (typeof cb === 'function') {
          promise.then(res => cb(res), err => cb({ error: err?.message || String(err) }));
        }
        return promise;
      }
    },
    storage: {
      local: localStorageArea,
      sync: {
        async get() { return {}; },
        async set() {},
        async clear() {}
      },
      onChanged: {
        addListener(fn) { storageListeners.add(fn); },
        removeListener(fn) { storageListeners.delete(fn); },
        hasListener(fn) { return storageListeners.has(fn); }
      }
    },
    tabs: {
      async query() { return []; },
      async get() { return { id: 1, active: true, url: location.href, title: document.title }; },
      async getCurrent() { return { id: 1, active: true, url: location.href, title: document.title }; },
      async create({ url } = {}) {
        if (url) window.openExternalUrl(url);
        return { id: 1, url };
      },
      async update(_id, { url } = {}) {
        if (url) window.openExternalUrl(url);
        return { id: 1, url };
      },
      async remove() {},
      async sendMessage() { return null; },
      onActivated: noopEvent(),
      onUpdated: noopEvent()
    },
    windows: {
      async get() { return { focused: true }; }
    },
    sidePanel: {
      async setPanelBehavior() {}
    }
  };

  // ---------- Helpers shared with core/ (from background.js) ----------
  window.withAlive = fn => Promise.resolve().then(fn);

  const memCaches = { cls: null, pt: null };
  const saveTimers = {};
  window.load = async function (name) {
    if (!memCaches[name]) memCaches[name] = (await get(name))[name] || {};
    return memCaches[name];
  };
  window.save = function (name) {
    clearTimeout(saveTimers[name]);
    saveTimers[name] = setTimeout(() => {
      const m = memCaches[name] || {};
      const ks = Object.keys(m);
      if (ks.length > 2500) {
        if (name === 'cls') ks.sort((a, b) => (m[a][3] || 0) - (m[b][3] || 0)).slice(0, ks.length - 2500).forEach(k => delete m[k]);
        else ks.slice(0, ks.length - 2500).forEach(k => delete m[k]);
      }
      set({ [name]: m });
    }, 800);
  };

  window.setLearningChoice = async function (id, learning) {
    if (!/^[\w-]{11}$/.test(id || '') || typeof learning !== 'boolean') throw new Error('Invalid learning choice.');
    await set({ ['learning:' + id]: learning });
    return { ok: true };
  };

  const NOT_TITLE = /\b(official\s+)?(movie\s+|film\s+|game\s+|series\s+|teaser\s+)?(trailer|teaser)\b|official\s+(music\s+)?video|lyrics?\s+video|\bmusic\s+video\b|\bhighlights?\b|\breaction\b|\bvlog\b|\bprank\b|\bgameplay\b|\bfull\s+movie\b|\bsong\b|\bremix\b|\bepisode\s+\d+/i;
  const LEARN_TITLE = /\b(tutorial|course|lecture|lesson|explained|how\s+(to|does|do|it\s+works|\w+(\s+\w+)?\s+works?)|introduction\s+to|intro\s+to|learn|guide|crash\s+course|masterclass|workshop|walkthrough|for\s+beginners|fundamentals|deep\s+dive|from\s+scratch|roadmap|documentary)\b/i;
  const NOT_CAT = /^(music|gaming|entertainment|comedy|film\s*(&|and)\s*animation|sports|pets\s*(&|and)\s*animals|travel\s*(&|and)\s*events|shows|trailers|movies)$/i;
  const LEARN_CAT = /^(education|science\s*(&|and)\s*technology|howto\s*(&|and)\s*style)$/i;
  const DENY = /chh?ota\s*bheem|green\s*gold|tmkoc|taarak\s*mehta|ooltah|chashmah|sab\s*tv|sony\s*sab|peppa|cocomelon|little\s*baby\s*bum|pinkfong|baby\s*shark|tom\s*(and|&)\s*jerry|doraemon|shin[\s-]*chan|motu\s*patlu|oggy|ben\s*10|mr\.?\s*bean|mickey|paw\s*patrol|bluey|krishna\s*(cartoon|serial)|cartoon|kids?\s*(songs?|rhymes?|videos?|show)|nursery|rhymes?|sitcom|soap|serial|web\s*series|full\s*episodes?|latest\s*episode|episode\s*\d+|stand-?up|comedy\s*(show|scene|clip|video)|funny\s*(video|clip|moments)|bollywood|movie\s*scene|film\s*scene|trailer|teaser|music\s*video|lyrics?|\bsongs?\b|jukebox|remix|status\s*video|reels?|prank|asmr|let'?s\s*play|gameplay|bigg\s*boss|kapil\s*sharma|zee\s*tv|star\s*plus|colors\s*tv|netflix|amazon\s*prime|hotstar/i;

  function classifyRules(m) {
    const cat = (m.category || '').replace(/&amp;/g, '&').trim();
    const title = m.title || '';
    const bad = NOT_TITLE.test(title);
    const good = LEARN_TITLE.test(title);
    const kind = typeof rtContext !== 'undefined' ? rtContext.video(m) : 'unknown';
    let learning, why, sure = false;
    if (kind === 'music') { learning = false; why = 'The video metadata identifies this as music.'; sure = true; }
    else if ((typeof rtContext !== 'undefined' && rtContext.entertainment(m)) || (DENY.test(title + ' ' + (m.channel || '')) && !good)) { learning = false; why = 'The title or channel indicates entertainment.'; sure = true; }
    else if (m.inPlan) { learning = true; why = 'This video is part of your study plan.'; sure = true; }
    else if (bad && !good) { learning = false; why = 'The title reads like a trailer, clip, song or highlight reel.'; sure = true; }
    else if (NOT_CAT.test(cat) && !good) { learning = false; why = 'YouTube files this under ' + cat + '.'; }
    else if (LEARN_CAT.test(cat) && !bad) { learning = true; why = 'YouTube files this under ' + cat + '.'; }
    else if (good) { learning = true; why = 'The title promises a lesson or explanation.'; }
    else { learning = false; why = 'Nothing in the title or category says it teaches something.'; }
    return { learning, reason: why, sure, topic: learning && typeof rtContext !== 'undefined' ? rtContext.infer(title) : '', kind: learning ? 'learning' : kind, src: 'rules', conf: sure ? 80 : 50 };
  }

  window.classifyVideo = async function (m, force = false) {
    const cls = await load('cls');
    const st = (await get('settings')).settings || {};
    const old = cls[m.id];
    let v = classifyRules(m);
    const pref = (await get('learning:' + m.id))['learning:' + m.id];
    if (typeof pref === 'boolean') {
      return { learning: pref, reason: pref ? 'You marked this as learning.' : 'You marked this as entertainment or something else.', kind: pref ? 'learning' : v.kind, topic: '', src: 'user', conf: 100 };
    }
    if (old && !force && (old[4] === 'user' || (v.kind !== 'music' && !rtContext.entertainment(m) && (old[4] !== 'rules' || !st.key)))) {
      return { learning: !!old[0], topic: old[1] || (old[0] ? rtContext.infer(m.title || '') : ''), reason: old[2], src: old[4], conf: old[5], kind: old[0] ? 'learning' : old[6] || v.kind };
    }
    if (!v.sure && st.key && typeof rtAI === 'function') {
      try {
        const pa = await get(['plans', 'plan_active']);
        const pl = (pa.plans || []).find(p => p.id === pa.plan_active);
        const goal = pl ? ` The learner is currently following a study plan on "${pl.topic}".` : '';
        const sys = 'You decide whether a YouTube video is something a person learns from (it teaches a skill, a concept, or how something works) or is entertainment or distraction. Reply with one valid JSON object and nothing else.';
        const user = `Decide for this video.${goal}\n\nTitle: ${m.title}\nChannel: ${m.channel || 'unknown'}\nYouTube category: ${m.category || 'unknown'}\nLength: ${m.dur ? Math.round(m.dur / 60) + ' minutes' : 'unknown'}\nDescription: ${(m.desc || '').slice(0, 600) || 'not available'}\n\nReturn JSON: {"learning": true or false, "confidence": 0-100, "topic": "two to four words, or empty if not learning", "reason": "one short sentence for the learner saying why"}`;
        const j = rtParse(await rtAI(st, sys, user, 400));
        v = {
          learning: j.learning === true,
          reason: String(j.reason || '').slice(0, 200),
          topic: String(j.topic || '').slice(0, 40),
          kind: j.learning === true ? 'learning' : (v.kind === 'learning' ? 'unknown' : v.kind),
          src: 'ai',
          conf: Math.max(0, Math.min(100, Math.round(Number(j.confidence) || 70))),
          sure: true
        };
      } catch {
        v.reason += ' (Using metadata because the AI could not be reached.)';
        return { ...v, temp: true };
      }
    }
    cls[m.id] = [v.learning ? 1 : 0, v.topic, v.reason, Date.now(), v.src, v.conf, v.kind];
    save('cls');
    return v;
  };

  // ---------- Notes Worker (matches background.js schema & SM intervals) ----------
  const REVIEW_DAYS = [1, 3, 7, 14, 30];
  function noteText(m) {
    const text = String(m.text ?? '').trim();
    const prompt = String(m.prompt ?? '').trim();
    if (!text) throw new Error('Write a note before saving.');
    if (text.length > 4000 || prompt.length > 300) throw new Error('The note or recall question is too long.');
    return { text, prompt };
  }

  window.changeNote = async function (m) {
    if (m.action === 'save' && !m.id) {
      const source = m.source || {};
      if (!/^[\w-]{11}$/.test(source.videoId || '') || !Number.isSafeInteger(source.time) || source.time < 0) {
        throw new Error('The note needs a valid video and timestamp.');
      }
      const id = crypto.randomUUID(), now = Date.now();
      await set({
        ['note:' + id]: {
          ...noteText(m),
          videoId: source.videoId,
          time: source.time,
          title: String(source.title || source.videoId).slice(0, 500),
          channel: String(source.channel || '').slice(0, 200),
          created: now,
          revision: crypto.randomUUID(),
          step: 0,
          dueAt: now
        }
      });
      return;
    }
    if (!/^[\da-f-]{36}$/.test(m.id || '')) throw new Error('Invalid note.');
    const key = 'note:' + m.id;
    await navigator.locks.request(key, async () => {
      const note = (await get(key))[key];
      if (!note || note.revision !== m.revision) throw new Error('This note changed. Reopen it and try again.');
      if (m.action === 'delete') { await remove(key); return; }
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
      } else {
        throw new Error('This card is no longer due.');
      }
      note.revision = crypto.randomUUID();
      await set({ [key]: note });
    });
  };

  async function dispatchRuntimeMessage(m) {
    if (!m || typeof m !== 'object') return null;
    try {
      if (m.type === 'learning-feed') return await window.requestFeed(m);
      if (m.type === 'feed-feedback') return await window.changeFeed(m);
      if (m.type === 'lesson-recap') return await window.requestRecap(m.id);
      if (m.type === 'change-note') { await window.changeNote(m); return { ok: true }; }
      if (m.type === 'classify') return await window.classifyVideo(m.item, m.force);
      if (m.type === 'override') return await window.setLearningChoice(m.id, m.learning);
      if (m.type === 'learning-feed-updated') {
        queueMicrotask(() => {
          for (const fn of runtimeListeners) {
            try { fn(m, {}, () => {}); } catch {}
          }
        });
        return { ok: true };
      }
      return null;
    } catch (e) {
      return { error: e?.message || String(e) };
    }
  }

  // ---------- Android YouTube Transcript Fetcher ----------
  function decodeEntities(s) {
    const map = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&apos;': "'", '&nbsp;': ' ' };
    return String(s || '')
      .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
      .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
      .replace(/&(amp|lt|gt|quot|apos|nbsp|#39);/g, m => map[m] || m);
  }

  function extractJsonAt(text, marker) {
    const idx = text.indexOf(marker);
    if (idx < 0) return null;
    const start = text.indexOf('{', idx);
    if (start < 0) return null;
    let depth = 0, inStr = false, esc = false;
    for (let i = start; i < text.length; i++) {
      const c = text[i];
      if (inStr) {
        if (esc) esc = false;
        else if (c === '\\') esc = true;
        else if (c === '"') inStr = false;
      } else if (c === '"') {
        inStr = true;
      } else if (c === '{') {
        depth++;
      } else if (c === '}') {
        depth--;
        if (depth === 0) {
          try { return JSON.parse(text.slice(start, i + 1)); }
          catch { return null; }
        }
      }
    }
    return null;
  }

  function pickCaptionTrack(tracks) {
    if (!Array.isArray(tracks) || !tracks.length) return null;
    const enManual = tracks.find(t => /^en\b/i.test(t.languageCode || '') && t.kind !== 'asr');
    if (enManual) return enManual;
    const enAny = tracks.find(t => /^en\b/i.test(t.languageCode || ''));
    if (enAny) return enAny;
    const manual = tracks.find(t => t.kind !== 'asr');
    return manual || tracks[0];
  }

  function parseCaptionBody(body) {
    const trimmed = String(body || '').trim();
    if (!trimmed) return [];
    if (trimmed.startsWith('{')) {
      try {
        const j = JSON.parse(trimmed);
        const out = [];
        for (const ev of j.events || []) {
          if (!Array.isArray(ev.segs)) continue;
          const text = ev.segs.map(s => s.utf8 || '').join('').replace(/\s+/g, ' ').trim();
          if (!text) continue;
          const t = Math.max(0, Math.floor((Number(ev.tStartMs) || 0) / 1000));
          out.push({ t, text });
        }
        return out;
      } catch {}
    }

    const out = [];
    try {
      const doc = new DOMParser().parseFromString(trimmed, 'text/xml');
      const texts = doc.querySelectorAll('text');
      if (texts.length) {
        texts.forEach(el => {
          const t = Math.max(0, Math.floor(Number(el.getAttribute('start')) || 0));
          const text = decodeEntities(el.textContent || '').replace(/\s+/g, ' ').trim();
          if (text) out.push({ t, text });
        });
        if (out.length) return out;
      }
      const ps = doc.querySelectorAll('p');
      if (ps.length) {
        ps.forEach(el => {
          const t = Math.max(0, Math.floor((Number(el.getAttribute('t')) || 0) / 1000));
          const text = decodeEntities(el.textContent || '').replace(/\s+/g, ' ').trim();
          if (text) out.push({ t, text });
        });
        if (out.length) return out;
      }
    } catch {}

    const re = /<text\b[^>]*\bstart="([\d.]+)"[^>]*>([\s\S]*?)<\/text>/g;
    let m;
    while ((m = re.exec(trimmed))) {
      const text = decodeEntities(m[2].replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
      if (text) out.push({ t: Math.max(0, Math.floor(Number(m[1]) || 0)), text });
    }
    return out;
  }

  async function fetchCaptionSegments(track) {
    if (!track?.baseUrl) return [];
    const base = track.baseUrl.replace(/\\u0026/g, '&');
    const jsonUrl = base + (base.includes('?') ? '&' : '?') + 'fmt=json3';
    try {
      const r = await fetch(jsonUrl, { signal: AbortSignal.timeout(10000) });
      if (r.ok) {
        const segs = parseCaptionBody(await r.text());
        if (segs.length) return segs;
      }
    } catch {}
    try {
      const r2 = await fetch(base, { signal: AbortSignal.timeout(10000) });
      if (r2.ok) {
        const segs = parseCaptionBody(await r2.text());
        if (segs.length) return segs;
      }
    } catch {}
    return [];
  }

  async function fetchPlayerInnertube(videoId, clientName, clientVersion, extraClient = {}) {
    const r = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        context: {
          client: { clientName, clientVersion, hl: 'en', gl: 'US', ...extraClient }
        },
        videoId
      }),
      signal: AbortSignal.timeout(12000)
    });
    if (!r.ok) return null;
    return r.json().catch(() => null);
  }

  async function fetchPlayerWatchPage(videoId) {
    const r = await fetch(`https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}&hl=en&bpctr=9999999999&has_verified=1`, {
      signal: AbortSignal.timeout(12000)
    });
    if (!r.ok) return null;
    const html = await r.text();
    const pr = extractJsonAt(html, 'var ytInitialPlayerResponse = ') || extractJsonAt(html, 'ytInitialPlayerResponse = ');
    if (pr) return pr;
    const m = html.match(/"captionTracks"\s*:\s*(\[[\s\S]*?\])/);
    if (m) {
      try { return { captions: { playerCaptionsTracklistRenderer: { captionTracks: JSON.parse(m[1]) } } }; } catch {}
    }
    return null;
  }

  function extractMetaFromPlayer(pr) {
    const d = pr?.videoDetails || {};
    const micro = pr?.microformat?.playerMicroformatRenderer || {};
    return {
      title: d.title || '',
      channel: d.author || '',
      dur: Number(d.lengthSeconds) || 0,
      desc: d.shortDescription || '',
      category: micro.category || ''
    };
  }

  window.fetchYouTubeTranscriptDetailed = async function (videoId) {
    if (!/^[\w-]{11}$/.test(videoId || '')) return { ok: false, segs: [], meta: null, error: 'Invalid YouTube video ID' };
    let meta = null;

    const sources = [
      () => fetchPlayerInnertube(videoId, 'ANDROID', '19.29.37', { androidSdkVersion: 34 }),
      () => fetchPlayerWatchPage(videoId),
      () => fetchPlayerInnertube(videoId, 'IOS', '19.29.1')
    ];

    for (const getPlayer of sources) {
      try {
        const pr = await getPlayer();
        if (!pr) continue;
        if (!meta && pr.videoDetails) meta = extractMetaFromPlayer(pr);
        const tracks = pr?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
        const track = pickCaptionTrack(tracks);
        if (track) {
          const segs = await fetchCaptionSegments(track);
          if (segs.length) return { ok: true, segs, meta };
        }
      } catch {}
    }

    return { ok: false, segs: [], meta, error: 'No captions were available for this video' };
  };

  window.fetchYouTubeTranscript = async function (videoId) {
    const res = await window.fetchYouTubeTranscriptDetailed(videoId);
    return res.ok ? res.segs : [];
  };

  // ---------- Android Native Utilities & Share Intent Hook ----------
  window.extractYouTubeId = function (text) {
    const s = String(text || '').trim();
    if (!s) return null;
    if (/^[\w-]{11}$/.test(s)) return s;
    const patterns = [
      /(?:youtube\.com\/watch\?(?:[^#\s]*&)?v=|youtu\.be\/|youtube\.com\/shorts\/|youtube\.com\/live\/|youtube\.com\/embed\/)([\w-]{11})/,
      /\b([\w-]{11})\b/
    ];
    for (const re of patterns) {
      const m = s.match(re);
      if (m && /^[\w-]{11}$/.test(m[1])) return m[1];
    }
    return null;
  };

  window.openExternalUrl = function (url) {
    const bridge = android();
    if (bridge && typeof bridge.openExternalUrl === 'function') { bridge.openExternalUrl(String(url)); return; }
    if (bridge && typeof bridge.openExternal === 'function') { bridge.openExternal(String(url)); return; }
    if (bridge && typeof bridge.openUrl === 'function') { bridge.openUrl(String(url)); return; }
    window.open(String(url), '_blank', 'noopener');
  };

  window.copyTextNative = async function (text) {
    const bridge = android();
    if (bridge && typeof bridge.copyText === 'function') {
      try { bridge.copyText(String(text)); return true; } catch {}
    }
    try { await navigator.clipboard.writeText(String(text)); return true; } catch {}
    return false;
  };

  window.shareOrCopyText = async function (title, text, filename) {
    const bridge = android();
    if (bridge && typeof bridge.shareText === 'function') {
      try { bridge.shareText(String(title || 'Retain'), String(text)); return 'shared'; } catch {}
    }
    if (bridge && typeof bridge.share === 'function') {
      try { bridge.share(String(text)); return 'shared'; } catch {}
    }
    if (navigator.share) {
      try { await navigator.share({ title: title || 'Retain', text: String(text) }); return 'shared'; } catch {}
    }
    if (await window.copyTextNative(text)) return 'copied';
    if (filename) {
      const url = URL.createObjectURL(new Blob([String(text)], { type: 'text/plain;charset=utf-8' }));
      const a = document.createElement('a');
      a.href = url; a.download = filename; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      return 'downloaded';
    }
    return 'failed';
  };

  window.hasUsageAccess = function () {
    const bridge = android();
    if (bridge && typeof bridge.hasUsageAccess === 'function') {
      try { return !!bridge.hasUsageAccess(); } catch {}
    }
    return false;
  };

  window.openUsageAccessSettings = function () {
    const bridge = android();
    if (bridge && typeof bridge.openUsageAccessSettings === 'function') {
      try { bridge.openUsageAccessSettings(); return true; } catch {}
    }
    return false;
  };

  window.hasOverlayPermission = function () {
    const bridge = android();
    if (bridge && typeof bridge.hasOverlayPermission === 'function') {
      try { return !!bridge.hasOverlayPermission(); } catch {}
    }
    return false;
  };

  window.openOverlayPermissionSettings = function () {
    const bridge = android();
    if (bridge && typeof bridge.openOverlayPermissionSettings === 'function') {
      try { bridge.openOverlayPermissionSettings(); return true; } catch {}
    }
    return false;
  };

  window.openDigitalWellbeing = function () {
    const bridge = android();
    if (bridge && typeof bridge.openDigitalWellbeing === 'function') {
      try { bridge.openDigitalWellbeing(); return true; } catch {}
    }
    return false;
  };

  window.isDriftGuardRunning = function () {
    const bridge = android();
    if (bridge && typeof bridge.isDriftGuardRunning === 'function') {
      try { return !!bridge.isDriftGuardRunning(); } catch {}
    }
    return false;
  };

  window.setDriftGuardEnabled = function (enabled) {
    const bridge = android();
    if (bridge && typeof bridge.setDriftGuardEnabled === 'function') {
      try { return !!bridge.setDriftGuardEnabled(!!enabled); } catch {}
    }
    return false;
  };

  window.reloadDriftGuardSettings = function () {
    const bridge = android();
    if (bridge && typeof bridge.reloadDriftGuardSettings === 'function') {
      try { bridge.reloadDriftGuardSettings(); } catch {}
    }
  };

  window.getNativeAppUsageToday = function () {
    const bridge = android();
    if (bridge && typeof bridge.getNativeAppUsageToday === 'function') {
      try {
        const raw = bridge.getNativeAppUsageToday();
        return typeof raw === 'string' ? JSON.parse(raw) : raw;
      } catch {}
    }
    return null;
  };

  window.openFocusBrowser = function (url, mode) {
    const bridge = android();
    if (bridge && typeof bridge.openFocusBrowser === 'function') {
      try { bridge.openFocusBrowser(String(url), String(mode || 'youtube')); return true; } catch {}
    }
    window.openExternalUrl(url);
    return false;
  };

  window.consumePendingShareNative = function () {
    const bridge = android();
    if (bridge && typeof bridge.consumePendingShare === 'function') {
      try { return bridge.consumePendingShare() || null; } catch {}
    }
    return null;
  };

  let shareQueue = [];
  let shareHandler = null;
  window.__retainRegisterShareHandler = function (fn) {
    shareHandler = fn;
    if (shareQueue.length) {
      const pending = shareQueue.slice();
      shareQueue = [];
      for (const item of pending) fn(item);
    }
  };

  window.__retainHandleShare = function (text) {
    const raw = String(text || '').trim();
    if (!raw) return false;
    if (shareHandler) {
      shareHandler(raw);
      return true;
    }
    shareQueue.push(raw);
    return true;
  };

  window.__retainOnDriftUpdated = function (site, siteTotalSec, dayDriftTotalSec) {
    const d = new Date();
    const pad = n => String(n).padStart(2, '0');
    const dayKey = 'd:' + d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
    const oldValue = Object.prototype.hasOwnProperty.call(storageCache, dayKey) ? clone(storageCache[dayKey]) : undefined;
    const prev = oldValue && typeof oldValue === 'object' ? clone(oldValue) : { learn: 0, drift: 0, v: {}, sites: {} };
    if (!prev.sites || typeof prev.sites !== 'object') prev.sites = {};
    if (site && Number.isFinite(Number(siteTotalSec))) prev.sites[String(site)] = Number(siteTotalSec);
    if (Number.isFinite(Number(dayDriftTotalSec))) prev.drift = Number(dayDriftTotalSec);
    storageCache[dayKey] = prev;
    emitStorageChanges({ [dayKey]: { oldValue, newValue: clone(prev) } });
  };
})();

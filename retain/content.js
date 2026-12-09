// Runs on youtube.com. Tracks real watch time offline (chrome.storage.local),
// fetches transcripts on request, and pauses the video at checkpoints.
(() => {
  // Embedded players (hackertube.org and other sites use youtube-nocookie.com/embed/ID in an iframe).
  const EMBED = /^\/embed\/([\w-]{11})/.exec(location.pathname);
  if (window !== window.top && !EMBED) return;   // ignore YouTube's other sub-frames
  const verificationTab = location.hash === '#retain-verify';
  const pad = n => String(n).padStart(2, '0');
  const today = () => { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  const get = k => chrome.storage.local.get(k);
  const set = o => chrome.storage.local.set(o);
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const alive = () => { try { return !!chrome.runtime.id; } catch (e) { return false; } };

  let cur = null, busy = false, n = 0, timer = null;

  const vid = () => document.querySelector('video.html5-main-video') || document.querySelector('video');
  function pageId() {
    if (EMBED) return EMBED[1];
    const u = new URL(location.href);
    if (u.pathname === '/watch') return u.searchParams.get('v');
    const m = u.pathname.match(/^\/shorts\/([\w-]+)/);
    return m ? 'shorts:' + m[1] : null;
  }
  const pageTitle = () => {
    const t = document.title.replace(/^\(\d+\)\s*/, '').replace(/ - YouTube$/, '');
    return t && t !== 'YouTube' ? t : (document.querySelector('.ytp-title-link')?.textContent || '').trim();
  };
  let playerMeta;
  document.addEventListener('retain-player-metadata', event => {
    if (typeof event.detail !== 'string' || event.detail.length > 2000) return;
    try {
      const data = JSON.parse(event.detail);
      if (data.id === pageId() && ['title', 'channel', 'category', 'description'].every(key => typeof data[key] === 'string')) playerMeta = data;
    } catch { /* Ignore malformed metadata. */ }
  });
  const pageChannel = () => (document.querySelector('ytd-watch-metadata ytd-channel-name a, #owner ytd-channel-name a, .ytp-title-expanded-title a')?.textContent || '').trim();

  async function load(id) {
    const k = await get(['v:' + id, 'w:' + id, 'prep:' + id, 'learning:' + id, 'ask-music:' + id]);
    const w = k['w:' + id] || { sec: 0, buckets: [], maxPos: 0, rewinds: 0, first: Date.now() };
    cur = {
      id, inLib: !!k['v:' + id], cpDone: k['v:' + id]?.cpDone || {}, preference: k['learning:' + id], askMusic: k['ask-music:' + id] === true,
      cps: (k['prep:' + id]?.checkpoints || []).map(c => c.t),
      w, bset: new Set(w.buckets), learn: 0, drift: 0, pre: 0, isShort: id.startsWith('shorts:'), lastT: null, dirty: false,
      cls: k['v:' + id] ? 'yes' : null, why: '', topic: k['v:' + id]?.topic || '', kind: '', src: ''
    };
  }

  function currentKind(c) {
    if (c.isShort) return 'shorts';
    if (c.preference === true) return 'learning';
    if (c.askMusic) return 'music';
    if (c.preference === false) return c.kind === 'learning' ? 'unknown' : c.kind;
    if (c.kind === 'music' || c.entertainment) return c.kind;
    return c.inLib ? 'learning' : c.kind;
  }

  function currentVerdict(c) {
    if (c.preference === true) return 'yes';
    if (c.preference === false || c.askMusic || c.kind === 'music' || c.entertainment) return 'no';
    return c.cls;
  }

  // After 10 seconds, the worker checks whether playback counts as learning.
  // Learning: added to the library and the buffered seconds are credited. Not learning: counted as drift.
  const meta = sel => document.querySelector('meta[' + sel + ']')?.content || '';
  function videoInfo(id, dur) {
    if (!EMBED) document.dispatchEvent(new Event('retain-request-player-metadata'));
    const trust = !EMBED && meta('itemprop="videoId"') === id;
    const active = playerMeta?.id === id ? playerMeta : null;
    const artist = Boolean((active || trust) && document.querySelector('ytd-watch-metadata #owner [aria-label="Official Artist Channel"], ytd-watch-metadata #owner .badge-style-type-verified-artist'));
    return {
      id, confirmed: Boolean(active || trust), title: active?.title || pageTitle() || id, channel: active?.channel || pageChannel(), dur, artist,
      category: active?.category || (trust ? meta('itemprop="genre"') || meta('itemprop="category"') : ''),
      desc: active?.description || (trust ? meta('name="description"') : '')
    };
  }
  function startCheck(item) {
    const c = cur; c.cls = 'checking';
    chrome.runtime.sendMessage({ type: 'classify', item }, async resp => {
      if (chrome.runtime.lastError || !resp || resp.error) {
        if (cur === c) c.cls = null;
        return;
      }
      if (cur !== c || c.preference !== undefined || currentKind(c) === 'music') return;   // navigated away; the worker has cached the verdict anyway
      c.why = resp.reason || ''; c.topic = resp.topic || ''; c.src = resp.src || ''; c.kind = resp.kind || c.kind;
      if (resp.learning) {
        try { await autoAdd(c, item); } catch { c.cls = null; return; }
        c.cls = 'yes'; c.learn += c.pre; c.w.sec += c.pre;
      } else {
        c.cls = 'no';
        if (c.kind !== 'music') c.drift += c.pre;
      }
      c.pre = 0; c.dirty = true;
    });
  }

  // Videos judged to be learning are added to the library automatically.
  async function autoAdd(c, item) {
    const id = c.id, r = await get(['lib', 'v:' + id]);
    if (!r['v:' + id]) {
      const lib = r.lib || [];
      if (!lib.includes(id)) lib.push(id);
      await set({ ['v:' + id]: { id, title: item.title, channel: item.channel, dur: item.dur, topic: c.topic, track: 'Inbox', added: Date.now(), cpDone: {}, auto: true }, lib });
    }
    c.inLib = true;
  }

  function rememberPlaylist(c) {
    const url = new URL(location.href), playlist = url.searchParams.get('list');
    if (!playlist || !/^[\w-]{4,80}$/.test(playlist) || /^(RD|LL$|WL$)/.test(playlist)) return;
    const panel = document.querySelector('ytd-playlist-panel-renderer');
    let current = false;
    for (const a of panel?.querySelectorAll('ytd-playlist-panel-video-renderer a[href*="/watch"]') || []) {
      const link = new URL(a.href), id = link.searchParams.get('v');
      if (link.host !== location.host || link.searchParams.get('list') !== playlist) continue;
      if (id === c.id) { current = true; continue; }
      if (!current || !/^[\w-]{11}$/.test(id || '')) continue;
      const title = a.querySelector('#video-title')?.textContent.trim() || a.getAttribute('title') || id;
      c.w.nextChapter = { id, title: title.slice(0, 240), playlist };
      c.w.playlistTitle = (panel.querySelector('.title')?.textContent || '').trim().slice(0, 100);
      return;
    }
  }

  async function flush() {
    const c = cur;
    if (!c || !c.dirty) return;
    const learn = c.learn, drift = c.drift;
    c.learn = 0; c.drift = 0; c.dirty = false;
    const dk = 'd:' + today();
    const d = (await get(dk))[dk] || { learn: 0, drift: 0, vids: {} };
    d.learn += learn; d.drift += drift;
    if (learn) d.vids[c.id] = (d.vids[c.id] || 0) + learn;
    const o = { [dk]: d };
    if (c.inLib) { c.w.buckets = [...c.bset]; o['w:' + c.id] = c.w; }
    await set(o);
  }

  async function tick(force = false) {
    if (!alive()) { clearInterval(timer); return; }
    if (busy) return;
    busy = true;
    try {
      n++;
      const id = pageId();
      if (id !== (cur && cur.id)) { await flush(); cur = null; if (id) await load(id); }
      const visible = document.visibilityState === 'visible';
      if (!cur) {
        if (!EMBED) delete document.documentElement.dataset.retainMedia;
        if (visible && n % 3 === 0) await set({ now: { id: null, ts: Date.now() } });
        return;
      }
      const v = vid();
      if (!v) return;
      const ad = !!document.querySelector('.html5-video-player.ad-showing');
      const playing = !v.paused && !v.ended && v.readyState > 2 && !ad;
      const t = v.currentTime, dur = isFinite(v.duration) ? v.duration : 0;
      const info = !cur.kind || n % 3 === 0 ? videoInfo(cur.id, dur) : null;
      if (info) {
        const guessed = rtContext.video(info);
        cur.entertainment = rtContext.entertainment(info);
        if (guessed === 'music' || cur.entertainment || (!cur.src && (guessed !== 'unknown' || !cur.kind || info.confirmed))) cur.kind = guessed;
      }
      const kind = currentKind(cur), verdict = currentVerdict(cur), studying = cur.inLib && verdict === 'yes';
      if (kind === 'music') cur.pre = 0;
      if (!EMBED) {
        const media = cur.id + ':' + (studying ? 'learning' : kind === 'learning' ? 'unknown' : kind);
        if (document.documentElement.dataset.retainMedia !== media) document.documentElement.dataset.retainMedia = media;
      }

      if (playing && visible && kind !== 'music') {
        if (cur.isShort || verdict === 'no') cur.drift++;
        else {
          cur.bset.add(Math.floor(t / 10));
          if (t > cur.w.maxPos) cur.w.maxPos = t;
          if (dur) cur.w.dur = dur;
          cur.w.last = Date.now();
          cur.w.resumeAt = t;
          cur.w.rs = (cur.w.rs || 0) + (v.playbackRate || 1); cur.w.rn = (cur.w.rn || 0) + 1;
          if (studying) { cur.learn++; cur.w.sec++; if (!EMBED && n % 5 === 0) rememberPlaylist(cur); }
          else { cur.pre++; if (cur.pre >= 10 && !cur.cls && cur.pre % 10 === 0) startCheck(info || videoInfo(cur.id, dur)); }
        }
        cur.dirty = true;
      }
      if (studying && cur.lastT != null && t < cur.lastT - 5) { cur.w.rewinds = (cur.w.rewinds || 0) + 1; cur.dirty = true; }

      // Checkpoints: pause only if the side panel is open and takes the quiz.
      if (playing && studying && cur.lastT != null && t - cur.lastT < 3) {
        for (let i = 0; i < cur.cps.length; i++) {
          if (!cur.cpDone[i] && cur.lastT < cur.cps[i] && t >= cur.cps[i]) {
            chrome.runtime.sendMessage({ type: 'checkpoint', id: cur.id, idx: i }, resp => {
              if (chrome.runtime.lastError) return;
              if (resp && resp.ok) { const x = vid(); if (x) x.pause(); }
            });
            break;
          }
        }
      }
      cur.lastT = t;

      if (info && !EMBED) updateSaveButton();
      if (visible && (force || n % 2 === 0)) {
        const active = playerMeta?.id === cur.id ? playerMeta : null;
        await set({ now: { id: cur.id, title: active?.title || pageTitle(), channel: active?.channel || pageChannel(), dur, t, playing, ended: v.ended && !ad, kind, verdict, why: cur.why, topic: cur.topic, ts: Date.now() } });
      }
      if (force || n % 5 === 0) await flush();
    } catch (e) { /* storage hiccup or extension reload; next tick retries */ }
    finally { busy = false; }
  }

  chrome.storage.onChanged.addListener(ch => {
    if (!cur) return;
    const vk = 'v:' + cur.id, pk = 'prep:' + cur.id;
    if (ch[vk]) {
      const entry = ch[vk].newValue;
      cur.inLib = !!entry;
      cur.cpDone = entry?.cpDone || {}; cur.cls = cur.inLib ? 'yes' : 'no';
    }
    if (ch[pk]) cur.cps = (ch[pk].newValue?.checkpoints || []).map(c => c.t);
    if (ch['ask-music:' + cur.id]) {
      cur.askMusic = ch['ask-music:' + cur.id].newValue === true;
      if (!EMBED) updateSaveButton();
      tick(true);
    }
    if (ch['learning:' + cur.id]) cur.preference = ch['learning:' + cur.id].newValue;
  });

  // Keep Retain below the watch title, outside YouTube's scrolling action row.
  let saveBar, saveButton, feedButton, showPanelButton, saveStatus, buttonVideo, sentVideo;
  let savedLessons = {}, sidebarHidden = false;
  function canRetrySaved(lesson) {
    return ['ask-unavailable', 'error', 'needs-ai', 'no-transcript'].includes(lesson?.status) ||
      (lesson?.status === 'checking' && Date.now() - (lesson.checkedAt || lesson.savedAt) > 120000);
  }

  function updateSaveButton() {
    const id = location.pathname === '/watch' ? pageId() : null;
    const metadata = id && document.querySelector('ytd-watch-metadata');
    const title = metadata && metadata.querySelector('#title');
    const subscribe = metadata && (metadata.querySelector('#owner #subscribe-button') ||
      metadata.querySelector('#subscribe-button, ytd-subscribe-button-renderer, yt-subscribe-button-view-model'));
    const host = title?.parentElement || metadata || (id && document.querySelector('#below, #primary-inner'));
    if (!host || EMBED) {
      saveBar?.remove();
      saveButton?.remove();
      buttonVideo = null;
      return;
    }
    if (!saveBar) {
      saveBar = document.createElement('div');
      saveBar.id = 'retain-watch-actions';
      saveBar.style.cssText = 'display:inline-flex;align-items:center;flex-wrap:wrap;gap:6px;color:var(--yt-spec-text-primary,#777)';
      const button = label => {
        const el = document.createElement('button');
        el.type = 'button'; el.textContent = label;
        el.style.cssText = 'font:500 13px Roboto,system-ui,sans-serif;border:1px solid var(--yt-spec-10-percent-layer,#8886);border-radius:20px;padding:7px 12px;background:var(--yt-spec-badge-chip-background,#8882);color:inherit;cursor:pointer';
        saveBar.append(el);
        return el;
      };
      saveButton = button('Save for later');
      saveButton.title = 'Save this video and check what it teaches with Retain';
      saveButton.style.fontWeight = '650';
      saveButton.style.backgroundColor = 'var(--yt-spec-badge-chip-background,#8882)';
      feedButton = button('View saved lessons');
      feedButton.addEventListener('click', () => {
        chrome.runtime.sendMessage({ type: 'open-retain-feed' }).catch(() => {});
      });
      showPanelButton = button('Show Retain panel');
      showPanelButton.addEventListener('click', () => set({ watchSidebarHidden: false }).catch(() => {}));
      saveStatus = document.createElement('span');
      saveStatus.setAttribute('role', 'status');
      saveStatus.style.fontSize = '12px';
      saveBar.append(saveStatus);
      saveButton.addEventListener('click', async () => {
        const id = buttonVideo;
        if (!id || id !== pageId() || sentVideo === id) return;
        const retry = canRetrySaved(savedLessons[id]);
        if (savedLessons[id] && !retry) return;
        sentVideo = id;
        saveStatus.textContent = '';
        updateSaveButton();
        try {
          const reply = await chrome.runtime.sendMessage({ type: 'saved-lesson', action: retry ? 'retry' : undefined, id, title: pageTitle(), channel: pageChannel(), duration: vid()?.duration });
          if (!reply?.ok) throw new Error(reply?.error);
          const data = await get('savedLessons');
          savedLessons = data.savedLessons || {};
          if (id === buttonVideo) saveStatus.textContent = 'Saved to Retain.';
        } catch {
          if (id === buttonVideo) saveStatus.textContent = 'Could not save. Try again.';
        } finally {
          if (sentVideo === id) sentVideo = null;
          updateSaveButton();
        }
      });
    }
    if (id !== buttonVideo) saveStatus.textContent = '';
    buttonVideo = id;
    const saved = Boolean(savedLessons[id]), sending = sentVideo === id;
    const retry = canRetrySaved(savedLessons[id]);
    saveButton.textContent = sending ? 'Saving…' : retry ? 'Check again' : saved ? 'Saved for later' : 'Save for later';
    saveButton.disabled = sending || (saved && !retry);
    feedButton.hidden = !saved;
    showPanelButton.hidden = !sidebarHidden;
    const music = cur?.id === id ? currentKind(cur) === 'music' : rtContext.video(videoInfo(id, 0)) === 'music';
    saveButton.hidden = music;
    if (subscribe && subscribe.nextElementSibling !== saveButton) subscribe.after(saveButton);
    else if (!subscribe && saveButton.parentElement !== saveBar) saveBar.prepend(saveButton);
    saveButton.style.marginInlineStart = subscribe ? '8px' : '';
    saveBar.style.display = (!subscribe && !music) || saved || sidebarHidden || saveStatus.textContent ? 'inline-flex' : 'none';
    saveBar.style.margin = '6px 0';
    if (title && title.nextElementSibling !== saveBar) title.after(saveBar);
    else if (!title && saveBar.parentElement !== host) host.prepend(saveBar);
  }

  // ---- transcript ----
  // YouTube's caption URLs return empty without a player token, so the transcript is read
  // from YouTube's own "Show transcript" panel. Only possible on a youtube.com watch page.
  const SEG = 'transcript-segment-view-model, ytd-transcript-segment-renderer';
  async function domTranscript() {
    let segs = document.querySelectorAll(SEG), opened = false;
    if (!segs.length) {
      let btn = null;
      for (let i = 0; i < 40 && !btn; i++) {
        document.querySelector('ytd-watch-metadata #expand')?.click();
        await sleep(400);
        btn = document.querySelector('ytd-video-description-transcript-section-renderer button');
      }
      if (!btn) return null;
      btn.click(); opened = true;
      for (let i = 0; i < 50 && !segs.length; i++) { await sleep(300); segs = document.querySelectorAll(SEG); }
    }
    const out = [...segs].map(s => {
      const ts = (s.querySelector('.ytwTranscriptSegmentViewModelTimestamp, .segment-timestamp')?.textContent || '0:00').trim();
      const text = (s.querySelector('span.ytAttributedStringHost, .segment-text')?.textContent || '').replace(/\s+/g, ' ').trim();
      return { t: ts.split(':').map(Number).reduce((a, b) => a * 60 + (b || 0), 0), text };
    }).filter(x => x.text);
    if (opened && segs.length) segs[0].closest('ytd-engagement-panel-section-list-renderer')?.querySelector('#visibility-button button')?.click();
    return out.length ? out : null;
  }

  async function fetchTranscript(id, helper) {
    if (EMBED || location.pathname !== '/watch' || pageId() !== id) throw new Error('not a watch page');
    let stop = null;
    if (helper) stop = setInterval(() => { const v = vid(); if (v && !v.paused) v.pause(); }, 300);
    try {
      const segs = await domTranscript();
      if (!segs) throw new Error('This video has no transcript');
      return segs;
    } finally { if (stop) clearInterval(stop); }
  }

  chrome.runtime.onMessage.addListener((m, _s, send) => {
    const v = vid();
    if (m.type === 'retain-context') {
      if (!cur || cur.id !== pageId() || !v) return;
      const kind = currentKind(cur);
      const active = playerMeta?.id === cur.id ? playerMeta : null;
      send({ id: cur.id, title: active?.title || pageTitle(), channel: active?.channel || pageChannel(), dur: Number.isFinite(v.duration) ? v.duration : 0, t: v.currentTime, playing: !v.paused && !v.ended && v.readyState > 2, ended: v.ended, kind, verdict: currentVerdict(cur), why: cur.why, topic: cur.topic });
    } else if (m.type === 'note-position') {
      if (pageId() !== m.id || !v || !v.readyState || document.querySelector('.html5-video-player.ad-showing')) return;
      send({ videoId: m.id, title: pageTitle(), channel: pageChannel(), time: Math.floor(v.currentTime) });
    } else if (m.type === 'cmd') {
      if (v) {
        if (m.cmd === 'pause') v.pause();
        if (m.cmd === 'play') v.play().catch(() => {});
        if (m.cmd === 'seek') v.currentTime = m.t;
      }
      send({ ok: !!v });
    } else if (m.type === 'transcript') {
      fetchTranscript(m.id, m.helper).then(segs => send({ ok: true, segs }), e => send({ ok: false, error: String(e.message || e) }));
      return true;
    }
  });

  // Measure bands from a copy of the player stream. Never reroute the player's audio.
  const spectrumPorts = new Map();
  let spectrum, spectrumTimer, unavailableSpectrum;

  function stopSpectrum() {
    if (!spectrum) return;
    spectrum.stream.getTracks().forEach(track => track.stop());
    spectrum.context.close().catch(() => {});
    spectrum = null;
  }

  function readSpectrum() {
    const video = vid();
    const id = pageId();
    const readers = [...spectrumPorts].filter(([, reader]) => reader.id === id);
    if (!alive() || !readers.length || !cur || cur.id !== id) { stopSpectrum(); return; }

    let state = 'paused', levels;
    const playing = video && currentKind(cur) === 'music' && !video.paused && !video.ended && video.readyState > 2 &&
      !video.muted && video.volume > 0 && !document.querySelector('.html5-video-player.ad-showing');
    if (!playing) {
      if (video && !video.paused && (video.muted || video.volume === 0)) state = 'muted';
      stopSpectrum();
    }
    else {
      if (spectrum?.video !== video || spectrum?.id !== id) {
        stopSpectrum();
        if (typeof video.captureStream === 'function' && typeof AudioContext === 'function' &&
            (unavailableSpectrum?.video !== video || unavailableSpectrum.id !== id)) {
          let stream;
          try {
            stream = video.captureStream();
            stream.getVideoTracks().forEach(track => track.stop());
            const context = new AudioContext();
            spectrum = { id, video, stream, context, silentSince: Date.now() };
          } catch {
            stream?.getTracks().forEach(track => track.stop());
            unavailableSpectrum = { video, id };
          }
        }
      }
      state = 'unavailable';
      if (spectrum) {
        const { stream, context } = spectrum;
        if (context.state === 'suspended') state = 'waiting';
        const tracks = stream.getAudioTracks().filter(track => track.readyState === 'live');
        if (tracks.length && !spectrum.analyser) {
          const analyser = context.createAnalyser();
          analyser.fftSize = 1024;
          analyser.smoothingTimeConstant = .62;
          analyser.minDecibels = -75;
          analyser.maxDecibels = -12;
          const source = context.createMediaStreamSource(new MediaStream(tracks));
          source.connect(analyser);
          Object.assign(spectrum, { source, analyser, bins: new Uint8Array(analyser.frequencyBinCount) });
        }
        if (spectrum.analyser && context.state === 'running') {
          spectrum.analyser.getByteFrequencyData(spectrum.bins);
          const rate = context.sampleRate / spectrum.analyser.fftSize;
          levels = Array.from({ length: 20 }, (_, index) => {
            const from = Math.max(1, Math.floor(55 * 135 ** (index / 20) / rate));
            const to = Math.min(spectrum.bins.length, Math.max(from + 1, Math.floor(55 * 135 ** ((index + 1) / 20) / rate)));
            let peak = 0;
            for (let bin = from; bin < to; bin++) peak = Math.max(peak, spectrum.bins[bin]);
            return Math.round(100 * peak / 255);
          });
          if (levels.some(level => level > 0)) spectrum.silentSince = Date.now();
          state = Date.now() - spectrum.silentSince > 2400 ? 'waiting' : 'live';
        }
      }
    }
    for (const [port, reader] of readers) {
      if (reader.state === state && !levels) continue;
      reader.state = state;
      try { port.postMessage({ state, levels }); } catch { /* The viewer disconnected. */ }
    }
  }

  if (!EMBED && !verificationTab) {
    chrome.runtime.onConnect.addListener(port => {
      if (port.name !== 'retain-music-spectrum' || port.sender?.id !== chrome.runtime.id) return;
      port.onMessage.addListener(message => {
        if (spectrumPorts.has(port) || message.id !== pageId()) return;
        spectrumPorts.set(port, { id: message.id });
        spectrumTimer ||= setInterval(() => { try { readSpectrum(); } catch { stopSpectrum(); } }, 48);
      });
      port.onDisconnect.addListener(() => {
        spectrumPorts.delete(port);
        if (spectrumPorts.size) return;
        clearInterval(spectrumTimer);
        spectrumTimer = null;
        stopSpectrum();
      });
    });
    document.addEventListener('pointerdown', event => {
      if (event.isTrusted && spectrum?.context.state === 'suspended') spectrum.context.resume().catch(() => {});
    }, { capture: true, passive: true });
    window.addEventListener('pagehide', stopSpectrum);
  }

  if (verificationTab) {
    document.addEventListener('play', e => { if (e.target instanceof HTMLVideoElement) e.target.pause(); }, true);
    vid()?.pause();
  } else {
    window.addEventListener('pagehide', () => { flush(); });
    document.addEventListener('ended', e => {
      if (e.target !== vid() || document.querySelector('.html5-video-player.ad-showing')) return;
      if (cur?.inLib && currentVerdict(cur) === 'yes') chrome.runtime.sendMessage({ type: 'lesson-recap', id: cur.id }).catch(() => {});
      tick(true);
    }, true);
    if (!EMBED) {
      get(['savedLessons', 'watchSidebarHidden']).then(data => {
        savedLessons = data.savedLessons || {};
        sidebarHidden = Boolean(data.watchSidebarHidden);
        updateSaveButton();
      }).catch(() => {});
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'local') return;
        if (changes.savedLessons) savedLessons = changes.savedLessons.newValue || {};
        if (changes.watchSidebarHidden) sidebarHidden = Boolean(changes.watchSidebarHidden.newValue);
        if (changes.savedLessons || changes.watchSidebarHidden) updateSaveButton();
      });
      window.addEventListener('yt-navigate-finish', updateSaveButton);
    }
    timer = setInterval(() => { if (alive() && !EMBED) updateSaveButton(); tick(); }, 1000);
  }
})();

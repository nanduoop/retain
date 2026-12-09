// Service worker: build the feed from local progress and a topic preference model.
const TOPIC_LIMIT = 24;
const FEED_TOPIC_LIMIT = 8;
const FEED_CANDIDATE_LIMIT = 36;
const SEARCH_TTL = 8 * 3600000;
const SEARCH_RETRY = 20 * 60000;
const videoID = value => typeof value === 'string' && /^[\w-]{11}$/.test(value);
const topicName = value => typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').slice(0, 64) : '';
const topicKey = value => topicName(value).toLowerCase();
const coverage = (w, duration) => w?.buckets?.length && (w.dur || duration) ? Math.min(1, 10 * w.buckets.length / (w.dur || duration)) : 0;

function feedWelcome(data) {
  const profile = data.learningProfile || {};
  const started = profile.started || profile.topics?.length || data.lib?.length || data.plans?.length || Object.keys(data.savedLessons || {}).length;
  return { needed: !started, prompt: !started && !profile.welcomeDismissed };
}

function resumeAt(w, duration) {
  const t = Math.max(0, Math.floor(w.resumeAt ?? w.maxPos ?? 0));
  const end = w.dur || duration;
  if (!end || t < end - 10) return t;
  // Old records may have reached the end by skipping. Resume at the first gap.
  const covered = new Set(w.buckets || []);
  for (let i = 0; i < Math.ceil(end / 10); i++) if (!covered.has(i)) return i * 10;
  return 0;
}

async function feedData() {
  const keys = ['lib', 'plans', 'plan_active', 'pt', 'learningProfile', 'feedSearch', 'feedProof', 'settings', 'savedLessons'];
  const base = await get(keys);
  const lib = (base.lib || []).filter(videoID);
  const plans = (base.plans || []).filter(p => p?.modules?.length);
  const ids = [...new Set([...lib, ...plans.flatMap(p => p.modules.flatMap(m => (m.videos || []).map(v => v.id))).filter(videoID)])];
  const [records, classifications] = await Promise.all([get(ids.flatMap(id => ['v:' + id, 'w:' + id])), load('cls')]);
  const candidates = [...new Set([...ids, ...ids.map(id => records['w:' + id]?.nextChapter?.id),
    ...(base.feedSearch || []).flatMap(entry => (entry.videos || []).map(v => v.id))].filter(videoID))];
  const choices = await get(candidates.flatMap(id => ['learning:' + id, 'ask-music:' + id]));
  const proofIndex = new Map((base.feedProof || []).map(proof => [proof.key, proof]));
  return { ...base, lib, plans, ids, records, choices, classifications, proofIndex };
}

function eligibleLesson(v, data) {
  if (!videoID(v?.id)) return false;
  const choice = data.choices['learning:' + v.id];
  if (typeof choice === 'boolean') return choice;
  if (data.choices['ask-music:' + v.id] === true) return false;
  const cached = data.classifications[v.id];
  if (cached?.[4] === 'user') return !!cached[0];
  const metadata = !v.title || v.title === v.id ? { ...v, title: data.pt?.[v.id] || '' } : v;
  return !rtContext.entertainment(metadata) && rtContext.video(metadata) !== 'music';
}

function interestProfile(data) {
  const interests = new Map();
  const add = (value, score, completed = false) => {
    const label = topicName(value);
    if (!label) return;
    const key = topicKey(label);
    const entry = interests.get(key) || { label, score: 0, completed: 0, lessons: 0, state: 'inferred' };
    entry.score += score;
    if (completed) entry.completed++;
    if (score > 0) entry.lessons++;
    interests.set(key, entry);
  };
  for (const plan of data.plans) add(plan.topic, plan.id === data.plan_active ? 8 : 4);
  for (const v of data.videos) {
    const w = data.records['w:' + v.id];
    if (!w?.sec && v.auto) continue;
    const signal = v.title + ' ' + (v.topic || '') + ' ' + (v.channel || '');
    const track = v.track && v.track !== 'Inbox' ? v.track.replace(/^Plan: /, '') : '';
    const inferred = rtContext.infer(signal);
    const titleTopic = !inferred && !v.topic && !track && rtContext.lessonTitle.test(v.title || '')
      ? String(v.title).split(/[|:–—!?]/)[0].replace(/^(?:the\s+)?(?:ultimate guide to|complete guide to|a guide to|introduction to|what (?:is|are)|how to)\s+/i, '')
        .replace(/\b(tutorial|course|lecture|lesson|introduction|explained|for beginners|from scratch)\b/gi, '').trim().split(/\s+/).slice(0, 5).join(' ') : '';
    const topic = track || inferred || v.topic || titleTopic;
    const recent = Math.max(0, 1 - (Date.now() - (w?.last || v.added || 0)) / (45 * 86400000));
    const completed = coverage(w, v.dur) >= .9;
    add(topic, (v.auto ? 1 : 2) + recent * 3 + Math.min((w?.sec || 0) / 600, 3) + (completed ? 2 : 0), completed);
  }
  const savedTopics = new Set();
  for (const lesson of Object.values(data.savedLessons || {})) {
    const key = topicKey(lesson.topic);
    if (!key || savedTopics.has(key)) continue;
    savedTopics.add(key);
    add(lesson.topic, 4);
  }
  for (const hint of data.learningProfile?.siteHints || []) {
    const age = (Date.now() - hint.at) / 86400000;
    if (age < 30) {
      const key = topicKey(hint.label);
      const fromSiteOnly = !interests.has(key);
      add(hint.label, Math.max(.5, 2 - age / 15));
      if (fromSiteOnly && interests.has(key)) interests.get(key).fromSite = true;
    }
  }
  for (const choice of data.learningProfile?.topics || []) {
    const label = topicName(choice.label), key = topicKey(label);
    if (!key || !['pinned', 'muted'].includes(choice.state)) continue;
    const entry = interests.get(key) || { label, score: 0, completed: 0, lessons: 0 };
    interests.set(key, { ...entry, label, state: choice.state });
  }
  return [...interests.values()].sort((a, b) => Number(b.state === 'pinned') - Number(a.state === 'pinned') || b.score - a.score || a.label.localeCompare(b.label));
}

function buildLearningFeed(data) {
  const eligible = v => eligibleLesson(v, data);
  const videos = data.lib.map(id => data.records['v:' + id] && { ...data.records['v:' + id], id }).filter(eligible);
  const watch = id => data.records['w:' + id];
  const pct = v => coverage(watch(v.id), v.len || v.dur);
  const cards = (v, why, type, topic = '') => ({
    id: v.id, title: data.pt?.[v.id] || v.title || v.id, channel: v.channel || '', len: v.len || v.dur || 0,
    why, type, playlist: v.playlist || '', time: 0,
    track: v.track && v.track !== 'Inbox' ? topicName(v.track.replace(/^Plan: /, '')) : '',
    topic: topicName((v.track && v.track !== 'Inbox' ? v.track.replace(/^Plan: /, '') : topic || v.topic || '').split(' · ')[0]),
    goal: [topic, v.title !== v.id ? v.title : ''].filter(Boolean).join(' · ').slice(0, 220)
  });
  const resume = videos.filter(v => watch(v.id)?.sec && pct(v) < .9)
    .sort((a, b) => (watch(b.id).last || 0) - (watch(a.id).last || 0))
    .map(v => ({ ...cards(v, v.track || 'Library', 'resume', v.topic), time: resumeAt(watch(v.id), v.dur), progress: Math.round(pct(v) * 100) }));
  const used = new Set(resume.map(v => v.id)), chapters = [], byVideo = {};
  const addNext = (v, why, after = [], topic = '') => {
    if (!eligible(v) || pct(v) >= .9) return;
    const card = { ...cards(v, why, 'chapter', topic), time: watch(v.id)?.sec ? resumeAt(watch(v.id), v.len || v.dur) : 0 };
    for (const id of after) if (videoID(id) && id !== v.id) byVideo[id] ||= card;
    if (used.has(v.id)) return;
    used.add(v.id);
    chapters.push(card);
  };
  for (const v of videos) if (v.starter && !watch(v.id)?.sec) addNext(v, 'From your saved link', [], v.topic);
  const orderedPlans = [...data.plans].sort((a, b) => Number(b.id === data.plan_active) - Number(a.id === data.plan_active));
  for (const p of orderedPlans) {
    const list = p.modules.flatMap(m => (m.videos || []).filter(eligible).map(v => ({ ...v, module: m.title })));
    for (let i = 0; i < list.length; i++) {
      const next = list.slice(i + 1).find(v => pct(v) < .9);
      if (next) byVideo[list[i].id] ||= cards(next, p.topic + ' · ' + next.module, 'chapter', p.topic + ' · ' + next.module);
    }
    const next = list.find(v => pct(v) < .9 && !used.has(v.id));
    if (next) addNext(next, p.topic + ' · ' + next.module, [], p.topic + ' · ' + next.module);
  }
  const recent = [...videos].sort((a, b) => (watch(b.id)?.last || 0) - (watch(a.id)?.last || 0));
  const playlists = new Set();
  for (const v of recent) {
    const next = watch(v.id)?.nextChapter;
    if (!eligible(next) || pct(next) >= .9) continue;
    const reason = watch(v.id).playlistTitle || 'Next in your YouTube playlist';
    byVideo[v.id] = cards(next, reason, 'chapter', watch(v.id).playlistTitle || v.topic);
    if (playlists.has(next.playlist)) continue;
    playlists.add(next.playlist);
    addNext(next, reason, [v.id], watch(v.id).playlistTitle || v.topic);
  }
  const tracks = new Map();
  for (const v of videos) {
    if (!v.track || v.track === 'Inbox' || v.track.startsWith('Plan: ')) continue;
    if (!tracks.has(v.track)) tracks.set(v.track, []);
    tracks.get(v.track).push(v);
  }
  for (const [track, list] of tracks) {
    for (let i = 0; i < list.length; i++) {
      const next = list.slice(i + 1).find(v => pct(v) < .9);
      if (next) byVideo[list[i].id] ||= cards(next, track, 'chapter', track);
    }
    const next = list.find(v => pct(v) < .9 && !used.has(v.id));
    if (next) addNext(next, track, [], track);
  }
  const interests = interestProfile({ ...data, videos });
  const active = interests.filter(t => t.state !== 'muted').slice(0, FEED_TOPIC_LIMIT);
  const topicCandidates = [], explore = [];
  const excluded = new Set([...used, ...data.ids, ...Object.keys(data.savedLessons || {}), ...(data.learningProfile?.hidden || [])]);
  for (const topic of active) {
    const entry = (data.feedSearch || []).find(item => item.key === topicKey(topic.label));
    const query = topic.label + (topic.completed ? ' practical project tutorial' : ' fundamentals tutorial');
    const items = [];
    for (const v of entry?.videos || []) {
      if (!eligible(v) || excluded.has(v.id)) continue;
      excluded.add(v.id);
      const aim = topic.label + (topic.completed ? ' applied practice with a worked example or project' : ' fundamentals for a learner starting the subject');
      items.push({ ...cards(v, topic.completed ? 'Build on your progress in ' + topic.label : 'For your interest in ' + topic.label, 'suggestion'), goal: aim, subject: topic.label, practice: !!topic.completed, topic: topic.label });
      if (items.length === FEED_CANDIDATE_LIMIT) break;
    }
    topicCandidates.push(items);
    explore.push({ label: topic.label, query, completed: topic.completed, found: items.length });
  }
  const suggestions = [];
  for (let i = 0; i < Math.max(0, ...topicCandidates.map(items => items.length)); i++) {
    for (const items of topicCandidates) if (items[i]) suggestions.push(items[i]);
  }
  const profile = [...interests.filter(t => t.state !== 'inferred'), ...interests.filter(t => t.state === 'inferred').slice(0, 12)];
  return { resume, chapters, interests: profile, suggestions, explore, byVideo };
}

function suggestionScore(v, topic) {
  const kind = rtContext.video(v);
  if (!videoID(v.id) || !v.title || v.len < 180 || v.len > 3 * 3600 || (kind !== 'learning' && kind !== 'unknown') || /\b(sponsored|trailer|official music|reaction)\b/i.test(v.title)) return -1;
  const words = text => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  const keywords = words(topic).filter(word => word.length >= 2 && !['the', 'and', 'for', 'with'].includes(word));
  const title = words(v.title), snippet = words(v.snip || '');
  const matches = (token, list) => list.some(word => word === token || (token.length >= 5 && (word === token + 's' || token === word + 's')));
  const relevance = keywords.reduce((score, token) => score + (matches(token, title) ? 3 : matches(token, snippet) ? 1 : 0), 0);
  return relevance ? relevance + Number(kind === 'learning') * 2 + Number(v.len <= 2400) : -1;
}

let discovery = null, discoveryQueued = false;
function topicQueries(topic, expand = false) {
  const queries = [topic.query, topic.label + ' step by step walkthrough',
    topic.label + (topic.completed ? ' real world worked examples' : ' complete beginner course')];
  if (expand) queries.push(topic.label + ' hands on workshop', topic.label + ' lesson with examples');
  return queries;
}

function pendingSearches(data, feed, expand) {
  const now = Date.now(), jobs = [];
  const topics = feed.explore.map(topic => ({ topic, key: topicKey(topic.label), queries: topicQueries(topic, expand) }));
  // Search each interest once before exploring another wording for the same interest.
  for (let i = 0; i < (expand ? 5 : 3); i++) {
    for (const { topic, key, queries } of topics) {
      const old = (data.feedSearch || []).find(entry => entry.key === key), query = queries[i];
      const last = old?.runs?.find(run => run.query === query) || (old?.query === query ? old : null);
      if (!last || now - last.at > (last.ok ? SEARCH_TTL : SEARCH_RETRY)) jobs.push({ topic, key, query });
    }
  }
  return jobs;
}

function discoverFeed(data, feed, expand = false) {
  if (data.settings?.feed_discovery === false || !feed.explore.length) return null;
  const jobs = pendingSearches(data, feed, expand);
  if (!jobs.length) return null;
  if (discovery) { discoveryQueued = expand ? 'expanded' : discoveryQueued || 'standard'; return discovery; }
  discovery = withAlive(async () => {
    const entries = new Map((data.feedSearch || []).map(entry => [entry.key, entry]));
    for (let i = 0; i < jobs.length; i += 4) {
      const results = await Promise.all(jobs.slice(i, i + 4).map(async ({ topic, key, query }) => {
        try {
          const videos = await rtSearch(query, { anonymous: true, signal: AbortSignal.timeout(10000) });
          return { topic, key, query, at: Date.now(), videos, ok: true };
        } catch { return { topic, key, query, at: Date.now(), videos: [], ok: false }; }
      }));
      const { feedProof = [] } = await get('feedProof');
      const verified = new Set(feedProof.filter(proof => proof.status === 'verified' && freshProof(proof, Date.now())).map(proof => proof.key.slice(0, 11)));
      for (const { topic, key, query, at, videos, ok } of results) {
        const old = entries.get(key), runs = old?.runs || (old?.query ? [{ query: old.query, at: old.at, ok: old.ok }] : []);
        const unique = new Map([...(old?.videos || []), ...videos].map(v => [v.id, v]));
        const ranked = [...unique.values()].map(v => [v, suggestionScore(v, topic.label)]).filter(([, score]) => score >= 0)
          .sort((a, b) => Number(verified.has(b[0].id)) - Number(verified.has(a[0].id)) || b[1] - a[1]).slice(0, FEED_CANDIDATE_LIMIT).map(([v]) => v);
        entries.delete(key);
        entries.set(key, { key, videos: ranked, runs: [{ query, at, ok }, ...runs.filter(run => run.query !== query)].slice(0, 10) });
      }
      await set({ feedSearch: [...entries.values()].reverse().slice(0, TOPIC_LIMIT) });
      const latest = await feedData();
      verifyInBackground(latest, buildLearningFeed(latest));
    }
  }).finally(() => {
    discovery = null;
    chrome.runtime.sendMessage({ type: 'learning-feed-updated' }).catch(() => {});
    if (discoveryQueued) {
      const expand = discoveryQueued === 'expanded';
      discoveryQueued = false;
      feedData().then(data => discoverFeed(data, buildLearningFeed(data), expand)).catch(() => {});
    }
  });
  return discovery;
}

async function requestFeed(m) {
  if (m.action === 'welcome') return feedWelcome(await get(['learningProfile', 'lib', 'plans', 'savedLessons']));
  const data = await feedData();
  const feed = buildLearningFeed(data);
  const welcome = feedWelcome(data);
  if (m.action === 'next') {
    const current = feed.byVideo[m.id];
    if (current) verifyInBackground(data, feed, current);
    const ready = verifiedFeed(data, feed);
    return { next: ready.byVideo[m.id] || ready.chapters.find(v => v.id !== m.id) || ready.resume.find(v => v.id !== m.id) || ready.suggestions.find(v => v.id !== m.id) || null };
  }
  if ((m.discover || m.expand) && !welcome.needed) {
    if (m.expand) expandVerification(data, feed);
    verifyInBackground(data, feed);
    discoverFeed(data, feed, !!m.expand)?.catch(() => {});
  }
  const ready = verifiedFeed(data, feed);
  const saved = Object.values(data.savedLessons || {}).sort((a, b) => b.savedAt - a.savedAt)
    .map(v => ({ ...v, type: 'saved', status: v.status === 'checking' && !savedLessonJobs.has(v.id) ? 'interrupted' : v.status }));
  return { ...ready, saved, welcome, searching: !!discovery, more: !!ready.pending || (data.settings?.feed_discovery !== false && !!pendingSearches(data, feed, true).length) };
}

async function addStarterLesson(id) {
  if (!videoID(id)) throw new Error('Paste a YouTube video link.');
  const url = 'https://www.youtube.com/watch?v=' + id;
  let meta;
  try {
    const response = await fetch('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent(url),
      { credentials: 'omit', signal: AbortSignal.timeout(10000) });
    if (response.ok) meta = await response.json();
  } catch { /* Let the learner try again without saving an unreadable link. */ }
  if (typeof meta?.title !== 'string' || !meta.title.trim()) throw new Error('YouTube couldn’t read that video. Try another link.');
  const title = meta.title.trim().slice(0, 300), channel = String(meta.author_name || '').slice(0, 160);
  if (rtContext.entertainment({ title, channel }) || rtContext.video({ title, channel }) === 'music') throw new Error('That video appears to be entertainment. Try a tutorial or an explainer.');
  return navigator.locks.request('retain-library', async () => {
    const key = 'v:' + id, data = await get(['lib', key]);
    const video = data[key] || { id, title, channel, track: 'Inbox', dur: 0, cpDone: {}, added: Date.now(), topic: rtContext.infer(title) };
    await set({ [key]: { ...video, starter: true }, lib: [...new Set([...(data.lib || []), id])] });
    return { ok: true };
  });
}

async function roastInterests() {
  const data = await feedData();
  const videos = data.lib.map(id => data.records['v:' + id]).filter(v => eligibleLesson(v, data));
  return interestProfile({ ...data, videos }).filter(t => t.state !== 'muted').slice(0, 5).map(t => t.label);
}

async function changeFeed(m) {
  if (m.action === 'not-learning') return setLearningChoice(m.id, false);
  if (m.action === 'starter-lesson') return addStarterLesson(m.id);
  return navigator.locks.request('learning-profile', async () => {
    const { learningProfile = {} } = await get('learningProfile');
    const label = topicName(m.label);
    if (m.action === 'start') {
      const topics = new Map();
      for (const topic of (Array.isArray(m.topics) ? m.topics : []).slice(0, FEED_TOPIC_LIMIT)) {
        const name = topicName(topic);
        if (name) topics.set(topicKey(name), { label: name, state: 'pinned' });
      }
      if (!topics.size) throw new Error('Pick at least one topic or type your own.');
      learningProfile.topics = [...topics.values(), ...(learningProfile.topics || []).filter(t => !topics.has(topicKey(t.label)))].slice(0, TOPIC_LIMIT);
      learningProfile.started = true;
    } else if (m.action === 'dismiss-welcome') {
      learningProfile.welcomeDismissed = true;
    } else if (['pin', 'mute', 'reset', 'unmute'].includes(m.action) && label) {
      const previous = (learningProfile.topics || []).find(t => topicKey(t.label) === topicKey(label));
      const topics = (learningProfile.topics || []).filter(t => topicKey(t.label) !== topicKey(label));
      if (m.action === 'pin' || (m.action === 'unmute' && previous?.wasPinned)) topics.unshift({ label, state: 'pinned' });
      if (m.action === 'mute') topics.unshift({ label, state: 'muted', wasPinned: previous?.state === 'pinned' || !!previous?.wasPinned });
      if (m.action === 'pin') learningProfile.started = true;
      learningProfile.topics = topics.slice(0, TOPIC_LIMIT);
    } else if (m.action === 'hide' && videoID(m.id)) {
      learningProfile.hidden = [m.id, ...(learningProfile.hidden || []).filter(id => id !== m.id)].slice(0, 200);
    } else throw new Error('Choose a topic or a video first.');
    await set({ learningProfile });
    return { ok: true };
  });
}

// Keep only a broad topic after time spent on a recognized study/reference site.
// The URL and page title are used in memory and discarded.
const studyTimers = new Map();
function observeStudyTab(tab) {
  if (!tab?.active || tab.incognito) return;
  clearTimeout(studyTimers.get(tab.windowId));
  studyTimers.delete(tab.windowId);
  const site = rtContext.site(tab.url, tab.title);
  const label = rtContext.infer(tab.title || '');
  if (!site.known || !['learning', 'reference'].includes(site.kind) || !label) return;
  const timer = setTimeout(async () => {
    studyTimers.delete(tab.windowId);
    try {
      const [current, win] = await Promise.all([chrome.tabs.get(tab.id), chrome.windows.get(tab.windowId)]);
      if (!current.active || !win.focused || current.url !== tab.url || rtContext.infer(current.title || '') !== label) return;
      await navigator.locks.request('learning-profile', async () => {
        const { learningProfile = {} } = await get('learningProfile');
        const hints = learningProfile.siteHints || [], now = Date.now();
        if (hints.some(hint => hint.label === label && now - hint.at < 86400000)) return;
        learningProfile.siteHints = [{ label, at: now }, ...hints.filter(hint => hint.label !== label && now - hint.at < 30 * 86400000)].slice(0, 12);
        await set({ learningProfile });
      });
    } catch { /* The tab can be closed or the window can switch during the dwell check. */ }
  }, 20000);
  studyTimers.set(tab.windowId, timer);
}

chrome.tabs.onActivated.addListener(info => { chrome.tabs.get(info.tabId).then(observeStudyTab).catch(() => {}); });
chrome.tabs.onUpdated.addListener((_id, change, tab) => { if (change.url || change.title || change.status === 'complete') observeStudyTab(tab); });

let refreshTimer;
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || refreshTimer) return;
  const finished = Object.entries(changes).some(([key, { oldValue, newValue }]) =>
    key.startsWith('w:') && coverage(oldValue) < .9 && coverage(newValue) >= .9);
  if (!changes.lib && !changes.plans && !changes.learningProfile && !Object.keys(changes).some(k => k.startsWith('learning:')) && !finished && !changes.settings?.newValue?.feed_discovery) return;
  refreshTimer = setTimeout(() => {
    refreshTimer = null;
    requestFeed({ discover: true }).catch(() => {});
  }, 600);
});

// Search multiple phrasings, then rank only lessons with transcript evidence.
async function researchLesson(value) {
  const query = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').slice(0, 120) : '';
  if (!query) throw new Error('Enter a topic you want to learn.');
  const searches = await Promise.allSettled([query, query + ' step by step tutorial'].map(term =>
    rtSearch(term, { anonymous: true, signal: AbortSignal.timeout(10000) })));
  if (searches.every(result => result.status === 'rejected')) throw new Error('YouTube search is unavailable. Try again.');
  const candidates = new Map();
  const after = await settings();
  for (const search of searches) {
    if (search.status !== 'fulfilled') continue;
    search.value.forEach((video, index) => {
      if (!videoID(video.id) || !video.title || rtContext.entertainment(video) || rtContext.video(video) === 'music') return;
      const score = Math.max(0, suggestionScore(video, query)) * 2 + (20 - index) / 4;
      if (!candidates.has(video.id) || candidates.get(video.id).score < score) candidates.set(video.id, { ...video, score });
    });
  }
  const ranked = [...candidates.values()].sort((a, b) => b.score - a.score).slice(0, 6);
  const checked = await Promise.all(ranked.map(async video => {
    const proof = await inspectLesson({ ...video, goal: query, subject: query }, after);
    return { ...video, proof, type: 'research' };
  }));
  const results = checked.filter(video => video.proof.status === 'verified').sort((a, b) =>
    Number(b.proof.method === 'ai') - Number(a.proof.method === 'ai') || b.proof.times.length - a.proof.times.length || b.score - a.score);
  return { results: results.slice(0, 3), checked: checked.length };
}

// Share the latest native search within its tab. A stale response cannot replace a newer search.
async function nativeLessonSearch(message, tabId) {
  const key = 'native-lesson-search:' + tabId;
  const storage = chrome.storage.session;
  const read = async () => (await storage.get(key))[key] || null;
  const change = fn => navigator.locks.request(key, fn);
  if (message.action === 'read') return { tabId, search: await read() };
  if (message.action === 'clear') {
    await change(() => storage.remove(key));
    return { ok: true };
  }

  const query = typeof message.query === 'string' ? message.query.trim().slice(0, 120) : '';
  if (!query) throw new Error('Enter a topic you want to learn.');
  const search = { id: crypto.randomUUID(), query, pending: true };
  await change(() => storage.set({ [key]: search }));
  let result;
  try {
    result = await researchLesson(query);
  } catch (error) {
    result = { error: error.message || 'Search was interrupted. Try again.' };
  }
  await change(async () => {
    if ((await read())?.id === search.id) await storage.set({ [key]: { ...search, ...result, pending: false } });
  });
  return { ok: true };
}

chrome.tabs.onRemoved.addListener(tabId => {
  const key = 'native-lesson-search:' + tabId;
  navigator.locks.request(key, () => chrome.storage.session.remove(key)).catch(() => {});
});

async function renameFeedStack(key, value) {
  const name = topicName(value);
  if (typeof key !== 'string' || !key || key.length > 300 || !name) throw new Error('Enter a stack name.');
  return navigator.locks.request('retain-stack-names', async () => {
    const { feedStackNames = {} } = await get('feedStackNames');
    const names = { ...feedStackNames, [key]: name };
    await set({ feedStackNames: names });
    return { names };
  });
}

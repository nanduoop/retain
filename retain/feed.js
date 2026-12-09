// Panel views for the learning feed and the activity in the current tab.
const F = { data: null, error: '', timer: null, profile: false, draft: '', stackNames: {}, starters: [], starterTopic: '', starterLink: '', audio: null, context: null, revision: 0, query: '', research: null };
const visibleFeedState = data => data && JSON.stringify([data.saved, data.resume, data.chapters, data.suggestions, data.interests, data.welcome, data.checking, data.searching, data.more, !!data.pending, !!data.explore.length]);
const starterTopics = ['AI automation', 'Video editing', 'Photography', 'Web development', 'Design', 'Language learning'];

function feedEntry() {
  if (S.tab !== 'feed') { S.tab = 'feed'; render(); }
  loadFeed(true);
}

async function loadFeed(discover = false, expand = false) {
  try {
    const revision = ++F.revision;
    const reply = await chrome.runtime.sendMessage({ type: 'learning-feed', discover, expand });
    if (revision !== F.revision) return;
    if (!reply || reply.error) throw new Error(reply?.error || 'The learning feed is unavailable.');
    const changed = visibleFeedState(F.data) !== visibleFeedState(reply);
    F.data = reply; F.error = '';
    const editing = document.activeElement?.matches('#feedTopic, #stackName, .feed-welcome input');
    if (changed && ((S.tab === 'feed' && !editing) || (S.tab === 'now' && !S.now && F.context?.kind !== 'audio'))) render();
  } catch (e) { F.error = e.message; if (S.tab === 'feed') render(); }
}

function scheduleFeed(discover = false) {
  if ((S.tab !== 'feed' && (S.tab !== 'now' || S.now)) || F.timer) return;
  F.timer = setTimeout(() => { F.timer = null; loadFeed(discover); }, 500);
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'session' && nativeYouTubeSearch) {
    if (F.nativeSearchTab == null || Object.hasOwn(changes, 'native-lesson-search:' + F.nativeSearchTab)) refreshNativeSearch();
    return;
  }
  if (area !== 'local') return;
  if (changes.feedStackNames) {
    F.stackNames = changes.feedStackNames.newValue || {};
    if (S.tab === 'feed' && !F.renamingStack) render();
  }
  const interested = changes.savedLessons || changes.learningProfile || changes.plans || changes.plan_active || changes.lib;
  if (interested || changes.feedSearch || changes.feedProof || Object.keys(changes).some(k => /^(w|v|learning):/.test(k))) scheduleFeed(!!interested);
});
chrome.runtime.onMessage.addListener(message => { if (message.type === 'learning-feed-updated') scheduleFeed(); });

function tabAudioMarkup() {
  return F.audio ? `<span class="activity-audio">${esc(F.audio)} playing in another tab</span>` : '';
}

function activityMarkup() {
  const context = F.context;
  if (!context) return '';
  const kind = rtContext.labels[S.now?.kind] || (context.shorts ? 'Shorts' : context.label);
  return `<div class="activity-context"><span>${esc(kind)}${context.host ? ' · ' + esc(context.host) : ''}</span>${tabAudioMarkup()}</div>`;
}

function refreshActivity() {
  const target = $('#tabActivity');
  if (target) target.innerHTML = activityMarkup();
}

let contextRequest = 0;
async function currentPanelTab() {
  return (Q.has('embed') && await chrome.tabs.getCurrent()) || await ytTab();
}

function validPanelVideo(now) {
  return now?.id && (now.id === F.context?.id || F.context?.embedded || (F.context?.shorts && now.id.startsWith('shorts:'))) ? now : null;
}

async function syncTabContext() {
  const request = ++contextRequest;
  try {
    const tab = await currentPanelTab();
    if (request !== contextRequest) return;
    const previous = F.context;
    const context = F.context = rtContext.site(tab?.url, tab?.title);
    if (F.context.embedded || F.context.id || F.context.shorts) {
      const cached = validPanelVideo((await get('now')).now);
      let now = cached;
      try { now = validPanelVideo(await chrome.tabs.sendMessage(tab.id, { type: 'retain-context' })) || cached; } catch (e) {}
      if (request === contextRequest) {
        await setNow(now);
        if (request === contextRequest) checkAskInBackground(tab, context.id);
      }
    } else await setNow(null);
    if (request !== contextRequest) return;
    if (S.tab === 'now' && !S.now && (context.kind !== previous?.kind || context.host !== previous?.host)) render();
    const audible = (await chrome.tabs.query({ audible: true, currentWindow: true })).filter(item => item.id !== tab?.id);
    let summary = null;
    for (const item of audible.slice(0, 4)) {
      const site = rtContext.site(item.url);
      if (site.kind === 'audio') { summary = 'Music or audio'; break; }
      if (site.id || site.embedded) {
        try {
          const media = await chrome.tabs.sendMessage(item.id, { type: 'retain-context' });
          if (media?.playing) { summary = media.kind === 'music' ? 'Music' : media.kind === 'podcast' ? 'A podcast or interview' : 'A video'; break; }
        } catch (e) {}
      }
    }
    if (request === contextRequest) { F.audio = summary; refreshActivity(); }
  } catch (e) { if (request === contextRequest) refreshActivity(); }
}

chrome.tabs.onActivated.addListener(syncTabContext);
chrome.tabs.onUpdated.addListener((_id, changes, tab) => {
  if (Object.hasOwn(changes, 'audible') || (tab.active && (changes.url || changes.status === 'complete'))) syncTabContext();
});

const savedLessonStatus = {
  checking: 'Checking what this video teaches…',
  'ask-unavailable': 'Saved. Open the video and choose Check again to retry with YouTube Ask.',
  'no-transcript': 'YouTube has no transcript available for this video.',
  'needs-ai': 'Add an AI key in Retain Settings to see what this video teaches.',
  'no-takeaways': 'No clear learning takeaways were found for this video.',
  interrupted: 'The check was interrupted.',
  error: 'The analysis could not finish.'
};

function feedCard(v, primary = false, condensed = false) {
  const details = v.type === 'resume' ? `Resume at ${clock(v.time)} · ${v.progress}% covered` : [v.channel, v.len && dur(v.len)].filter(Boolean).join(' · ');
  const button = (action, label) => `<button class="btn" data-act="${action}" data-id="${v.id}">${label}</button>`;
  const saved = v.type === 'saved' || v.savedToStack;
  const suggestion = v.type === 'suggestion';
  const research = v.type === 'research';
  const canCopy = v.proof || v.hasTranscript || (saved && ['ready', 'needs-ai', 'no-takeaways', 'ask-unavailable'].includes(v.status));
  const retry = saved && ['ask-unavailable', 'needs-ai', 'no-transcript', 'interrupted', 'error'].includes(v.status);
  const copy = canCopy ? button('copyFeedTranscript', 'Copy transcript') : '';
  const actions = [
    saved && v.status === 'ask-unavailable' && '<button class="btn" data-act="reportAsk" data-code="unavailable">Report error</button>',
    retry && (S.settings.watch_api === true ? button('retrySavedLesson', 'Check again') : button('open', 'Open to check with Ask')),
    saved && button('removeSavedLesson', 'Remove from saved'),
    suggestion && button('saveFeed', 'Save to Library'),
    suggestion && button('hideFeed', 'Hide'),
    !saved && !research && button('rejectFeedLesson', 'Not learning')
  ].filter(Boolean).join('');
  const proof = v.proof ? `<div class="feed-evidence"><p>${esc(v.proof.reason)}</p><div class="row" aria-label="Transcript evidence timestamps">${v.proof.times.map(t => `<button class="btn" data-act="watchFeed" data-id="${v.id}" data-time="${t}" aria-label="Watch evidence at ${clock(t)}">${clock(t)}</button>`).join('')}</div></div>` : '';
  const learning = v.outcomes?.length ? `<div class="feed-evidence"><h3>What you’ll learn</h3><ul>${v.outcomes.map(outcome => `<li>${esc(outcome)}</li>`).join('')}</ul></div>` : '';
  const status = savedLessonStatus[v.status];
  const featured = primary && Q.has('feed') && !condensed;
  const actionsView = copy || actions ? `<div class="row feed-actions">${copy}${actions}</div>` : '';
  const cardDetails = learning + proof + (status ? `<p class="feed-card-status small">${status}</p>` : '') + actionsView;
  const extra = (compactPanel || condensed) && cardDetails ? `<details class="compact-card-details"><summary>${copy ? 'Transcript &amp; details' : 'Lesson details'}</summary>${cardDetails}</details>` : cardDetails;
  const lead = research ? 'Top match' : v.type === 'resume' ? 'Continue watching' : 'Recommended lesson';
  return `<article class="feed-card${primary ? ' feed-primary' : ''}${featured ? ' feed-featured' : ''}">
    <button class="feed-video" data-act="watchFeed" data-id="${v.id}" data-time="${v.time || 0}" data-playlist="${esc(v.playlist)}">
      <span class="feed-thumb"><img src="https://i.ytimg.com/vi/${v.id}/mqdefault.jpg" alt="" loading="${featured ? 'eager' : 'lazy'}">${v.len ? `<span class="feed-duration">${clock(v.len)}</span>` : ''}${v.type === 'resume' ? `<span class="feed-track"><i style="width:${v.progress}%"></i></span>` : ''}</span>
      <span class="feed-video-text">${primary ? `<span class="feed-feature-label">${lead}</span>` : ''}<strong>${esc(v.title)}</strong>${saved ? '<span class="small">Saved for later</span>' : ''}${details ? `<span class="small">${esc(details)}</span>` : ''}${!compactPanel && !condensed && (v.topic || v.why) ? `<span class="small feed-why">${esc(v.topic || v.why)}</span>` : ''}${featured ? `<span class="feed-watch-label">${v.type === 'resume' ? 'Resume lesson' : 'Watch lesson'}</span>` : ''}</span>
    </button>${extra}</article>`;
}

function researchResults(items) {
  return `<section class="feed-section" id="feed-research"><h2>Search results</h2>
    <div class="feed-grid">${items.map((video, index) => feedCard(video, index === 0)).join('')}</div></section>`;
}

function interestView(data) {
  const active = data.interests.filter(t => t.state !== 'muted').slice(0, 5);
  if (!F.profile) return active.length ? `<div class="feed-interests" aria-label="Current interests">${active.map(t => `<button type="button" class="btn" data-act="searchInterest" data-label="${esc(t.label)}">${esc(t.label)}</button>`).join('')}</div>` : '';
  return `<section class="feed-profile"><label for="feedTopic">A topic you want to learn</label><div class="row"><input type="text" id="feedTopic" maxlength="64" placeholder="e.g. AI filmmaking" value="${esc(F.draft)}"><button class="btn pri" data-act="addFeedTopic">Follow topic</button></div>
    ${data.interests.length ? `<ul class="feed-topics">${data.interests.map(t => `<li><div><strong>${esc(t.label)}</strong><div class="small">${t.state === 'pinned' ? 'Following' : t.state === 'muted' ? 'Muted' : t.fromSite ? 'From a study site' : 'From your lessons or plans'}</div></div><div class="row">${t.state === 'inferred' ? `<button class="btn" data-act="pinFeedTopic" data-label="${esc(t.label)}">Follow</button>` : `<button class="btn" data-act="${t.state === 'muted' ? 'unmuteFeedTopic' : 'resetFeedTopic'}" data-label="${esc(t.label)}">${t.state === 'muted' ? 'Unmute' : 'Unfollow'}</button>`}${t.state !== 'muted' ? `<button class="btn" data-act="muteFeedTopic" data-label="${esc(t.label)}">Mute</button>` : ''}</div></li>`).join('')}</ul>` : ''}</section>`;
}

function starterLinkForm() {
  return `<form class="feed-link-form" data-feed-form="lesson"><label for="starterLink">Have a lesson in mind?</label><div class="row"><input id="starterLink" type="text" inputmode="url" placeholder="Paste a YouTube video link" value="${esc(F.starterLink)}"><button class="btn" type="submit">Check this lesson</button></div></form>`;
}

function welcomeView() {
  return `<section class="feed-welcome" aria-labelledby="feedWelcomeTitle"><h1 id="feedWelcomeTitle">What do you want to learn?</h1><p>Choose a topic and Retain will look for lessons that teach it. Each video is checked against its transcript.</p>
    <form data-feed-form="topics"><div class="row feed-welcome-topics" role="group" aria-label="Starter topics">${starterTopics.map(topic => `<button class="btn" type="button" data-act="toggleStarterTopic" data-label="${topic}" aria-pressed="${F.starters.includes(topic)}">${topic}</button>`).join('')}</div>
    <label for="starterTopic">Or type your own topic</label><input id="starterTopic" type="text" maxlength="64" placeholder="e.g. Lighting an interview" value="${esc(F.starterTopic)}">
    <div class="row feed-welcome-actions"><button class="btn pri" type="submit">Build my learning feed</button>${Q.has('feed') ? '' : '<button class="btn" type="button" data-act="dismissFeedWelcome">Not now</button>'}</div></form>${starterLinkForm()}</section>`;
}

function starterVideoID(value) {
  try {
    const text = value.trim();
    const url = new URL(/^https?:\/\//i.test(text) ? text : 'https://' + text);
    const host = url.hostname.toLowerCase().replace(/^(?:www|m)\./, '');
    const id = host === 'youtu.be' ? url.pathname.split('/')[1] : host === 'youtube.com'
      ? (url.pathname === '/watch' ? url.searchParams.get('v') : /^\/(?:embed|shorts|live)\/([^/]+)\/?$/.exec(url.pathname)?.[1]) : null;
    return /^[\w-]{11}$/.test(id || '') ? id : null;
  } catch { return null; }
}

function finishWelcome(payload, status) {
  return run(status, async () => {
    const reply = await chrome.runtime.sendMessage({ type: 'feed-feedback', ...payload });
    if (!reply?.ok) throw new Error(reply?.error || 'Could not set up your feed.');
    F.starters = []; F.starterTopic = ''; F.starterLink = '';
    await loadFeed(true);
  });
}

const searchHints = [
  'What do you want to learn?',
  'Learn Git and GitHub',
  'Color grade in DaVinci Resolve',
  'Build a workflow in n8n'
];
let searchHintTimer;
let searchHintIndex = 0;
let searchHintLength = searchHints[0].length;
let searchHintErasing = true;

function refreshSearchHint() {
  clearTimeout(searchHintTimer);
  const field = document.querySelector('.minimal-research #lessonResearch');
  if (!field) return;
  if (calm() || field.value || document.activeElement === field) {
    field.placeholder = searchHints[0];
    return;
  }

  function tick() {
    if (!field.isConnected || calm() || field.value || document.activeElement === field) return;
    let prompt = searchHints[searchHintIndex];
    searchHintLength += searchHintErasing ? -1 : 1;
    field.placeholder = prompt.slice(0, searchHintLength) || '▏';
    let wait = searchHintErasing ? 23 : 47;
    if (searchHintLength === 0) {
      searchHintIndex = (searchHintIndex + 1) % searchHints.length;
      searchHintErasing = false;
      wait = 260;
    } else if (searchHintLength === prompt.length) {
      searchHintErasing = true;
      wait = 2200;
    }
    searchHintTimer = setTimeout(tick, wait);
  }

  field.placeholder = searchHints[searchHintIndex].slice(0, searchHintLength) || '▏';
  searchHintTimer = setTimeout(tick, searchHintLength === searchHints[searchHintIndex].length ? 1700 : 60);
}

let searchGlow;
function pulseSearch() {
  const halo = document.querySelector('.minimal-search-halo');
  if (!halo || !M || calm()) return;
  searchGlow?.stop();
  searchGlow = M.animate(halo, {
    opacity: [0, .85, 0],
    scale: [.98, 1.02, 1.045],
    backgroundPosition: ['0% 50%', '52% 50%', '100% 50%']
  }, { duration: .72, ease: [.22, 1, .36, 1] });
}

let nativeSearchRevision = 0;
async function refreshNativeSearch() {
  const revision = ++nativeSearchRevision;
  try {
    const reply = await chrome.runtime.sendMessage({ type: 'native-lesson-search', action: 'read' });
    if (!reply || revision !== nativeSearchRevision) return;
    F.nativeSearchTab = reply.tabId;
    const old = F.research;
    F.research = reply.search;
    if (S.tab === 'feed' && JSON.stringify(old) !== JSON.stringify(F.research)) {
      F.stack = '';
      F.renamingStack = false;
      render();
      if (F.research?.results?.length) animateResultCards();
    }
  } catch { /* The extension may be reloading. */ }
}

function researchStatus(job) {
  if (!job) return '';
  if (job.pending) return `Checking transcripts for “${esc(job.query)}”…`;
  return esc(job.error || (job.results?.length ? `Checked ${job.checked} ${job.checked === 1 ? 'video' : 'videos'} for “${job.query}”.` :
    `No transcript-verified lesson found for “${job.query}”. Try a more specific topic.`));
}

function nativeResearchView() {
  const job = F.research;
  return `<section class="native-search-output" aria-label="Retain AI results">
    ${minimalHome ? '<button class="btn" data-act="clearNativeSearch">Back to stacks</button>' : ''}
    <p class="small" role="status">${researchStatus(job) || 'Starting the transcript search…'}</p>
    ${job?.results?.length ? researchResults(job.results) : ''}</section>`;
}

function animateResultCards() {
  const cards = [...document.querySelectorAll('#feed-research .feed-card')];
  if (M && !calm() && cards.length) M.animate(cards, { opacity: [0, 1], y: [10, 0] }, { ...SPRING, delay: M.stagger(.045) });
}

function researchView(minimal = false) {
  const job = F.research;
  const field = `<input id="lessonResearch" name="query" type="search" maxlength="120" required placeholder="${searchHints[0]}" value="${esc(F.query)}">`;
  const search = minimal ? `<section class="minimal-research"><form class="minimal-search" data-feed-form="research" role="search">
    <label class="visually-hidden" for="lessonResearch">What do you want to learn?</label><span class="minimal-search-halo" aria-hidden="true"></span>
    ${field}<button class="minimal-search-submit" type="submit" aria-label="Search lessons"><span class="search-icon" aria-hidden="true"></span></button>
    </form>` :
    `<section class="feed-research"><form data-feed-form="research"><label for="lessonResearch">What do you want to learn?</label>
    <div class="feed-search-field">${field}<button class="btn pri" type="submit">Search lessons</button></div></form>`;
  const status = researchStatus(job);
  return search + (status ? `<p class="small feed-search-status" role="status">${status}</p>` : '') + '</section>' +
    (job?.results?.length ? researchResults(job.results) : '');
}

async function searchLessons(value) {
  const query = value.trim();
  if (!query) return;
  F.query = query;
  const job = F.research = { query, pending: true };
  render();
  $('#lessonResearch')?.focus();
  pulseSearch();
  try {
    const reply = await chrome.runtime.sendMessage({ type: 'research-lesson', query });
    if (reply?.error || !reply?.results) throw new Error(reply?.error || 'Search was interrupted. Try again.');
    Object.assign(job, reply);
  } catch (e) {
    job.error = e.message;
  } finally {
    job.pending = false;
    if (F.research === job && S.tab === 'feed') {
      render();
      animateResultCards();
    }
  }
}

function changeSavedLesson(id, action) {
  return run(action === 'remove' ? 'Removing saved lesson…' : 'Checking transcript…', async () => {
    const reply = await chrome.runtime.sendMessage({ type: 'saved-lesson', action, id });
    if (!reply?.ok) throw new Error(reply?.error || 'Could not update the saved lesson.');
    await loadFeed();
  });
}

async function copyFeedTranscript({ id }, button) {
  button.disabled = true;
  button.textContent = 'Preparing transcript…';
  const msg = $('#msg');
  try {
    const reply = await chrome.runtime.sendMessage({ type: 'copy-feed-transcript', id });
    if (!reply?.text) throw new Error(reply?.error || 'The transcript is unavailable.');
    await navigator.clipboard.writeText(reply.text);
    button.textContent = 'Copied';
    msg.className = 'busy';
    msg.textContent = 'Full transcript copied.';
  } catch (e) {
    button.textContent = 'Copy transcript';
    msg.className = 'err';
    msg.textContent = e.message;
  } finally {
    button.disabled = false;
  }
}

function stackKey(value) {
  return String(value || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}+#]+/gu, ' ').trim();
}

const stackGenreAliases = [
  ['AI automation', /\b(ai automat(?:ion|ions|e)|n8n|zapier|make\.com|workflow automation)\b/i],
  ['Photo editing', /\b(photo edit(?:ing)?|lightroom|capture one)\b/i],
  ['Filmmaking', /\b(camera (?:angles?|settings?|shots?|lenses?)|michael bay|shot composition)\b/i],
  ['Creative thinking', /\b(creative ideas|idea generation|brainstorm(?:ing)?)\b/i]
];

function stackGenre(value) {
  return stackGenreAliases.find(([, pattern]) => pattern.test(value))?.[0] || rtContext.infer(value);
}

function lessonStacks(data) {
  const topics = data.interests.filter(item => item.state !== 'muted').map(({ label, state }) => ({ label, key: stackKey(label), state }))
    .filter(topic => topic.key).sort((a, b) => b.key.length - a.key.length);
  const lessons = new Map();
  for (const video of [...data.resume, ...data.chapters, ...data.saved, ...data.suggestions]) {
    const existing = lessons.get(video.id);
    if (existing) {
      existing.kinds.add(video.type);
      existing.video = { ...video, ...existing.video, topic: existing.video.topic || video.topic };
    } else {
      lessons.set(video.id, { video, kinds: new Set([video.type]) });
    }
  }
  const groups = new Map();
  for (const { video, kinds } of lessons.values()) {
    const title = ' ' + stackKey(video.title) + ' ';
    const topic = String(video.topic || '').split(/[([]/)[0].trim();
    const keyFromTopic = stackKey(topic);
    const explicit = topics.find(item => item.state === 'pinned' && item.key === keyFromTopic);
    const matched = topics.find(item => title.includes(' ' + item.key + ' '));
    const classified = video.type === 'suggestion' ? stackGenre(topic) || topic : stackGenre(video.title);
    const subject = video.track || explicit?.label || classified || stackGenre(topic) ||
      (matched && (stackGenre(matched.label) || matched.label)) || topic;
    const key = stackKey(subject) || 'video:' + video.id;
    const label = Object.hasOwn(F.stackNames, key) ? F.stackNames[key] : subject || video.title;
    const group = groups.get(key) || { key, label, videos: [], kinds: new Set() };
    group.videos.push(kinds.has('saved') ? { ...video, savedToStack: true } : video);
    for (const kind of kinds) group.kinds.add(kind);
    groups.set(key, group);
  }
  return [...groups.values()];
}

const stackFilters = [
  { id: 'all', label: 'All topics' },
  { id: 'continue', label: 'Continue', kinds: ['resume', 'chapter'], empty: 'Lessons you start watching and upcoming chapters appear here.' },
  { id: 'saved', label: 'Saved', kinds: ['saved'], empty: 'Save a video below its YouTube title to add it to a stack.' },
  { id: 'discover', label: 'Discover', kinds: ['suggestion'], empty: 'Search for a topic to find lessons for a new stack.' }
];

function stackCount(group) {
  return group.videos.length + (group.videos.length === 1 ? ' lesson' : ' lessons');
}

function stackCover(group) {
  const video = group.videos[0];
  const resume = video.type === 'resume' || video.time > 0;
  return `<article class="topic-stack${group.videos.length > 1 ? ' has-layers' : ''}">
    <button class="stack-cover" data-act="openStack" data-key="${esc(group.key)}" aria-label="Open ${esc(group.label)}, ${stackCount(group)}">
      <span class="stack-poster"><img src="https://i.ytimg.com/vi/${video.id}/mqdefault.jpg" alt="" loading="lazy">${resume ? `<span class="feed-track"><i style="width:${video.progress || 0}%"></i></span>` : ''}</span>
      <span class="stack-cover-text"><span class="stack-topic"><strong>${esc(group.label)}</strong><span class="small">${stackCount(group)}</span></span>
        ${video.title !== group.label ? `<span class="stack-title">${esc(video.title)}</span>` : ''}</span>
    </button>
    <button class="btn stack-play" data-act="watchFeed" data-id="${video.id}" data-time="${video.time || 0}" data-playlist="${esc(video.playlist)}">${resume ? 'Resume at ' + clock(video.time) : 'Watch lesson'}</button>
  </article>`;
}

function stackOverview(groups, data) {
  const filter = (!minimalHome && stackFilters.find(item => item.id === F.stackFilter)) || stackFilters[0];
  const visible = groups.filter(group => !filter.kinds || filter.kinds.some(kind => group.kinds.has(kind)));
  const limit = F.stackLimit || (compactPanel ? 6 : 12);
  const filters = `<div class="compact-feed-filters stack-filters" role="group" aria-label="Filter topic stacks">${stackFilters.map(item =>
    `<button type="button" data-act="filterStacks" data-section="${item.id}" aria-pressed="${item === filter}">${item.label}</button>`).join('')}</div>`;
  const controls = compactPanel && filter.id === 'discover'
    ? `<div class="compact-interests"><button class="btn" data-act="feedProfile" aria-expanded="${F.profile}">${F.profile ? 'Close interests' : 'Edit interests'}</button>${F.profile ? interestView(data) : ''}</div>` : '';
  const busy = data.checking || data.searching;
  const empty = busy ? 'Checking transcripts for more lessons…' : filter.empty || 'Search for a topic or save a lesson to start a stack.';
  return (minimalHome ? '' : filters + controls) +
    (visible.length ? `<section class="topic-stacks" aria-label="Topic stacks">${visible.slice(0, limit).map(stackCover).join('')}</section>` :
      minimalHome ? '' : `<p class="small compact-empty" role="status">${empty}</p>`) +
    (visible.length > limit ? '<div><button class="btn" data-act="moreStacks">Show more topics</button></div>' : '') +
    (!minimalHome && !busy && data.more && (filter.id === 'all' || filter.id === 'discover') ? '<div class="feed-bottom"><button class="btn" data-act="expandFeed">Find more lessons</button></div>' : '');
}

function stackDetail(group) {
  const rename = F.renamingStack ? `<form class="stack-rename" data-feed-form="stack-name"><label for="stackName">Stack name</label>
    <div class="row"><input type="text" id="stackName" name="stackName" maxlength="64" required value="${esc(F.stackNameDraft)}">
    <button class="btn pri" type="submit">Save name</button><button class="btn" type="button" data-act="cancelStackRename">Cancel</button></div></form>` : '';
  return `<div class="stack-details">
    <button class="btn stack-back" data-act="backFromStack">All topic stacks</button>
    <header class="stack-detail-heading"><div><h1 id="stackTitle" tabindex="-1">${esc(group.label)}</h1><p class="small">${stackCount(group)}</p></div>
    ${F.renamingStack ? '' : '<button class="btn" data-act="renameStack">Rename</button>'}</header>${rename}
    <section class="stack-lessons" aria-labelledby="stackTitle">${group.videos.map((video, index) => feedCard(video, index === 0, true)).join('')}</section>
  </div>`;
}

async function saveStackName(value) {
  const name = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').slice(0, 64) : '';
  const key = F.stack;
  if (!name || !key) return;
  await run('Saving stack name…', async () => {
    const reply = await chrome.runtime.sendMessage({ type: 'rename-feed-stack', key, name });
    if (!reply?.names) throw new Error(reply?.error || 'Could not save the stack name.');
    F.stackNames = reply.names;
    F.renamingStack = false;
  });
  $('#stackTitle')?.focus({ preventScroll: true });
}

function viewCompactFeed() {
  const youtube = Q.has('watch') || F.context?.host === 'youtube.com';
  const search = youtube && !S.settings.focus_on ? '' :
    `<button class="btn" data-act="compactSearch">${F.compactSearch ? 'Back to feed' : 'Search lessons'}</button>`;
  const heading = `<header class="compact-feed-heading"><h1>Learning feed</h1>${search}</header>`;
  if (F.compactSearch) return heading + researchView(true);
  const data = F.data;
  if (!data) return heading + `<p class="small" role="status">${esc(F.error || 'Loading lessons…')}</p>`;
  if (data.welcome?.needed) return heading + welcomeView();
  const groups = lessonStacks(data);
  const selected = groups.find(group => group.key === F.stack);
  return selected ? stackDetail(selected) : heading + stackOverview(groups, data);
}

function viewFeed() {
  if (nativeYouTubeSearch && (Q.has('search') || F.research)) return nativeResearchView();
  if (Q.has('search')) return researchView(true);
  if (compactPanel) return viewCompactFeed();
  const data = F.data;
  const groups = data ? lessonStacks(data) : [];
  const selected = groups.find(group => group.key === F.stack);
  if (selected) return stackDetail(selected);
  if (minimalHome) return (nativeYouTubeSearch ? '' : researchView(true)) +
    (data && !F.research ? stackOverview(groups, data) : '');
  if (!data) return researchView();
  if (data.welcome?.needed) return researchView() + welcomeView();
  return researchView() + stackOverview(groups, data);
}

function animateStackOverview() {
  const covers = [...document.querySelectorAll('.topic-stacks .topic-stack')].slice(0, 12);
  if (M && !calm() && covers.length) M.animate(covers, { opacity: [0, 1], y: [8, 0], scale: [.985, 1] },
    { ...SPRING, duration: .38, delay: M.stagger(.027) });
}

function animateOpenedStack() {
  const heading = document.querySelector('.stack-detail-heading');
  const lessons = [...document.querySelectorAll('.stack-lessons .feed-card')].slice(0, 12);
  if (!M || calm() || !heading || !lessons.length) return;
  M.animate(heading, { opacity: [0, 1], y: [12, 0] }, { ...SPRING, duration: .32 });
  M.animate(lessons, { opacity: [0, 1], y: [18, 0], scale: [.98, 1] },
    { ...SPRING, duration: .43, delay: M.stagger(.04, { startDelay: .05 }) });
}

function watchFeed({ id, time, playlist }) {
  if (!/^[\w-]{11}$/.test(id)) return;
  return run('Opening lesson…', async () => {
    const url = new URL('https://www.youtube.com/watch');
    url.searchParams.set('v', id);
    if (Number(time) > 0) url.searchParams.set('t', Math.floor(Number(time)) + 's');
    if (/^[\w-]{4,80}$/.test(playlist || '')) url.searchParams.set('list', playlist);
    const tab = await currentPanelTab();
    if (tab && rtContext.site(tab.url).host === 'youtube.com') await chrome.tabs.update(tab.id, { url: url.href });
    else await chrome.tabs.create({ url: url.href });
    if (!Q.has('feed')) S.tab = 'now';
  });
}

function feedFeedback(payload) {
  return run('Updating your feed…', async () => {
    const reply = await chrome.runtime.sendMessage({ type: 'feed-feedback', ...payload });
    if (!reply?.ok) throw new Error(reply?.error || 'Could not update your interests.');
    if (payload.action === 'pin') F.draft = '';
    await loadFeed(true);
  });
}

const feedActions = {
  refreshFeed: () => loadFeed(true),
  compactSearch: async () => {
    if (Q.has('watch')) {
      window.parent.postMessage({ type: 'retain-focus-native-search' }, 'https://www.youtube.com');
      return;
    }
    const tab = await currentPanelTab();
    if (tab?.id && rtContext.site(tab.url).host === 'youtube.com') {
      chrome.tabs.sendMessage(tab.id, { type: 'retain-focus-native-search' }, { frameId: 0 }).catch(() => {});
      return;
    }
    F.compactSearch = !F.compactSearch;
    render();
    if (F.compactSearch) $('#lessonResearch')?.focus();
    else $('[data-act="compactSearch"]')?.focus();
  },
  clearNativeSearch: () => chrome.runtime.sendMessage({ type: 'native-lesson-search', action: 'clear' }).catch(() => {}),
  renameStack: () => {
    const stack = F.data && lessonStacks(F.data).find(group => group.key === F.stack);
    if (!stack) return;
    F.renamingStack = true;
    F.stackNameDraft = stack.label;
    render();
    const input = $('#stackName');
    input?.focus();
    input?.select();
  },
  cancelStackRename: () => {
    F.renamingStack = false;
    render();
    $('[data-act="renameStack"]')?.focus();
  },
  filterStacks: ({ section }) => {
    F.stackFilter = section;
    F.stackLimit = 0;
    render();
    $(`[data-act="filterStacks"][data-section="${section}"]`)?.focus();
  },
  moreStacks: () => { F.stackLimit = (F.stackLimit || (compactPanel ? 6 : 12)) + 12; render(); },
  openStack: ({ key }) => {
    F.stack = key;
    F.renamingStack = false;
    F.stackScroll = window.scrollY;
    render();
    window.scrollTo(0, 0);
    $('#stackTitle')?.focus({ preventScroll: true });
    animateOpenedStack();
  },
  backFromStack: () => {
    const key = F.stack;
    F.stack = '';
    F.renamingStack = false;
    render();
    window.scrollTo(0, F.stackScroll || 0);
    animateStackOverview();
    [...document.querySelectorAll('[data-act="openStack"]')].find(button => button.dataset.key === key)?.focus({ preventScroll: true });
  },
  copyFeedTranscript,
  retrySavedLesson: ({ id }) => changeSavedLesson(id, 'retry'),
  removeSavedLesson: ({ id }) => changeSavedLesson(id, 'remove'),
  expandFeed: () => loadFeed(true, true),
  toggleStarterTopic: ({ label }) => {
    F.starters = F.starters.includes(label) ? F.starters.filter(topic => topic !== label) : [...F.starters, label];
    render();
    [...document.querySelectorAll('[data-act="toggleStarterTopic"]')].find(button => button.dataset.label === label)?.focus();
  },
  dismissFeedWelcome: () => run('Saving…', async () => {
    const reply = await chrome.runtime.sendMessage({ type: 'feed-feedback', action: 'dismiss-welcome' });
    if (!reply?.ok) throw new Error('Could not save your choice.');
    S.tab = 'now';
  }),
  feedProfile: () => { F.profile = !F.profile; render(); if (F.profile) $('#feedTopic')?.focus(); },
  addFeedTopic: () => feedFeedback({ action: 'pin', label: F.draft }),
  pinFeedTopic: d => feedFeedback({ action: 'pin', label: d.label }),
  muteFeedTopic: d => feedFeedback({ action: 'mute', label: d.label }),
  unmuteFeedTopic: d => feedFeedback({ action: 'unmute', label: d.label }),
  resetFeedTopic: d => feedFeedback({ action: 'reset', label: d.label }),
  hideFeed: d => feedFeedback({ action: 'hide', id: d.id }),
  rejectFeedLesson: d => feedFeedback({ action: 'not-learning', id: d.id }),
  watchFeed,
  saveFeed: d => run('Saving to your Library…', async () => {
    const v = F.data?.suggestions.find(v => v.id === d.id);
    if (!v) return;
    const track = v.topic || 'Inbox';
    if (!S.tracks.includes(track)) { S.tracks.push(track); await set({ tracks: S.tracks }); }
    await addVideo(v.id, { title: v.title, channel: v.channel, dur: v.len, topic: v.topic }, track);
    await loadFeed();
  })
};

document.addEventListener('input', e => {
  if (e.target.id === 'lessonResearch') {
    F.query = e.target.value;
    if (minimalHome && !F.query && F.research) {
      F.research = null;
      render();
      animateStackOverview();
    }
  }
  if (e.target.id === 'stackName') F.stackNameDraft = e.target.value;
  if (e.target.id === 'feedTopic') F.draft = e.target.value;
  if (e.target.id === 'starterTopic') F.starterTopic = e.target.value;
  if (e.target.id === 'starterLink') F.starterLink = e.target.value;
});
document.addEventListener('submit', e => {
  const kind = e.target.dataset.feedForm;
  if (!kind) return;
  e.preventDefault();
  if (kind === 'stack-name') { saveStackName(new FormData(e.target).get('stackName')); return; }
  if (kind === 'research') { searchLessons(new FormData(e.target).get('query')); return; }
  if (kind === 'topics') finishWelcome({ action: 'start', topics: [...F.starters, F.starterTopic.trim()].filter(Boolean) }, 'Starting your learning feed…');
  else finishWelcome({ action: 'starter-lesson', id: starterVideoID(F.starterLink) }, 'Adding your lesson to the check queue…');
});
document.addEventListener('keydown', e => {
  if (e.target.id === 'feedTopic' && e.key === 'Enter') { e.preventDefault(); feedActions.addFeedTopic(); }
});

document.addEventListener('DOMContentLoaded', () => {
  if (nativeYouTubeSearch) refreshNativeSearch();
  get('feedStackNames').then(data => {
    F.stackNames = data.feedStackNames || {};
    if (S.tab === 'feed' && F.data && !F.renamingStack) render();
  }).catch(() => {});
  if (Q.has('embed')) return;
  chrome.runtime.sendMessage({ type: 'learning-feed', action: 'welcome' }).then(reply => {
    if (reply?.prompt && S.tab === 'now') feedEntry();
  }).catch(() => {});
});

document.addEventListener('focusin', event => {
  if (event.target.matches('.minimal-research #lessonResearch')) {
    refreshSearchHint();
    if (!F.restoringSearchFocus) pulseSearch();
  }
});
document.addEventListener('focusout', event => {
  if (event.target.matches('.minimal-research #lessonResearch')) queueMicrotask(refreshSearchHint);
});
document.addEventListener('pointerdown', event => {
  if (event.target === document.activeElement && event.target.matches('.minimal-research #lessonResearch')) pulseSearch();
});

matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', refreshSearchHint);

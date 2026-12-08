// Panel views for the learning feed and the activity in the current tab.
const F = { data: null, error: '', timer: null, visible: {}, profile: false, draft: '', starters: [], starterTopic: '', starterLink: '', audio: null, context: null, revision: 0 };
const visibleFeedState = data => data && JSON.stringify([data.resume, data.chapters, data.suggestions, data.interests, data.welcome, data.checking, data.searching, data.more, !!data.pending, !!data.explore.length]);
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
    const editing = document.activeElement?.matches('#feedTopic, .feed-welcome input');
    if (changed && ((S.tab === 'feed' && !editing) || (S.tab === 'now' && !S.now && F.context?.kind !== 'audio'))) render();
  } catch (e) { F.error = e.message; if (S.tab === 'feed') render(); }
}

function scheduleFeed(discover = false) {
  if ((S.tab !== 'feed' && (S.tab !== 'now' || S.now)) || F.timer) return;
  F.timer = setTimeout(() => { F.timer = null; loadFeed(discover); }, 500);
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  const interested = changes.learningProfile || changes.plans || changes.plan_active || changes.lib;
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
      if (request === contextRequest) await setNow(now);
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

function feedCard(v, primary = false) {
  const details = v.type === 'resume' ? `Resume at ${clock(v.time)} · ${v.progress}% covered` : [v.channel, v.len && dur(v.len)].filter(Boolean).join(' · ');
  const suggestionActions = v.type === 'suggestion' ? `<button class="btn" data-act="saveFeed" data-id="${v.id}">Save to Library</button><button class="btn" data-act="hideFeed" data-id="${v.id}">Hide</button>` : '';
  const animate = !F.seen?.has(v.id);
  (F.seen ||= new Set()).add(v.id);
  const proof = v.proof ? `<details class="feed-proof"><summary>Transcript checked</summary><p>${esc(v.proof.reason)}</p><div class="row">${v.proof.times.map(t => `<button class="btn" data-act="watchFeed" data-id="${v.id}" data-time="${t}">${clock(t)}</button>`).join('')}</div></details>` : '';
  return `<article class="feed-card${animate ? ' feed-arrival' : ''}${primary ? ' feed-primary' : ''}">
    <button class="feed-video" data-act="watchFeed" data-id="${v.id}" data-time="${v.time || 0}" data-playlist="${esc(v.playlist)}">
      <span class="feed-thumb"><img src="https://i.ytimg.com/vi/${v.id}/mq2.jpg" alt="" loading="lazy">${v.type === 'resume' ? `<span class="feed-track"><i style="width:${v.progress}%"></i></span>` : ''}</span>
      <span class="feed-video-text"><strong>${esc(v.title)}</strong>${details ? `<span class="small">${esc(details)}</span>` : ''}<span class="small feed-why">${esc(v.why)}</span>${primary ? `<span class="feed-cta">${v.type === 'resume' ? 'Resume lesson' : 'Start lesson'} →</span>` : ''}</span>
    </button>${proof}<div class="row feed-actions">${suggestionActions}<button class="btn" data-act="rejectFeedLesson" data-id="${v.id}" aria-label="Mark ${esc(v.title)} as not learning">Not learning</button></div></article>`;
}

function feedSection(section, title, items, first) {
  if (!items.length) return '';
  const page = Q.has('feed') ? (section === 'suggestions' ? 18 : 12) : 8;
  const limit = F.visible[section] || page;
  return `<section class="feed-section"><div class="row between"><h2>${title}</h2>${items.length > limit ? `<span class="small">${items.length} verified</span>` : ''}</div><div class="feed-grid">${items.slice(0, limit).map(v => feedCard(v, v === first)).join('')}</div>${items.length > limit ? `<button class="btn feed-more" data-act="moreFeedCards" data-section="${section}" data-limit="${limit + page}">Show ${Math.min(page, items.length - limit)} more</button>` : ''}</section>`;
}

function interestView(data) {
  const active = data.interests.filter(t => t.state !== 'muted').slice(0, 5);
  if (!F.profile) return active.length ? `<div class="feed-interests" aria-label="Current interests">${active.map(t => `<span>${esc(t.label)}</span>`).join('')}</div>` : '';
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

function viewFeed() {
  if (!F.data) return `<section class="card"><h1 class="title">Your learning feed</h1><p class="small">${esc(F.error || 'Finding your next lessons…')}</p>${F.error ? '<button class="btn" data-act="refreshFeed">Try again</button>' : ''}</section>`;
  const data = F.data;
  if (data.welcome?.needed) return welcomeView();
  const total = data.resume.length + data.chapters.length + data.suggestions.length;
  const first = data.resume[0] || data.chapters[0] || data.suggestions[0];
  const scanning = data.checking || data.searching;
  const count = total ? `${total} ${total === 1 ? 'lesson' : 'lessons'} ready to study` : '';
  const activity = data.checking ? (total ? 'Checking transcripts for more lessons…' : 'Checking your first lessons…') : data.searching ? 'Finding lessons for your interests…' : '';
  const status = [count, activity].filter(Boolean).join(' · ') || (data.pending ? 'More lessons are waiting to be checked.' : 'No transcript-verified lessons are ready.');
  return `<header class="feed-heading"><div class="row between"><h1>Your learning feed</h1><div class="row">${data.more && !scanning ? '<button class="btn" data-act="expandFeed">Find more lessons</button>' : ''}<button class="btn" aria-expanded="${F.profile}" data-act="feedProfile">${F.profile ? 'Close interests' : 'Edit interests'}</button></div></div><p class="small feed-status" role="status">${status}</p>${interestView(data)}</header>` +
    feedSection('resume', 'Pick up where you left off', data.resume, first) + feedSection('chapters', 'Next chapters', data.chapters, first) + feedSection('suggestions', 'What to learn next', data.suggestions, first) +
    (!total && !scanning ? `<section class="feed-welcome feed-welcome-retry"><p>${data.more ? 'Try another search or check a lesson you already have.' : 'Try another topic or add a video with captions.'}</p>${starterLinkForm()}</section>` : '');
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
  expandFeed: () => loadFeed(true, true),
  moreFeedCards: d => { F.visible[d.section] = Number(d.limit); render(); },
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
  if (e.target.id === 'feedTopic') F.draft = e.target.value;
  if (e.target.id === 'starterTopic') F.starterTopic = e.target.value;
  if (e.target.id === 'starterLink') F.starterLink = e.target.value;
});
document.addEventListener('submit', e => {
  const kind = e.target.dataset.feedForm;
  if (!kind) return;
  e.preventDefault();
  if (kind === 'topics') finishWelcome({ action: 'start', topics: [...F.starters, F.starterTopic.trim()].filter(Boolean) }, 'Starting your learning feed…');
  else finishWelcome({ action: 'starter-lesson', id: starterVideoID(F.starterLink) }, 'Adding your lesson to the check queue…');
});
document.addEventListener('keydown', e => {
  if (e.target.id === 'feedTopic' && e.key === 'Enter') { e.preventDefault(); feedActions.addFeedTopic(); }
});

document.addEventListener('DOMContentLoaded', () => {
  if (Q.has('embed')) return;
  chrome.runtime.sendMessage({ type: 'learning-feed', action: 'welcome' }).then(reply => {
    if (reply?.prompt && S.tab === 'now') feedEntry();
  }).catch(() => {});
});

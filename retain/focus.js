// The learning feed replaces YouTube Home when enabled. Study videos get a next step.
(() => {
  if (window !== window.top || location.hash === '#retain-verify') return;
  const SHORTS_CSS = `
ytd-reel-shelf-renderer, ytd-rich-shelf-renderer[is-shorts], ytm-shorts-lockup-view-model, ytm-shorts-lockup-view-model-v2, ytd-reel-item-renderer,
ytd-guide-entry-renderer:has(a[href^="/shorts"]), ytd-mini-guide-entry-renderer:has(a[href^="/shorts"]),
grid-shelf-view-model:has(ytm-shorts-lockup-view-model, ytm-shorts-lockup-view-model-v2),
ytd-rich-section-renderer:has(ytd-rich-shelf-renderer[is-shorts]), ytd-rich-section-renderer:has(ytm-shorts-lockup-view-model-v2), ytd-rich-section-renderer:has(ytm-shorts-lockup-view-model),
ytd-video-renderer:has(a[href^="/shorts/"]), ytd-rich-item-renderer:has(a[href^="/shorts/"]), yt-lockup-view-model:has(a[href^="/shorts/"]),
ytd-compact-video-renderer:has(a[href^="/shorts/"]), ytd-grid-video-renderer:has(a[href^="/shorts/"]),
yt-chip-cloud-chip-renderer:has(a[href^="/shorts"]) { display: none !important; }`;
  const FEED_CSS = `
html { --rt-bg: #f5f2ea; --rt-text: #1c1a16; --rt-sub: #5b574d; --rt-line: #ddd7c8; --rt-accent: #b8431f; }
html[dark] { --rt-bg: #161512; --rt-text: #efe9dc; --rt-sub: #bdb6a5; --rt-line: #2f2d27; --rt-accent: #e8794e; }
html.rt-study-home ytd-browse { visibility: hidden !important; }
#retain-home.rt-wait { opacity: 0; pointer-events: none; }
#retain-home { position: fixed; z-index: 2020; inset: var(--rt-home-top, 56px) 0 0 var(--rt-home-left, 0px); width: calc(100% - var(--rt-home-left, 0px)); height: calc(100% - var(--rt-home-top, 56px)); border: 0; background: var(--rt-bg); }
#retain-lesson-search { position: fixed; z-index: 2035; inset: 74px 24px auto auto; margin: 0; width: min(680px, calc(100vw - 48px)); height: min(720px, calc(100dvh - 94px)); padding: 0; border: 1px solid var(--rt-line); border-radius: 20px; background: var(--rt-bg); color: var(--rt-text); box-shadow: 0 18px 70px #0006; overflow: hidden; }
#retain-lesson-search::backdrop { background: #0007; }
#retain-lesson-search iframe { width: 100%; height: 100%; display: block; border: 0; }
#retain-close-search { position: absolute; z-index: 1; top: 14px; right: 16px; background: var(--rt-bg); color: var(--rt-text); border: 1px solid var(--rt-line); border-radius: 999px; padding: 6px 12px; font: 500 13px system-ui, sans-serif; cursor: pointer; }
html.rt-study-home { overflow: hidden; }
@media (max-width: 600px) { #retain-lesson-search { inset-inline: 8px; width: auto; } }
#retain-next { padding: 15px 16px; margin-bottom: 16px; border: 1px solid var(--rt-line); border-radius: 12px; background: var(--rt-bg); color: var(--rt-text); font: 14px/1.45 system-ui, sans-serif; }
#retain-next h2 { margin: 0 0 8px; font: 600 19px/1.2 Georgia, serif; }
#retain-next a { display: block; color: var(--rt-text); text-decoration: none; }
#retain-next a:hover strong { color: var(--rt-accent); text-decoration: underline; }
#retain-next small { display: block; margin-top: 3px; color: var(--rt-sub); }
#retain-next .rt-ready { display: block; margin-top: 10px; color: var(--rt-accent); }
#retain-focus-btn { display: inline-flex; align-items: center; min-height: 36px; padding: 0 13px; margin-right: 8px; border: 1px solid var(--rt-line); border-radius: 18px; cursor: pointer; white-space: nowrap; font: 500 13px system-ui, sans-serif; color: var(--rt-text); background: var(--rt-bg); }
#retain-focus-btn[aria-pressed="true"] { border-color: var(--rt-accent); }
#retain-focus-btn.rt-floating { position: fixed; z-index: 2147483000; bottom: 16px; left: 16px; }
html.rt-fs #retain-focus-btn.rt-floating { display: none; }
#retain-welcome { position: fixed; z-index: 2021; right: 24px; bottom: 24px; width: min(355px, calc(100vw - 48px)); box-sizing: border-box; padding: 18px 20px; border: 1px solid var(--rt-line); border-radius: 14px; background: var(--rt-bg); color: var(--rt-text); box-shadow: 0 12px 34px #0003; font: 14px/1.45 system-ui, sans-serif; }
#retain-welcome h2 { margin: 0; color: inherit; font: 600 20px/1.15 Georgia, serif; }
#retain-welcome p { margin: 9px 0 14px; color: var(--rt-sub); }
#retain-welcome button { font: 600 13px system-ui, sans-serif; padding: 8px 11px; border-radius: 18px; border: 1px solid var(--rt-line); background: var(--rt-bg); color: var(--rt-text); cursor: pointer; }
#retain-welcome button:first-child { background: var(--rt-text); color: var(--rt-bg); }
#retain-welcome button + button { margin-left: 4px; }
html.rt-fs #retain-welcome { display: none; }
#retain-ai-search { display: inline-grid; place-items: center; flex: 0 0 42px; width: 42px; height: 40px; margin-inline-start: 6px; padding: 0; border: 1px solid var(--yt-spec-10-percent-layer, var(--rt-line)); border-radius: 999px; background: var(--yt-spec-badge-chip-background, var(--rt-bg)); color: var(--yt-spec-text-primary, var(--rt-text)); cursor: pointer; }
#retain-ai-search:hover { background: var(--yt-spec-button-chip-background-hover, var(--rt-line)); }
#retain-ai-search:focus-visible { outline: 2px solid #5d95ff; outline-offset: 2px; }
#retain-ai-search svg { width: 20px; height: 20px; overflow: visible; }
.retain-native-search { position: relative; }
.retain-native-search.retain-ai-search-busy::after {
  content: ''; pointer-events: none; position: absolute; inset: -2px; padding: 2px;
  border-radius: 999px; opacity: .9;
  background: linear-gradient(106deg, transparent 12%, #5b91ff 35%, #e8ecff 48%, #ffbd60 62%, transparent 82%);
  background-size: 300% 100%;
  background-position: 0 50%;
  mask: linear-gradient(black 0 0) content-box, linear-gradient(black 0 0);
  mask-composite: exclude;
}
#retain-focus-transition { position: fixed; inset: 0; z-index: 2147483646; pointer-events: none; overflow: hidden; }
.rt-focus-sweep { position: absolute; inset: -12%; opacity: 0; background: linear-gradient(112deg, transparent 26%, #438aff45 42%, #bdc8ff34 48%, #ffbc6742 55%, transparent 71%); animation: retain-focus-sweep 650ms cubic-bezier(.26,.7,.25,1) both; }
.rt-focus-indicator { position: absolute; inset: 50% auto auto 50%; display: flex; align-items: center; gap: 8px; padding: 8px 13px; border-radius: 999px; border: 1px solid #ffffff30; background: #181923ec; color: #fff; font: 580 13px system-ui, sans-serif; white-space: nowrap; animation: retain-focus-indicator 650ms ease-out both; }
.rt-focus-indicator::before { content: ''; width: 8px; height: 8px; border-radius: 50%; background: linear-gradient(115deg, #5b91ff, #ffbd60); }
@media (prefers-reduced-motion: no-preference) {
  .retain-native-search.retain-ai-search-busy::after { animation: retain-search-sweep 1.3s linear infinite; }
  #retain-ai-search[aria-busy="true"] svg { animation: retain-search-icon 1.3s ease-in-out infinite; }
}
@keyframes retain-search-sweep { to { background-position: 100% 50%; } }
@keyframes retain-search-icon { 0%, 100% { color: #669aff; transform: scale(.96); } 52% { color: #ffbd60; transform: scale(1.12); } }
@media (prefers-reduced-motion: no-preference) {
  #retain-home.rt-enter { animation: retain-feed-in 480ms cubic-bezier(.22,.8,.25,1) both; }
  html.rt-enter-back :is(ytd-page-manager, #page-manager) { animation: retain-feed-back 480ms cubic-bezier(.22,.8,.25,1) both; }
}
@keyframes retain-feed-in { from { opacity: 0; transform: translateX(-7%); } to { opacity: 1; transform: none; } }
@keyframes retain-feed-back { from { opacity: 0; transform: translateX(7%); } to { opacity: 1; transform: none; } }
#retain-focus-transition.is-exit :is(.rt-focus-sweep,.rt-focus-indicator) { animation-direction: reverse; }
@keyframes retain-focus-sweep { 0% { opacity: 0; transform: translateX(-45%); } 24% { opacity: 1; } 68% { opacity: .85; } 100% { opacity: 0; transform: translateX(45%); } }
@keyframes retain-focus-indicator { 0% { opacity: 0; transform: translate(-50%, -44%) scale(.94); } 26%, 66% { opacity: 1; transform: translate(-50%, -50%) scale(1); } 100% { opacity: 0; transform: translate(-50%, -54%) scale(.98); } }
`;
  const style = document.createElement('style');
  style.id = 'retain-focus-css';
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let settings = {}, sidebarHidden = false, requested = '', next = null, loading = false, finished = false;
  let sequence = 0, lastLayout = '', mountedChapter = null;
  let welcomePrompt = false, welcomeRequest = 0;
  const extensionOrigin = 'chrome-extension://' + chrome.runtime.id;
  let lessonDialog;
  let lessonFrame;
  let searchTrigger;
  let searchPage;
  const watchId = () => location.pathname === '/watch' ? new URLSearchParams(location.search).get('v') : null;

  let searchHost, searchInput, aiButton;
  let activeSearch = null;
  let hintTimer;
  let hintState;
  const hintPrompts = ['What do you want to learn?', 'Learn Git and GitHub', 'Color grade in DaVinci Resolve'];
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const sendNative = (action, query) => chrome.runtime.sendMessage({ type: 'native-lesson-search', action, query });

  // The sweep is unchanged. The feed is loaded out of sight at the start and revealed while the sweep
  // is crossing the screen, so both finish together (sweep 650 ms, feed 480 ms starting at REVEAL_MS).
  const REVEAL_MS = 190;
  let holdUntil = 0, enterDirection = '', lastTransition = { at: -Infinity, enabled: null };
  function showFocusTransition(enabled) {
    const now = performance.now();
    if (lastTransition.enabled === enabled && now - lastTransition.at < 1200) return;
    lastTransition = { at: now, enabled };
    if (!document.body || reducedMotion.matches) return;
    holdUntil = now + REVEAL_MS;
    enterDirection = enabled ? 'in' : 'back';
    if (enabled && location.pathname === '/') preloadHome();
    setTimeout(() => apply(true), REVEAL_MS + 20);
    document.getElementById('retain-focus-transition')?.remove();
    const overlay = document.createElement('div');
    overlay.id = 'retain-focus-transition';
    overlay.classList.toggle('is-exit', !enabled);
    overlay.setAttribute('aria-hidden', 'true');
    const sweep = document.createElement('span');
    sweep.className = 'rt-focus-sweep';
    const indicator = document.createElement('span');
    indicator.className = 'rt-focus-indicator';
    indicator.textContent = enabled ? 'Focus mode on' : 'Focus mode off';
    overlay.append(sweep, indicator);
    document.body.append(overlay);
    setTimeout(() => overlay.remove(), 690);
  }

  function nativeHint(input) {
    if (hintState?.input === input) return;
    clearTimeout(hintTimer);
    if (hintState) {
      const { input: old, original, added } = hintState;
      if (old.getAttribute('placeholder') === added) {
        if (original == null) old.removeAttribute('placeholder');
        else old.setAttribute('placeholder', original);
      }
    }
    hintState = input ? { input, original: input.getAttribute('placeholder'), added: undefined } : null;
    if (!input) return;
    let index = 0, length = hintPrompts[0].length, backwards = true;
    const paint = value => {
      if (!hintState || hintState.input !== input || input.getAttribute('placeholder') === value) return;
      if (value == null) input.removeAttribute('placeholder');
      else input.setAttribute('placeholder', value);
      hintState.added = value;
    };
    const next = () => {
      if (!input.isConnected || hintState?.input !== input || !chrome.runtime.id) return;
      if (input.value || document.activeElement === input || reducedMotion.matches) {
        paint(hintState.original);
        hintTimer = setTimeout(next, 300);
        return;
      }
      const prompt = hintPrompts[index];
      length += backwards ? -1 : 1;
      paint(prompt.slice(0, length) || '▏');
      let wait = backwards ? 25 : 48;
      if (length === 0) {
        index = (index + 1) % hintPrompts.length;
        backwards = false;
        wait = 180;
      } else if (length === prompt.length) {
        backwards = true;
        wait = 1800;
      }
      hintTimer = setTimeout(next, wait);
    };
    if (!input.value && document.activeElement !== input && !reducedMotion.matches) paint(hintPrompts[0]);
    hintTimer = setTimeout(next, 1700);
  }

  function setSearchBusy(busy) {
    searchHost?.classList.toggle('retain-ai-search-busy', busy);
    if (aiButton && aiButton.getAttribute('aria-busy') !== String(busy)) aiButton.setAttribute('aria-busy', String(busy));
  }

  function finishSearch() {
    activeSearch = null;
    setSearchBusy(false);
  }

  async function submitNativeSearch(event) {
    if (!event.isTrusted) return;
    event.stopPropagation();
    const query = searchInput?.value.trim().slice(0, 120);
    if (!query) { searchInput?.focus(); return; }
    if (activeSearch?.query === query) return;
    const request = { query };
    activeSearch = request;
    searchPage = location.href;
    setSearchBusy(true);
    try {
      const response = sendNative('start', query);
      if (!document.getElementById('retain-home')) openLessonSearch(event.currentTarget);
      await response;
    } catch { /* Reloads can invalidate the extension while the search is running. */ }
    finally { if (activeSearch === request) finishSearch(); }
  }

  function renderNativeSearch() {
    const field = settings.focus_on && document.querySelector(
      'ytd-masthead input.ytSearchboxComponentInput, ytd-masthead input#search, ytd-masthead input[name="search_query"], ytd-masthead input[role="combobox"]');
    const host = field && (field.closest('yt-searchbox, ytd-searchbox') || field.closest('form'));
    const normal = host && host.querySelector(
      'button.ytSearchboxComponentSearchButton, #search-icon-legacy, button[type="submit"], button[aria-label="Search"]');
    if (searchInput !== field) {
      searchInput = field || null;
      nativeHint(searchInput);
    }
    if (searchHost !== host) {
      searchHost?.classList.remove('retain-native-search', 'retain-ai-search-busy');
      searchHost = host || null;
    }
    if (!normal) {
      aiButton?.remove();
      return;
    }
    if (!aiButton) {
      aiButton = document.createElement('button');
      aiButton.id = 'retain-ai-search';
      aiButton.type = 'button';
      aiButton.setAttribute('aria-label', 'Retain AI search');
      aiButton.title = 'Retain AI search';
      aiButton.innerHTML = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="9.5" cy="10.5" r="5.25" stroke="currentColor" stroke-width="1.6"/><path d="m13.5 14.5 5 5M18 2.5v6m-3-3h6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
      aiButton.addEventListener('click', submitNativeSearch);
    }
    if (normal.nextElementSibling !== aiButton) normal.after(aiButton);
    searchHost.classList.add('retain-native-search');
    setSearchBusy(Boolean(activeSearch));
  }

  function renderSwitch(root) {
    const slot = document.querySelector('ytd-masthead #end');
    if (!slot && !document.body) return;
    let button = document.getElementById('retain-focus-btn');
    if (!button) {
      button = document.createElement('button');
      button.id = 'retain-focus-btn';
      button.type = 'button';
      button.addEventListener('click', async e => {
        e.stopPropagation();
        const data = await chrome.storage.local.get('settings');
        settings = { ...data.settings, focus_on: !data.settings?.focus_on };
        showFocusTransition(settings.focus_on);
        await chrome.storage.local.set({ settings });
      });
    }
    const parent = slot || document.body || root;
    if (button.parentElement !== parent) parent.prepend(button);
    button.classList.toggle('rt-floating', !slot);
    const pressed = String(!!settings.focus_on);
    if (button.getAttribute('aria-pressed') !== pressed) button.setAttribute('aria-pressed', pressed);
    if (button.textContent !== 'Focus mode') button.textContent = 'Focus mode';
    const tooltip = settings.focus_on ? 'Turn off Focus mode' : 'Turn on Focus mode and use the Retain learning feed';
    if (button.title !== tooltip) button.title = tooltip;
  }

  function openLessonSearch(trigger) {
    if (!lessonDialog) {
      lessonDialog = document.createElement('dialog');
      lessonDialog.id = 'retain-lesson-search';
      lessonDialog.setAttribute('aria-label', 'Retain AI search results');
      const close = document.createElement('button');
      close.id = 'retain-close-search';
      close.type = 'button';
      close.textContent = 'Close';
      close.addEventListener('click', () => lessonDialog.close());
      lessonFrame = document.createElement('iframe');
      lessonFrame.title = 'Retain AI search results';
      lessonFrame.allow = 'clipboard-write';
      lessonDialog.append(close, lessonFrame);
      lessonDialog.addEventListener('keydown', event => {
        if (event.key === 'Escape') lessonDialog.close();
      });
      lessonDialog.addEventListener('close', () => searchTrigger?.focus({ preventScroll: true }));
      document.body.appendChild(lessonDialog);
    }
    searchTrigger = trigger;
    const theme = document.documentElement.hasAttribute('dark') ? 'dark' : 'light';
    const src = chrome.runtime.getURL('panel.html') + '?embed=1&feed=1&search=1&theme=' + theme;
    if (lessonFrame.src !== src) lessonFrame.src = src;
    if (!lessonDialog.open) lessonDialog.show();
  }

  window.addEventListener('message', event => {
    if (event.origin !== extensionOrigin) return;
    if (event.source === lessonFrame?.contentWindow && event.data?.type === 'retain-close-lesson-search' && lessonDialog.open) lessonDialog.close();
    const watchFrame = document.getElementById('retain-frame');
    if (event.source === watchFrame?.contentWindow && event.data?.type === 'retain-focus-native-search') searchInput?.focus();
  });

  document.addEventListener('input', event => {
    if (event.isTrusted && event.target === searchInput && !searchInput.value &&
        document.getElementById('retain-home')) {
      finishSearch();
      sendNative('clear').catch(() => {});
    }
  });

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id) return;
    if (message.type === 'retain-show-focus-transition') showFocusTransition(message.enabled === true);
    if (message.type === 'retain-focus-native-search' && searchInput) {
      searchInput.focus();
      respond({ ok: true });
    }
  });

  function makeHome(root) {
    const frame = document.createElement('iframe');
    frame.id = 'retain-home'; frame.title = 'Your Retain learning feed'; frame.allow = 'clipboard-write';
    frame.src = chrome.runtime.getURL('panel.html') + '?embed=1&feed=1&theme=' + (root.hasAttribute('dark') ? 'dark' : 'light');
    frame.addEventListener('load', () => { frame.dataset.ready = '1'; if (frame.classList.contains('rt-wait')) apply(true); });
    document.body.appendChild(frame);
    return frame;
  }
  function placeHome(frame) {
    const mini = document.querySelector('ytd-mini-guide-renderer')?.getBoundingClientRect();
    const page = document.querySelector('ytd-page-manager, #page-manager')?.getBoundingClientRect();
    const left = Math.max(0, page?.left || 0, mini?.width ? mini.right : 0);
    const top = document.querySelector('ytd-masthead')?.getBoundingClientRect().bottom || 56;
    frame.style.setProperty('--rt-home-left', Math.min(Math.round(left), Math.round(innerWidth * .3)) + 'px');
    frame.style.setProperty('--rt-home-top', Math.max(0, Math.round(top)) + 'px');
  }
  // Starts loading the feed invisibly so it is ready the moment the sweep reaches it.
  function preloadHome() {
    if (!document.body || document.getElementById('retain-home')) return;
    const frame = makeHome(document.documentElement);
    frame.classList.add('rt-wait');
    placeHome(frame);
  }

  function renderHome(root) {
    let frame = document.getElementById('retain-home');
    const show = settings.focus_on && location.pathname === '/' && document.body;
    if (show && frame?.classList.contains('rt-wait')) {
      // Still loading: leave YouTube's own feed in place until it is ready (but never wait long).
      if (!frame.dataset.ready && performance.now() < holdUntil + 700) return;
      frame.classList.remove('rt-wait');
      if (enterDirection === 'in') frame.classList.add('rt-enter');
      enterDirection = '';
    } else if (show && !frame) {
      frame = makeHome(root);
      if (enterDirection === 'in') frame.classList.add('rt-enter');
      enterDirection = '';
    } else if (!show && frame) frame.remove();
    root.classList.toggle('rt-study-home', !!show);
    if (!show && enterDirection === 'back' && performance.now() >= holdUntil) {
      enterDirection = '';
      if (location.pathname === '/') {
        root.classList.add('rt-enter-back');
        setTimeout(() => root.classList.remove('rt-enter-back'), 620);
      }
    }
    if (show) placeHome(frame);
  }

  function renderWelcome() {
    const existing = document.getElementById('retain-welcome');
    if (!welcomePrompt || settings.focus_on || location.pathname !== '/' || !document.body) { existing?.remove(); return; }
    if (existing) return;
    const card = document.createElement('section');
    card.id = 'retain-welcome';
    card.setAttribute('aria-label', 'Set up Retain');
    card.innerHTML = '<h2>What do you want to learn?</h2><p>Tell Retain what interests you and get a YouTube feed of transcript-checked lessons.</p><div><button type="button">Set up my feed</button><button type="button">Not now</button></div>';
    const [setup, dismiss] = card.querySelectorAll('button');
    setup.addEventListener('click', async () => {
      const data = await chrome.storage.local.get('settings');
      await chrome.storage.local.set({ settings: { ...data.settings, focus_on: true } });
    });
    dismiss.addEventListener('click', async () => {
      const reply = await chrome.runtime.sendMessage({ type: 'feed-feedback', action: 'dismiss-welcome' });
      if (reply?.ok) { welcomePrompt = false; renderWelcome(); }
    });
    document.body.appendChild(card);
  }

  async function refreshWelcome() {
    const attempt = ++welcomeRequest;
    try {
      const reply = await chrome.runtime.sendMessage({ type: 'learning-feed', action: 'welcome' });
      if (attempt === welcomeRequest) { welcomePrompt = reply?.prompt === true; renderWelcome(); }
    } catch { /* The extension can be reloading. */ }
  }

  function linkFor(v) {
    const params = new URLSearchParams({ v: v.id });
    if (v.time) params.set('t', Math.floor(v.time) + 's');
    if (v.playlist) params.set('list', v.playlist);
    return '/watch?' + params.toString();
  }

  function drawNext(host) {
    let el = document.getElementById('retain-next');
    if (!host) { el?.remove(); mountedChapter = null; return; }
    if (!el) { el = document.createElement('section'); el.id = 'retain-next'; }
    const key = JSON.stringify([next, finished, loading]);
    if (key !== mountedChapter || !el.isConnected) {
      el.innerHTML = '<h2>' + (finished ? 'Ready for your next lesson?' : 'Next learning step') + '</h2>' +
        (next ? `<a href="${esc(linkFor(next))}"><strong>${esc(next.title)}</strong><small>${esc(next.why)}</small><span class="rt-ready">Continue learning →</span></a>` :
          loading ? '<small>Finding your next step…</small>' : '<a href="/"><strong>Open your learning feed →</strong></a>');
      mountedChapter = key;
    }
    const panel = document.getElementById('retain-frame');
    if (panel && panel.parentElement === host) { if (panel.nextElementSibling !== el) panel.after(el); }
    else if (host.firstElementChild !== el) host.prepend(el);
  }

  function updateNext(id, host, force = false) {
    if (!host) {
      if (requested) { requested = ''; next = null; finished = false; loading = false; sequence++; }
      drawNext(null);
      return;
    }
    if (!force && requested === id) { drawNext(host); return; }
    if (requested !== id) { requested = id; next = null; finished = false; }
    loading = true;
    drawNext(host);
    const seq = ++sequence;
    chrome.runtime.sendMessage({ type: 'learning-feed', action: 'next', id }).then(reply => {
      if (seq === sequence) next = reply?.next || null;
    }).catch(() => {}).finally(() => {
      if (seq === sequence) {
        loading = false;
        if (requested === watchId() && settings.focus_on) drawNext(document.querySelector('#secondary-inner, #secondary'));
      }
    });
  }

  function apply(force = false) {
    const root = document.documentElement;
    if (!root || !chrome.runtime.id || performance.now() < holdUntil) return;
    const styleText = FEED_CSS + (settings.no_shorts !== false ? SHORTS_CSS : '');
    if (style.textContent !== styleText) style.textContent = styleText;
    if (!style.isConnected) root.appendChild(style);
    if (!settings.focus_on || (searchPage && location.href !== searchPage)) {
      if (lessonDialog?.open) lessonDialog.close();
      if (activeSearch) finishSearch();
      if (searchPage) sendNative('clear').catch(() => {});
      searchPage = '';
    }
    const path = location.pathname;
    if (settings.no_shorts !== false) {
      const short = /^\/shorts\/([\w-]{11})/.exec(path);
      if (short) { location.replace('/watch?v=' + short[1]); return; }
      document.querySelectorAll('yt-tab-shape, tp-yt-paper-tab').forEach(tab => {
        if (tab.textContent.trim() === 'Shorts') tab.style.setProperty('display', 'none', 'important');
      });
    }
    renderSwitch(root);
    renderNativeSearch();
    renderHome(root);
    renderWelcome();
    const id = watchId();
    const studying = id && root.dataset.retainMedia === id + ':learning';
    const host = !sidebarHidden && settings.focus_on && studying ? document.querySelector('#secondary-inner, #secondary') : null;
    updateNext(id, host, force === true);
    lastLayout = location.href;
  }

  chrome.storage.local.get('settings').then(r => { settings = r.settings || {}; apply(); refreshWelcome(); });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.settings) {
      const before = Boolean(changes.settings.oldValue?.focus_on);
      settings = changes.settings.newValue || {};
      if (before !== Boolean(settings.focus_on)) showFocusTransition(Boolean(settings.focus_on));
      apply();
    }
    const id = watchId(), w = changes['w:' + id];
    if (changes.lib || changes.plans || changes.learningProfile) refreshWelcome();
    if (changes.lib || changes.plans || changes.plan_active || changes.feedSearch || changes.feedProof || changes.learningProfile ||
        (w && w.oldValue?.nextChapter?.id !== w.newValue?.nextChapter?.id)) apply(true);
  });
  document.addEventListener('DOMContentLoaded', apply);
  document.addEventListener('fullscreenchange', () => document.documentElement.classList.toggle('rt-fs', !!document.fullscreenElement));
  window.addEventListener('yt-navigate-finish', apply);
  window.addEventListener('resize', () => renderHome(document.documentElement));
  document.addEventListener('ended', e => {
    if (e.target.tagName !== 'VIDEO' || !requested || requested !== watchId()) return;
    finished = true;
    apply(true);
    chrome.runtime.sendMessage({ type: 'learning-feed', discover: true }).catch(() => {});
  }, true);
  document.addEventListener('play', () => { if (finished) { finished = false; apply(); } }, true);
  chrome.storage.local.get('watchSidebarHidden').then(data => {
    sidebarHidden = Boolean(data.watchSidebarHidden);
    apply();
  }).catch(() => {});
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.watchSidebarHidden) {
      sidebarHidden = Boolean(changes.watchSidebarHidden.newValue);
      apply();
    }
  });
  const timer = setInterval(() => {
    if (!chrome.runtime.id) { clearInterval(timer); return; }
    if (location.href !== lastLayout) finished = false;
    apply();
  }, 1200);
})();

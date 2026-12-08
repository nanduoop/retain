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
#retain-home { position: fixed; z-index: 2020; inset: var(--rt-home-top, 56px) 0 0 var(--rt-home-left, 0px); width: calc(100% - var(--rt-home-left, 0px)); height: calc(100% - var(--rt-home-top, 56px)); border: 0; background: var(--rt-bg); }
#retain-lesson-search { position: fixed; inset: 74px 24px auto auto; margin: 0; width: min(680px, calc(100vw - 48px)); height: min(720px, calc(100dvh - 94px)); padding: 0; border: 1px solid var(--rt-line); border-radius: 20px; background: var(--rt-bg); color: var(--rt-text); box-shadow: 0 18px 70px #0006; overflow: hidden; }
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
#retain-search-btn, #retain-focus-btn { display: inline-flex; align-items: center; min-height: 36px; padding: 0 13px; margin-right: 8px; border: 1px solid var(--rt-line); border-radius: 18px; cursor: pointer; white-space: nowrap; font: 500 13px system-ui, sans-serif; color: var(--rt-text); background: var(--rt-bg); }
#retain-focus-btn[aria-pressed="true"] { border-color: var(--rt-accent); }
#retain-focus-btn.rt-floating { position: fixed; z-index: 2147483000; bottom: 16px; left: 16px; }
html.rt-fs #retain-focus-btn.rt-floating { display: none; }
#retain-welcome { position: fixed; z-index: 2021; right: 24px; bottom: 24px; width: min(355px, calc(100vw - 48px)); box-sizing: border-box; padding: 18px 20px; border: 1px solid var(--rt-line); border-radius: 14px; background: var(--rt-bg); color: var(--rt-text); box-shadow: 0 12px 34px #0003; font: 14px/1.45 system-ui, sans-serif; }
#retain-welcome h2 { margin: 0; color: inherit; font: 600 20px/1.15 Georgia, serif; }
#retain-welcome p { margin: 9px 0 14px; color: var(--rt-sub); }
#retain-welcome button { font: 600 13px system-ui, sans-serif; padding: 8px 11px; border-radius: 18px; border: 1px solid var(--rt-line); background: var(--rt-bg); color: var(--rt-text); cursor: pointer; }
#retain-welcome button:first-child { background: var(--rt-text); color: var(--rt-bg); }
#retain-welcome button + button { margin-left: 4px; }
@media (max-width: 800px) {
  #retain-search-btn { max-width: 128px; white-space: normal; line-height: 1.08; }
}
html.rt-fs #retain-welcome { display: none; }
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
        await chrome.storage.local.set({ settings });
        apply();
      });
    }
    let search = document.getElementById('retain-search-btn');
    if (slot && !search) {
      search = document.createElement('button');
      search.id = 'retain-search-btn';
      search.type = 'button';
      search.textContent = 'What do you want to learn?';
      search.setAttribute('aria-haspopup', 'dialog');
      search.addEventListener('click', () => openLessonSearch(search));
    }
    if (slot && search && search.parentElement !== slot) slot.prepend(search);
    const parent = slot || document.body || root;
    if (button.parentElement !== parent) parent.prepend(button);
    button.classList.toggle('rt-floating', !slot);
    const pressed = String(!!settings.focus_on);
    if (button.getAttribute('aria-pressed') !== pressed) button.setAttribute('aria-pressed', pressed);
    if (button.textContent !== 'Focus mode') button.textContent = 'Focus mode';
    const tooltip = settings.focus_on ? 'Turn off Focus mode' : 'Turn on Focus mode and use the Retain learning feed';
    if (button.title !== tooltip) button.title = tooltip;
  }

  function focusLessonSearch(frame) {
    frame.contentWindow?.focus();
    frame.contentWindow?.postMessage({ type: 'retain-focus-lesson-search' }, extensionOrigin);
  }

  function openLessonSearch(trigger) {
    const home = document.getElementById('retain-home');
    if (home) {
      focusLessonSearch(home);
      return;
    }
    if (!lessonDialog) {
      lessonDialog = document.createElement('dialog');
      lessonDialog.id = 'retain-lesson-search';
      lessonDialog.setAttribute('aria-label', 'Search for a lesson');
      const close = document.createElement('button');
      close.id = 'retain-close-search';
      close.type = 'button';
      close.textContent = 'Close';
      close.addEventListener('click', () => lessonDialog.close());
      lessonFrame = document.createElement('iframe');
      lessonFrame.title = 'Retain lesson search';
      lessonFrame.allow = 'clipboard-write';
      lessonFrame.addEventListener('load', () => { if (lessonDialog.open) focusLessonSearch(lessonFrame); });
      lessonDialog.append(close, lessonFrame);
      lessonDialog.addEventListener('click', event => {
        if (event.target === lessonDialog) lessonDialog.close();
      });
      lessonDialog.addEventListener('close', () => searchTrigger?.focus({ preventScroll: true }));
      document.body.appendChild(lessonDialog);
    }
    searchTrigger = trigger;
    searchPage = location.href;
    const theme = document.documentElement.hasAttribute('dark') ? 'dark' : 'light';
    const src = chrome.runtime.getURL('panel.html') + '?embed=1&feed=1&search=1&theme=' + theme;
    lessonDialog.showModal();
    if (lessonFrame.src === src) focusLessonSearch(lessonFrame);
    else lessonFrame.src = src;
  }

  window.addEventListener('message', event => {
    if (event.origin !== extensionOrigin) return;
    if (event.source === lessonFrame?.contentWindow && event.data?.type === 'retain-close-lesson-search' && lessonDialog.open) lessonDialog.close();
    const watchFrame = document.getElementById('retain-frame');
    if (event.source === watchFrame?.contentWindow && event.data?.type === 'retain-open-lesson-search') openLessonSearch(watchFrame);
  });

  function renderHome(root) {
    let frame = document.getElementById('retain-home');
    const show = settings.focus_on && location.pathname === '/' && document.body;
    if (show && !frame) {
      frame = document.createElement('iframe');
      frame.id = 'retain-home'; frame.title = 'Your Retain learning feed'; frame.allow = 'clipboard-write';
      frame.src = chrome.runtime.getURL('panel.html') + '?embed=1&feed=1&theme=' + (root.hasAttribute('dark') ? 'dark' : 'light');
      document.body.appendChild(frame);
    } else if (!show && frame) frame.remove();
    root.classList.toggle('rt-study-home', !!show);
    if (show) {
      const mini = document.querySelector('ytd-mini-guide-renderer')?.getBoundingClientRect();
      const page = document.querySelector('ytd-page-manager, #page-manager')?.getBoundingClientRect();
      const left = Math.max(0, page?.left || 0, mini?.width ? mini.right : 0);
      const top = document.querySelector('ytd-masthead')?.getBoundingClientRect().bottom || 56;
      frame.style.setProperty('--rt-home-left', Math.min(Math.round(left), Math.round(innerWidth * .3)) + 'px');
      frame.style.setProperty('--rt-home-top', Math.max(0, Math.round(top)) + 'px');
    }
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
    if (!root || !chrome.runtime.id) return;
    const styleText = FEED_CSS + (settings.no_shorts !== false ? SHORTS_CSS : '');
    if (style.textContent !== styleText) style.textContent = styleText;
    if (!style.isConnected) root.appendChild(style);
    if (lessonDialog?.open && location.href !== searchPage) lessonDialog.close();
    const path = location.pathname;
    if (settings.no_shorts !== false) {
      const short = /^\/shorts\/([\w-]{11})/.exec(path);
      if (short) { location.replace('/watch?v=' + short[1]); return; }
      document.querySelectorAll('yt-tab-shape, tp-yt-paper-tab').forEach(tab => {
        if (tab.textContent.trim() === 'Shorts') tab.style.setProperty('display', 'none', 'important');
      });
    }
    renderSwitch(root);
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
    if (changes.settings) { settings = changes.settings.newValue || {}; apply(); }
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

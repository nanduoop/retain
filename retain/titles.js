// Replaces clickbait video titles with plain ones. At first a quick rule-based clean-up (no emoji, no
// shouting) shows at once; titles the AI has rewritten from the video's real content replace it as they arrive.
// The original title stays available as the hover tooltip. Nothing is changed on the video's own file or in the library.
(() => {
  if (window !== window.top) return;
  const SEL = [
    'ytd-video-renderer a#video-title', 'ytd-compact-video-renderer #video-title', 'ytd-rich-grid-media #video-title',
    'ytd-grid-video-renderer #video-title', 'ytd-playlist-panel-video-renderer #video-title', 'a.ytLockupMetadataViewModelTitle',
    'ytd-watch-metadata h1 yt-formatted-string'
  ].join(',');
  const CARD = 'ytd-video-renderer, ytd-compact-video-renderer, ytd-rich-grid-media, ytd-grid-video-renderer, ytd-playlist-panel-video-renderer, yt-lockup-view-model';
  const VID = /[?&]v=([\w-]{11})/;
  let on = true, useAI = false, pt = {};
  const seen = new Set(), pending = new Set();
  let flushT = null, scanT = null;

  const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}\u{2B50}\u{2B06}\u{23E9}-\u{23FA}]/gu;
  const HYPE_LEAD = /^(you won'?t believe|this will blow your mind|omg|wow|stop|warning)[:,!\s-]+/i;
  const HYPE_TAG = /\s*[\[(](insane|shocking|gone wrong|must watch|viral|you won'?t believe|not clickbait|100% real)[^\])]*[\])]\s*/gi;
  function clean(orig) {
    let t = orig.replace(EMOJI, '').replace(HYPE_TAG, ' ').replace(/\s+/g, ' ').trim().replace(HYPE_LEAD, '').replace(/([!?])[!?]+/g, '$1').replace(/\s+/g, ' ').trim();
    const letters = t.replace(/[^A-Za-z]/g, '');
    if (letters.length > 8 && letters === letters.toUpperCase()) t = t.toLowerCase().replace(/(^|[.!?:]\s+)([a-z])/g, (_m, a, b) => a + b.toUpperCase()).replace(/\b(ai|api|html|css|sql|gpu|cpu|llm|ui|ux|js|aws|pdf|nasa|usa|uk)\b/g, w => w.toUpperCase()).replace(/\b(python|javascript|typescript|react|linux|github|youtube|chatgpt|openai|nvidia|google|microsoft|apple|docker|kubernetes|java|rust|swift|excel|photoshop)\b/g, w => w[0].toUpperCase() + w.slice(1));
    else t = t.replace(/\b[A-Z]{6,}\b/g, w => w[0] + w.slice(1).toLowerCase());
    t = t.replace(/\s*!+$/, '');
    t = t.charAt(0).toUpperCase() + t.slice(1);
    return t || orig;
  }

  const holder = el => el.matches('a.ytLockupMetadataViewModelTitle') ? (el.querySelector('span') || el) : (el.querySelector(':scope > yt-formatted-string') || el);
  function idOf(el) {
    if (el.closest('ytd-watch-metadata')) { const m = VID.exec(location.search); return m && m[1]; }
    const a = el.closest('a[href*="v="]') || (el.closest(CARD) || el).querySelector('a[href*="/watch?v="]');
    const m = a && VID.exec(a.getAttribute('href') || ''); return m && m[1];
  }

  function show(el) {
    const id = idOf(el); if (!id) return;
    const h = holder(el), now = h.textContent;
    // YouTube may have reused this element for another video, or re-rendered the title: re-read the original then.
    if (el.dataset.rtId !== id || (el.dataset.rtShown !== undefined && now !== el.dataset.rtShown)) {
      el.dataset.rtId = id; el.dataset.rtOrig = now.trim(); delete el.dataset.rtShown;
    }
    const orig = el.dataset.rtOrig, ai = pt[id], text = ai || clean(orig);
    el.dataset.rtState = ai ? 'ai' : useAI && text !== orig ? 'interim' : 'rules';
    if (h.textContent !== text) h.textContent = text;
    el.dataset.rtShown = h.textContent;
    if (text !== orig) el.setAttribute('title', 'Original title: ' + orig); else el.removeAttribute('title');
    if (!ai && useAI && text !== orig && !seen.has(id)) io.observe(el);
  }
  function revert(el) {
    if (el.dataset.rtOrig === undefined) return;
    holder(el).textContent = el.dataset.rtOrig; el.removeAttribute('title');
    delete el.dataset.rtShown; delete el.dataset.rtId; delete el.dataset.rtState; delete el.dataset.rtOrig;
  }

  // Only titles that scroll into view are sent to the AI, a few at a time.
  const io = new IntersectionObserver(es => {
    for (const e of es) if (e.isIntersecting) { io.unobserve(e.target); pending.add(e.target); }
    if (pending.size) { clearTimeout(flushT); flushT = setTimeout(ask, 500); }
  }, { rootMargin: '300px' });
  function ask() {
    if (!on || !useAI) { pending.clear(); return; }
    const items = []; const els = [...pending]; pending.clear();
    for (const el of els) {
      const id = el.dataset.rtId; if (!id || pt[id] || seen.has(id) || !el.isConnected) continue;
      seen.add(id);
      const card = el.closest(CARD), ch = card && card.querySelector('ytd-channel-name a, .yt-content-metadata-view-model__metadata-text, #channel-name a');
      items.push({ id, title: el.dataset.rtOrig, channel: ch ? ch.textContent.trim() : '' });
    }
    for (let i = 0; i < items.length; i += 12) {
      try { chrome.runtime.sendMessage({ type: 'titles', items: items.slice(i, i + 12) }, r => { if (chrome.runtime.lastError || !r) return; Object.assign(pt, r); scan(); }); } catch (e) {}
    }
  }

  function scan() {
    scanT = null;
    document.querySelectorAll(SEL).forEach(el => { try { on ? show(el) : revert(el); } catch (e) {} });
  }
  const later = () => { if (!scanT) scanT = setTimeout(scan, 250); };

  const css = document.createElement('style');
  css.textContent = '[data-rt-state="interim"]{opacity:.8}';
  (document.head || document.documentElement).appendChild(css);

  new MutationObserver(later).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
  setInterval(scan, 3000);

  try {
    chrome.storage.local.get(['settings', 'pt']).then(r => {
      const s = r.settings || {}; on = s.smart_titles !== false; useAI = Boolean(s.key && s.background_ai === true); pt = r.pt || {}; scan();
    });
    chrome.storage.onChanged.addListener(ch => {
      if (ch.settings) { const s = ch.settings.newValue || {}; on = s.smart_titles !== false; useAI = Boolean(s.key && s.background_ai === true); seen.clear(); scan(); }
      if (ch.pt) { pt = ch.pt.newValue || {}; scan(); }
    });
  } catch (e) {}
})();

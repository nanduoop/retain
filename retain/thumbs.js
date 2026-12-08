// Replaces every YouTube thumbnail with a frame YouTube makes from the video itself,
// instead of the picture the uploader chose (often clickbait).
// Regular videos: auto frame 2 (sd2, then hq2, then mq2). Shorts: oar2.
(() => {
  const RE = /\/vi(?:_webp)?\/([\w-]{11})\/([^/?#]+)/;
  // Only real thumbnail files. Chapter pictures (hqdefault_2933.jpg) and hover previews are left alone.
  const KIND = /^(?:default|mqdefault|hqdefault|sddefault|maxresdefault|hq720|oardefault|oar\d|hq\d|mq\d|sd\d|\d|frame0)\.(?:jpg|webp)$/;
  const SHORT = 'a[href*="/shorts/"], ytm-shorts-lockup-view-model, ytm-shorts-lockup-view-model-v2, ytd-reel-item-renderer';
  const IMG_SEL = 'img[src*="ytimg.com/vi"]', BG_SEL = '[style*="ytimg.com/vi"]', BASE = 'https://i.ytimg.com/vi/';
  let on = true;

  const plan = short => short ? ['oar2', 'hq2'] : ['sd2', 'hq2', 'mq2'];
  function parse(url) { const m = RE.exec(url || ''); return m && KIND.test(m[2]) ? { id: m[1], file: m[2] } : null; }

  function useImg(img, id, plans, i) {
    if (i >= plans.length) { img.dataset.rtSrc = ''; img.style.setProperty('visibility', 'hidden', 'important'); return; }
    const u = BASE + id + '/' + plans[i] + '.jpg';
    img.dataset.rtSrc = u; img.dataset.rtI = String(i); img.dataset.rtPlan = plans.join(',');
    img.removeAttribute('srcset');
    img.style.setProperty('object-fit', 'cover', 'important');   // crops the black bars off letterboxed frames
    img.style.removeProperty('visibility');
    img.src = u;
  }
  function fixImg(img) {
    const src = img.getAttribute('src') || '';
    if (!src || img.dataset.rtSrc === src) return;
    const p = parse(src); if (!p) return;
    img.dataset.rtOrig = src;
    useImg(img, p.id, plan(/^oar/.test(p.file) || !!img.closest(SHORT)), 0);
  }
  function fixBg(el) {
    const s = el.style && el.style.backgroundImage; if (!s) return;
    const m = /url\(["']?([^"')]+)["']?\)/.exec(s), p = m && parse(m[1]);
    if (!p || m[1] === BASE + p.id + '/hq2.jpg') return;
    el.dataset.rtBgOrig = s;
    el.style.setProperty('background-image', 'url("' + BASE + p.id + '/hq2.jpg")', 'important');
    el.style.setProperty('background-size', 'cover', 'important');
    el.style.setProperty('background-position', 'center', 'important');
  }
  function scan(root) {
    if (!on || !root || root.nodeType !== 1) return;
    if (root.matches(IMG_SEL)) fixImg(root);
    if (root.matches(BG_SEL)) fixBg(root);
    root.querySelectorAll(IMG_SEL).forEach(fixImg);
    root.querySelectorAll(BG_SEL).forEach(fixBg);
  }
  function restore() {
    document.querySelectorAll('img[data-rt-orig]').forEach(i => { i.src = i.dataset.rtOrig; i.style.removeProperty('object-fit'); i.style.removeProperty('visibility'); delete i.dataset.rtSrc; });
    document.querySelectorAll('[data-rt-bg-orig]').forEach(e => { e.style.backgroundImage = e.dataset.rtBgOrig; delete e.dataset.rtBgOrig; });
  }

  // A frame that does not exist comes back as an error or as a tiny grey picture: try the next one.
  function step(img, failed) {
    if (!img || img.tagName !== 'IMG' || !img.dataset.rtSrc || img.getAttribute('src') !== img.dataset.rtSrc) return;
    if (!failed && !(img.naturalWidth && img.naturalWidth < 200)) return;
    const p = parse(img.dataset.rtSrc); if (!p) return;
    useImg(img, p.id, (img.dataset.rtPlan || '').split(','), Number(img.dataset.rtI) + 1);
  }
  document.addEventListener('error', e => step(e.target, true), true);
  document.addEventListener('load', e => step(e.target, false), true);

  new MutationObserver(list => {
    if (!on) return;
    for (const r of list) {
      if (r.type === 'childList') r.addedNodes.forEach(scan);
      else if (r.target.tagName === 'IMG') fixImg(r.target);
      else fixBg(r.target);
    }
  }).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'style'] });

  scan(document.documentElement);
  document.addEventListener('DOMContentLoaded', () => scan(document.documentElement));
  setInterval(() => scan(document.documentElement), 2000);

  try {
    chrome.storage.local.get('settings').then(r => { on = (r.settings || {}).plain_thumbs !== false; if (on) scan(document.documentElement); else restore(); });
    chrome.storage.onChanged.addListener(ch => {
      if (!ch.settings) return;
      const n = (ch.settings.newValue || {}).plain_thumbs !== false;
      if (n !== on) { on = n; if (on) scan(document.documentElement); else restore(); }
    });
  } catch (e) {}
})();

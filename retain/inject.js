// Puts the Retain panel inside the page, at the top of the column next to the player
// (YouTube watch pages and hackertube.org watch pages).
(() => {
  if (window !== window.top || location.hash === '#retain-verify') return;
  const HT = /(^|\.)hackertube\.org$/.test(location.hostname), ID = 'retain-frame';
  let sidebarHidden = false;
  const alive = () => { try { return !!chrome.runtime.id; } catch (e) { return false; } };
  function target() {
    if (HT) return /^\/watch\//.test(location.pathname) ? document.querySelector('#upnext') : null;
    return location.pathname === '/watch' ? (document.querySelector('ytd-watch-flexy #secondary') || document.querySelector('#secondary, #secondary-inner')) : null;
  }
  function isDark() {
    if (document.documentElement.hasAttribute('dark')) return true;
    const m = (getComputedStyle(document.body).backgroundColor.match(/[\d.]+/g) || []).map(Number);
    if (m.length < 3 || (m.length > 3 && m[3] === 0)) return matchMedia('(prefers-color-scheme: dark)').matches;
    return 0.299 * m[0] + 0.587 * m[1] + 0.114 * m[2] < 128;
  }
  function mount() {
    const t = !HT && sidebarHidden ? null : target(); let f = document.getElementById(ID);
    if (!t) { if (f) f.remove(); return; }
    const theme = isDark() ? 'dark' : 'light';
    if (f && f.parentElement === t && f.dataset.theme === theme) {
      if (!HT && t.firstElementChild !== f) {
        if (t.moveBefore) t.moveBefore(f, t.firstElementChild);
        else t.prepend(f);
      }
      return;
    }
    if (f) f.remove();
    f = document.createElement('iframe');
    f.id = ID; f.dataset.theme = theme; f.title = 'Retain'; f.allow = 'clipboard-write';
    f.src = chrome.runtime.getURL('panel.html') + '?embed=1&theme=' + theme + (HT ? '' : '&watch=1');
    f.style.cssText = 'display:block;width:100%;height:640px;border:1px solid rgba(128,128,128,.35);border-radius:12px;margin:0 0 16px;background:transparent;color-scheme:normal;';
    t.prepend(f);
  }
  if (!HT) {
    chrome.storage.local.get('watchSidebarHidden').then(data => {
      sidebarHidden = Boolean(data.watchSidebarHidden);
      mount();
    }).catch(() => {});
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes.watchSidebarHidden) {
        sidebarHidden = Boolean(changes.watchSidebarHidden.newValue);
        mount();
      }
    });
  }
  const timer = setInterval(() => { if (!alive()) { clearInterval(timer); return; } try { mount(); } catch (e) {} }, 1000);
})();

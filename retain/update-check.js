// Chrome service worker. The credential stays in the extension origin's IndexedDB.
const updateRepo = 'nanduoop/retain';
const updateOrigin = 'https://api.github.com/*';
const updateAlarm = 'retain-release-check';
let updateCheck;
let updateGeneration = 0;

function updateCredential(mode, token) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('retain-release-credentials', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('credentials');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction('credentials', mode);
      const store = tx.objectStore('credentials');
      const operation = mode === 'readonly' ? store.get('github') :
        token ? store.put(token, 'github') : store.delete('github');
      tx.oncomplete = () => { db.close(); resolve(operation.result); };
      tx.onabort = () => { db.close(); reject(tx.error || operation.error); };
    };
  });
}

function compareReleaseVersions(a, b) {
  const right = b.split('.').map(Number);
  const left = a.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if (left[i] !== right[i]) return left[i] - right[i];
  }
  return 0;
}

async function newestChromeRelease(token) {
  const response = await fetch('https://api.github.com/repos/' + updateRepo + '/releases?per_page=100', {
    credentials: 'omit',
    redirect: 'error',
    headers: { Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + token },
    signal: AbortSignal.timeout(12000)
  });
  if (response.status === 401 || response.status === 403 || response.status === 404) {
    throw new Error('GitHub refused access. Check that the token can read Contents in nanduoop/retain.');
  }
  if (!response.ok) throw new Error('GitHub Releases is unavailable. Try again later.');
  const releases = await response.json();
  const versions = releases.flatMap(release => {
    const match = /^chrome-v(\d+\.\d+\.\d+)$/.exec(release.tag_name);
    if (!match || release.draft || release.prerelease || !release.assets?.some(asset => asset.name === 'Retain-' + match[1] + '.zip' && asset.state === 'uploaded')) return [];
    return [match[1]];
  });
  return versions.sort((a, b) => compareReleaseVersions(b, a))[0] || '';
}

async function recordChromeRelease(latest, generation) {
  if (generation !== updateGeneration) return;
  const installed = chrome.runtime.getManifest().version;
  const version = latest && compareReleaseVersions(latest, installed) > 0 ? latest : '';
  const release = version ? { version, url: 'https://github.com/' + updateRepo + '/releases/tag/chrome-v' + version } : null;
  await set({ retainUpdate: release });
  await chrome.action.setBadgeText({ text: release ? 'NEW' : '' });
  return release;
}

function checkChromeRelease() {
  if (updateCheck) return updateCheck;
  const generation = updateGeneration;
  updateCheck = (async () => {
    const token = await updateCredential('readonly');
    if (!token || !await chrome.permissions.contains({ origins: [updateOrigin] })) return recordChromeRelease('', generation);
    return recordChromeRelease(await newestChromeRelease(token), generation);
  })().finally(() => { updateCheck = null; });
  return updateCheck;
}

async function configureChromeUpdates(token) {
  const generation = ++updateGeneration;
  if (!token) {
    await updateCredential('readwrite', '');
    return recordChromeRelease('', generation);
  }
  if (!/^github_pat_[A-Za-z0-9_]+$/.test(token)) throw new Error('Paste a fine-grained GitHub token.');
  if (!await chrome.permissions.contains({ origins: [updateOrigin] })) throw new Error('Allow access to GitHub’s API to enable update checks.');
  const latest = await newestChromeRelease(token);
  if (generation !== updateGeneration) return;
  await updateCredential('readwrite', token);
  return recordChromeRelease(latest, generation);
}

async function handleChromeUpdates(message) {
  if (message.action === 'connect') await configureChromeUpdates(String(message.token || '').trim());
  if (message.action === 'disconnect') await configureChromeUpdates('');
  if (message.action === 'check') await checkChromeRelease();
  const connected = Boolean(await updateCredential('readonly')) && await chrome.permissions.contains({ origins: [updateOrigin] });
  return { connected, installed: chrome.runtime.getManifest().version, release: (await get('retainUpdate')).retainUpdate || null };
}

async function scheduleChromeUpdates() {
  if (!await chrome.alarms.get(updateAlarm)) await chrome.alarms.create(updateAlarm, { periodInMinutes: 720 });
}
chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === updateAlarm) checkChromeRelease().catch(() => {});
});
chrome.runtime.onInstalled.addListener(() => checkChromeRelease().catch(() => {}));
chrome.runtime.onStartup.addListener(() => checkChromeRelease().catch(() => {}));
chrome.permissions.onRemoved.addListener(permissions => {
  if (permissions.origins?.includes(updateOrigin)) checkChromeRelease().catch(() => {});
});
scheduleChromeUpdates().catch(() => {});

// Read public Chrome release metadata. Installation runs only on a user's click.
const updateRepo = 'nanduoop/retain';
const updateAlarm = 'retain-release-check';
const updateVersion = /^\d+\.\d+\.\d+$/;
let updateCheck;

function compareReleaseVersions(a, b) {
  const right = b.split('.').map(Number);
  const left = a.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if (left[i] !== right[i]) return left[i] - right[i];
  }
  return 0;
}

async function readChromeReleases() {
  const response = await fetch('https://api.github.com/repos/' + updateRepo + '/releases?per_page=100', {
    credentials: 'omit',
    redirect: 'error',
    headers: { Accept: 'application/vnd.github+json' },
    signal: AbortSignal.timeout(12000)
  });
  if (!response.ok) throw new Error('GitHub Releases is unavailable. Try again later.');
  const releases = await response.json();
  return releases.flatMap(release => {
    const match = /^chrome-v(\d+\.\d+\.\d+)$/.exec(release.tag_name);
    if (!match || release.draft || release.prerelease) return [];
    const version = match[1];
    const zip = release.assets?.find(asset => asset.name === 'Retain-' + version + '.zip' && asset.state === 'uploaded');
    if (!zip) return [];
    const payload = release.assets.find(asset => asset.name === 'Retain-' + version + '-update.json' &&
      asset.state === 'uploaded' && /^sha256:[0-9a-f]{64}$/.test(asset.digest || ''));
    return [{ version, digest: payload?.digest || '' }];
  }).sort((a, b) => compareReleaseVersions(b.version, a.version));
}

function checkChromeRelease() {
  if (updateCheck) return updateCheck;
  updateCheck = (async () => {
    const [latest] = await readChromeReleases();
    const installed = chrome.runtime.getManifest().version;
    const available = latest && compareReleaseVersions(latest.version, installed) > 0;
    const release = available ? { version: latest.version, direct: Boolean(latest.digest) } : null;
    await set({ retainUpdate: release });
    await chrome.action.setBadgeText({ text: release ? 'NEW' : '' });
    return release;
  })().finally(() => { updateCheck = null; });
  return updateCheck;
}

async function handleChromeUpdates(message) {
  if (message.action === 'install') return installChromeUpdate(message.version);
  if (message.action === 'check') await checkChromeRelease();
  const installed = chrome.runtime.getManifest().version;
  const state = await get(['retainUpdate', 'retainInstallAttempt']);
  const attempt = updateVersion.test(state.retainInstallAttempt || '') ? state.retainInstallAttempt : null;
  return {
    installed,
    release: state.retainUpdate && updateVersion.test(state.retainUpdate.version) &&
      compareReleaseVersions(state.retainUpdate.version, installed) > 0 ? state.retainUpdate : null,
    installStatus: attempt ? (compareReleaseVersions(installed, attempt) >= 0
      ? 'Retain updated to ' + installed + '.'
      : 'Retain is still on ' + installed + '. Choose the folder currently loaded in your browser.') : ''
  };
}

async function scheduleChromeUpdates() {
  if (!await chrome.alarms.get(updateAlarm)) await chrome.alarms.create(updateAlarm, { periodInMinutes: 720 });
}
chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === updateAlarm) checkChromeRelease().catch(() => {});
});
chrome.runtime.onInstalled.addListener(() => {
  // Old private-repo builds kept a GitHub token here. Public releases no longer use it.
  indexedDB.deleteDatabase('retain-release-credentials');
  checkChromeRelease().catch(() => {});
});
chrome.runtime.onStartup.addListener(() => checkChromeRelease().catch(() => {}));
scheduleChromeUpdates().catch(() => {});

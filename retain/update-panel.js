// Ask before installing a release and obtain the unpacked folder on first use.
const releaseUI = { installed: '', dismissed: '', status: '', release: null, folder: false };

function renderReleasePrompt(release) {
  const prompt = document.getElementById('releasePrompt');
  const match = /^(\d+\.\d+\.\d+)$/.exec(release?.version);
  if (!match || releaseUI.dismissed === match[1]) {
    prompt.hidden = true;
    prompt.replaceChildren();
    return;
  }
  const version = match[1];
  if (prompt.dataset.version === version && !prompt.hidden) return;
  prompt.dataset.version = version;
  const action = release.direct
    ? `<button class="btn pri" type="button" data-act="installRelease" data-version="${version}">Update now</button>`
    : `<a class="btn" href="https://github.com/nanduoop/retain/releases/tag/chrome-v${version}" target="_blank" rel="noopener noreferrer">Download update</a>`;
  prompt.innerHTML = `<strong>Retain ${version} is available</strong><div class="row">${action}<button class="btn" type="button">Later</button></div>`;
  prompt.querySelector('button:last-child').addEventListener('click', () => {
    releaseUI.dismissed = version;
    renderReleasePrompt(null);
  });
  prompt.hidden = false;
}

function viewReleaseSettings() {
  const installed = releaseUI.installed || chrome.runtime.getManifest().version;
  const headline = `<section class="card" id="extensionUpdates"><h3>Extension updates</h3><p class="small">Installed version ${esc(installed)}</p>`;
  if (Q.has('embed')) return headline + '<button class="btn" data-act="openReleaseSettings">Open update settings</button></section>';
  const release = releaseUI.release;
  const available = release?.direct && /^\d+\.\d+\.\d+$/.test(release.version);
  return headline + `<p class="small">${releaseUI.folder ? 'The unpacked extension folder is connected.' : 'Choose the unpacked Retain folder once. Future updates can then download, install, and reload Retain from the update button.'}</p>
    <div class="row"><button class="btn" data-act="checkRelease">Check for updates</button><button class="btn" data-act="chooseReleaseFolder">${releaseUI.folder ? 'Change folder' : available ? 'Choose folder and update' : 'Choose extension folder'}</button>
    ${available && releaseUI.folder ? `<button class="btn pri" data-act="installRelease" data-version="${release.version}">Update now</button>` : ''}</div>
    <p class="small" role="status">${esc(releaseUI.status)}</p></section>`;
}

async function updateReleaseUI(action) {
  const reply = await chrome.runtime.sendMessage({ type: 'chrome-updates', action });
  if (!reply || reply.error) throw new Error(reply?.error || 'Could not check for updates.');
  releaseUI.installed = reply.installed;
  releaseUI.release = reply.release;
  if (action === 'check') releaseUI.status = reply.release ? `Retain ${reply.release.version} is available.` : 'Retain is up to date.';
  else if (reply.installStatus) releaseUI.status = reply.installStatus;
  if (!Q.has('embed')) {
    const folder = await installStorage('folder');
    releaseUI.folder = Boolean(folder && await folder.queryPermission({ mode: 'readwrite' }) === 'granted');
  }
  renderReleasePrompt(reply.release);
  if (S.tab === 'settings') render();
}

function openReleaseSettings() {
  return chrome.tabs.create({ url: chrome.runtime.getURL('panel.html') + '?settings=1&update=1' });
}

let installingRelease = false;
async function applyAvailableRelease(version) {
  if (installingRelease) return;
  installingRelease = true;
  const message = document.getElementById('msg');
  message.className = 'busy';
  message.textContent = 'Downloading and installing Retain…';
  try {
    const reply = await chrome.runtime.sendMessage({ type: 'chrome-updates', action: 'install', version });
    if (reply?.needsFolder) {
      if (Q.has('update')) {
        releaseUI.folder = false;
        message.textContent = 'Choose the Retain folder to finish this update.';
        render();
        document.querySelector('[data-act="chooseReleaseFolder"]')?.focus();
      } else {
        await openReleaseSettings();
        message.className = '';
      }
      return;
    }
    if (!reply?.ok) throw new Error(reply?.error || 'Could not apply this update.');
    message.textContent = 'Update installed. Retain is reloading…';
  } catch (error) {
    message.className = 'err';
    message.textContent = error.message;
  } finally {
    installingRelease = false;
  }
}

async function chooseReleaseFolder() {
  let directory;
  try {
    if (!window.showDirectoryPicker) throw new Error('Open Retain update settings in a regular Brave or Chrome tab.');
    directory = await window.showDirectoryPicker({ id: 'retain-extension', mode: 'readwrite', startIn: 'desktop' });
    await navigator.locks.request('retain-local-install', async () => {
      await confirmInstallFolder(directory);
      const journal = await installStorage('journal');
      if (journal && !await directory.isSameEntry(journal.directory)) {
        throw new Error('Select the previous Retain folder to finish recovering the interrupted update.');
      }
      await installStorage('folder', directory);
    });
    releaseUI.folder = true;
    releaseUI.status = 'Extension folder connected.';
    render();
    if (releaseUI.release?.direct) await applyAvailableRelease(releaseUI.release.version);
  } catch (error) {
    if (error.name === 'AbortError') return;
    releaseUI.status = error.message;
    render();
  }
}

const releaseActions = {
  openReleaseSettings,
  checkRelease: () => run('Checking GitHub Releases…', () => updateReleaseUI('check')),
  installRelease: ({ version }) => applyAvailableRelease(version),
  chooseReleaseFolder: () => Q.has('update') ? chooseReleaseFolder() : openReleaseSettings()
};

document.addEventListener('DOMContentLoaded', async () => {
  await updateReleaseUI().catch(() => {});
  if (Q.has('update')) {
    await updateReleaseUI('check').catch(() => {});
    requestAnimationFrame(() => document.getElementById('extensionUpdates')?.scrollIntoView());
  }
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.retainUpdate) {
    releaseUI.release = changes.retainUpdate.newValue;
    renderReleasePrompt(releaseUI.release);
  }
});

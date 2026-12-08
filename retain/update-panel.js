// Retain shows the release prompt in the panel and leaves installation to the browser user.
const releaseUI = { connected: false, installed: '', dismissed: '', status: '' };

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
  prompt.innerHTML = `<strong>Retain ${version} is available</strong><div class="row"><a class="btn" href="https://github.com/nanduoop/retain/releases/tag/chrome-v${version}" target="_blank" rel="noopener noreferrer">Get update</a><button class="btn" type="button">Later</button></div>`;
  prompt.querySelector('button').addEventListener('click', () => {
    releaseUI.dismissed = version;
    renderReleasePrompt(null);
  });
  prompt.hidden = false;
}

function viewReleaseSettings() {
  const installed = releaseUI.installed || chrome.runtime.getManifest().version;
  const headline = `<section class="card"><h3>Extension updates</h3><p class="small">Installed version ${esc(installed)}</p>`;
  if (Q.has('embed')) return headline + '<button class="btn" data-act="openReleaseSettings">Open update settings</button></section>';
  return headline + (releaseUI.connected
    ? '<div class="row"><button class="btn" data-act="checkRelease">Check for updates</button><button class="btn" data-act="disconnectRelease">Disconnect GitHub</button></div>'
    : `<p class="small">Connect a fine-grained GitHub token with read-only Contents access to the private Retain repo. Retain checks twice a day.</p>
      <form id="releaseSettings"><label for="releaseToken">GitHub token</label><input id="releaseToken" type="password" autocomplete="off" required>
      <div class="row"><button class="btn pri" type="submit">Connect GitHub</button><a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener noreferrer">Create a token</a></div></form>`)
    + `<p class="small" role="status">${esc(releaseUI.status)}</p></section>`;
}

async function updateReleaseUI(action, token) {
  const reply = await chrome.runtime.sendMessage({ type: 'chrome-updates', action, token });
  if (!reply || reply.error) throw new Error(reply?.error || 'Could not check for updates.');
  releaseUI.connected = reply.connected;
  releaseUI.installed = reply.installed;
  if (action) releaseUI.status = reply.connected ? (reply.release ? `Retain ${reply.release.version} is available.` : 'Retain is up to date.') : 'GitHub disconnected.';
  renderReleasePrompt(reply.release);
  if (S.tab === 'settings') render();
}

const releaseActions = {
  openReleaseSettings: () => chrome.tabs.create({ url: chrome.runtime.getURL('panel.html') + '?settings=1' }),
  checkRelease: () => run('Checking GitHub Releases…', () => updateReleaseUI('check')),
  disconnectRelease: () => run('Disconnecting GitHub…', () => updateReleaseUI('disconnect'))
};

document.addEventListener('submit', async event => {
  if (event.target.id !== 'releaseSettings') return;
  event.preventDefault();
  const input = document.getElementById('releaseToken');
  const button = event.target.querySelector('button');
  const token = input.value.trim();
  if (!token) return;
  button.disabled = true;
  try {
    const allowed = await chrome.permissions.request({ origins: ['https://api.github.com/*'] });
    if (!allowed) throw new Error('Allow access to GitHub’s API to enable update checks.');
    await updateReleaseUI('connect', token);
  } catch (error) {
    releaseUI.status = error.message;
    render();
  } finally {
    input.value = '';
    button.disabled = false;
  }
});

document.addEventListener('DOMContentLoaded', () => updateReleaseUI().catch(() => {}));
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.retainUpdate) renderReleasePrompt(changes.retainUpdate.newValue);
});

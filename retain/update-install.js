// Shared by the top-level folder picker and the extension service worker.
function installStorage(key, ...values) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('retain-local-updater', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('installer');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction('installer', values.length ? 'readwrite' : 'readonly');
      const store = tx.objectStore('installer');
      const operation = !values.length ? store.get(key) :
        values[0] === null ? store.delete(key) : store.put(values[0], key);
      tx.oncomplete = () => { db.close(); resolve(operation.result); };
      tx.onabort = () => { db.close(); reject(tx.error || operation.error); };
    };
  });
}

async function fileBytes(directory, name) {
  try {
    const handle = await directory.getFileHandle(name);
    return new Uint8Array(await (await handle.getFile()).arrayBuffer());
  } catch (error) {
    if (error.name === 'NotFoundError') return null;
    throw error;
  }
}

const parseUpdateJson = bytes => JSON.parse(new TextDecoder().decode(bytes));

async function sha256Hex(bytes) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
}

async function confirmInstallFolder(directory) {
  const manifest = await fileBytes(directory, 'manifest.json');
  const active = chrome.runtime.getManifest();
  try {
    const selected = parseUpdateJson(manifest);
    if (selected.version === active.version && selected.name === active.name &&
        selected.background?.service_worker === active.background?.service_worker) {
      const [current, match] = await Promise.all([
        fetch(chrome.runtime.getURL(active.background.service_worker)).then(response => response.arrayBuffer()),
        fileBytes(directory, active.background.service_worker)
      ]);
      if (match && await sha256Hex(current) === await sha256Hex(match)) return;
    }
  } catch { /* Explain invalid or mismatched folders in the same way. */ }
  throw new Error('Choose the unpacked Retain folder that your browser is currently using.');
}

async function downloadChromeUpdate(version) {
  const release = (await readChromeReleases()).find(item => item.version === version);
  if (!release?.digest) throw new Error('This release is no longer available for direct installation.');
  const base = 'https://github.com/' + updateRepo + '/releases/download/chrome-v' + version;
  const response = await fetch(base + '/Retain-' + version + '-update.json', {
    credentials: 'omit', signal: AbortSignal.timeout(20000)
  });
  if (!response.ok || !['github.com', 'release-assets.githubusercontent.com'].includes(new URL(response.url).hostname)) throw new Error('The update could not be downloaded from GitHub.');
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength > 8 * 1024 * 1024 || 'sha256:' + await sha256Hex(bytes) !== release.digest) {
    throw new Error('The downloaded update did not match the GitHub release.');
  }

  const payload = parseUpdateJson(bytes);
  if (payload.version !== version || !payload.files || Object.keys(payload.files).length > 120) {
    throw new Error('The release has an invalid update package.');
  }
  const files = new Map();
  for (const [name, encoded] of Object.entries(payload.files)) {
    if (!/^[a-z0-9][a-z0-9-]*\.(js|css|html|json|png|md)$/i.test(name) || typeof encoded !== 'string') {
      throw new Error('The release has an unsupported file path.');
    }
    files.set(name, Uint8Array.from(atob(encoded), letter => letter.charCodeAt(0)));
  }
  const manifest = parseUpdateJson(files.get('manifest.json'));
  const required = [manifest.background?.service_worker, manifest.side_panel?.default_path,
    ...Object.values(manifest.icons || {}), ...(manifest.content_scripts || []).flatMap(script => [...script.js || [], ...script.css || []])];
  if (manifest.version !== version || manifest.manifest_version !== 3 ||
      manifest.name !== chrome.runtime.getManifest().name || required.some(name => !files.has(name))) {
    throw new Error('The update package is incomplete or for a different extension.');
  }
  return files;
}

async function writeInstallFile(directory, name, bytes) {
  const handle = await directory.getFileHandle(name, { create: true });
  const writer = await handle.createWritable();
  try {
    await writer.write(bytes);
    await writer.close();
  } catch (error) {
    await writer.abort().catch(() => {});
    throw error;
  }
}

async function recoverInstall(directory, installed) {
  const journal = await installStorage('journal');
  if (!journal) return;
  if (!await directory.isSameEntry(journal.directory)) throw new Error('Select the previous Retain folder to recover its files.');
  if (installed !== journal.version) {
    for (const [name, original] of journal.backups) {
      if (original) await writeInstallFile(directory, name, original);
      else await directory.removeEntry(name).catch(error => { if (error.name !== 'NotFoundError') throw error; });
    }
  }
  await installStorage('journal', null);
}

async function installChromeUpdate(version) {
  return navigator.locks.request('retain-local-install', async () => {
    const installed = chrome.runtime.getManifest().version;
    if (!updateVersion.test(version || '') || compareReleaseVersions(version, installed) <= 0) {
      throw new Error('There is no newer version to install.');
    }
    if ((await chrome.management.getSelf()).installType !== 'development') {
      throw new Error('Use your browser’s extension store to update this installation.');
    }
    const directory = await installStorage('folder');
    if (!directory || await directory.queryPermission({ mode: 'readwrite' }) !== 'granted') return { needsFolder: true };
    await recoverInstall(directory, installed);
    await confirmInstallFolder(directory);
    const files = await downloadChromeUpdate(version);
    const names = [...files.keys()].filter(name => name !== 'manifest.json').concat('manifest.json');
    const existing = await Promise.all(names.map(async name => [name, await fileBytes(directory, name)]));
    const backups = existing.filter(([name, old]) => {
      const next = files.get(name);
      return !old || old.length !== next.length || old.some((byte, index) => byte !== next[index]);
    });
    await installStorage('journal', { version, directory, backups });
    try {
      for (const [name] of backups) await writeInstallFile(directory, name, files.get(name));
      await chrome.storage.local.set({ retainInstallAttempt: version });
      await installStorage('journal', null);
    } catch {
      await recoverInstall(directory, installed);
      await chrome.storage.local.remove('retainInstallAttempt');
      throw new Error('Retain restored the previous files. The update could not be written.');
    }
    setTimeout(() => chrome.runtime.reload(), 500);
    return { ok: true };
  });
}

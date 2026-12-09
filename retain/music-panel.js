// Draw only frequency levels. The panel never receives or stores audio.
const spectrumMotion = matchMedia('(prefers-reduced-motion: reduce)');
let spectrumPort, spectrumId, spectrumConnecting, lastSpectrumFrame;

function musicSpectrumView() {
  return `<section class="music-spectrum" aria-label="Audio visualizer" data-state="waiting">
    <div class="music-bands" aria-hidden="true">${'<i></i>'.repeat(20)}</div>
    <p class="small music-spectrum-status">Listening mode</p>
  </section>`;
}

function drawMusicSpectrum({ state, levels } = {}) {
  const surface = document.querySelector('.music-spectrum');
  if (!surface) return;
  const labels = {
    live: 'Listening mode',
    waiting: 'Waiting for audio',
    paused: 'Paused',
    muted: 'Muted',
    unavailable: 'Audio levels unavailable'
  };
  const next = spectrumMotion.matches ? 'waiting' : state || 'waiting';
  if (surface.dataset.state !== next || spectrumMotion.matches) {
    surface.dataset.state = next;
    surface.querySelector('.music-spectrum-status').textContent = spectrumMotion.matches ? 'Listening mode' : labels[next];
  }
  surface.querySelectorAll('.music-bands i').forEach((bar, index) => {
    const energy = next === 'live' ? (levels?.[index] || 0) / 100 : 0;
    bar.style.setProperty('--energy', String(.075 + energy * .925));
  });
}

async function syncMusicSpectrum() {
  const id = !spectrumMotion.matches && document.visibilityState !== 'hidden' &&
    document.querySelector('.music-spectrum') && S.now?.kind === 'music' ? S.now.id : null;
  if (id === spectrumId && (spectrumPort || spectrumConnecting)) {
    if (lastSpectrumFrame) drawMusicSpectrum(lastSpectrumFrame);
    return;
  }
  if (spectrumPort) spectrumPort.disconnect();
  spectrumPort = null;
  spectrumId = id;
  lastSpectrumFrame = null;
  if (!id) { drawMusicSpectrum(); return; }
  const attempt = spectrumConnecting = {};
  try {
    const tab = await currentPanelTab();
    if (spectrumConnecting !== attempt || spectrumId !== id || rtContext.site(tab?.url).id !== id) return;
    const port = chrome.tabs.connect(tab.id, { name: 'retain-music-spectrum', frameId: 0 });
    spectrumPort = port;
    port.onMessage.addListener(message => {
      if (spectrumPort !== port) return;
      lastSpectrumFrame = message;
      drawMusicSpectrum(message);
    });
    port.onDisconnect.addListener(() => {
      if (spectrumPort !== port) return;
      spectrumPort = null;
      drawMusicSpectrum({ state: 'unavailable' });
    });
    port.postMessage({ id });
  } catch {
    if (spectrumId === id) drawMusicSpectrum({ state: 'unavailable' });
  } finally {
    if (spectrumConnecting === attempt) spectrumConnecting = null;
  }
}

document.addEventListener('visibilitychange', syncMusicSpectrum);
spectrumMotion.addEventListener('change', syncMusicSpectrum);

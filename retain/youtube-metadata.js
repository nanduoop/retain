// YouTube keeps the active player's metadata in the page's JavaScript world.
(() => {
  if (window !== window.top || location.hash === '#retain-verify') return;
  document.addEventListener('retain-request-player-metadata', () => {
    const id = new URL(location.href).searchParams.get('v');
    if (location.pathname !== '/watch' || !/^[\w-]{11}$/.test(id || '')) return;
    try {
      const player = document.getElementById('movie_player');
      const response = player?.getPlayerResponse?.();
      const video = response?.videoDetails;
      const micro = response?.microformat?.playerMicroformatRenderer;
      if (video?.videoId !== id) return;
      document.dispatchEvent(new CustomEvent('retain-player-metadata', {
        detail: JSON.stringify({
          id,
          title: String(video.title || '').slice(0, 350),
          channel: String(video.author || '').slice(0, 160),
          category: String(micro?.category || '').slice(0, 100),
          description: String(video.shortDescription || '').slice(0, 600)
        })
      }));
    } catch { /* Fall back to document metadata if the player is still initializing. */ }
  });
})();

// Use the visible Ask YouTube conversation, scoped to the current video.
(() => {
  const selector = 'ytd-engagement-panel-section-list-renderer[target-id="PAyouchat"]';
  const watchId = () => location.pathname === '/watch' ? new URL(location.href).searchParams.get('v') : null;
  const visible = el => Boolean(el?.getClientRects().length && getComputedStyle(el).visibility === 'visible');
  const panel = () => {
    const node = document.querySelector(selector);
    return visible(node) && !node.matches('[visibility$="HIDDEN"]') ? node : null;
  };
  const composer = () => panel()?.querySelector('yt-chat-input-view-model textarea');
  const normalize = text => text.replace(/\s+/g, ' ').trim();
  const items = () => [...(panel()?.querySelectorAll('you-chat-item-view-model') || [])];
  let pending = false;

  async function until(id, timeout, find, error) {
    const end = performance.now() + timeout;
    while (performance.now() < end) {
      if (watchId() !== id) throw new Error('The video changed. Open the video and try again.');
      const value = find();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 140));
    }
    throw new Error(error);
  }

  async function ask({ id, prompt, review }) {
    if (!id || watchId() !== id) throw new Error('Open this video on YouTube first.');
    if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 3500) throw new Error('Enter a shorter question for YouTube Ask.');
    if (pending) throw new Error('YouTube Ask is already working on a Retain question.');
    pending = true;
    try {
      if (!panel()) {
        const trigger = [...document.querySelectorAll('ytd-watch-metadata button[aria-label="Ask"], ytd-watch-metadata button[aria-label="Ask YouTube"], ytd-watch-metadata button[aria-label="Ask about this video"]')]
          .find(el => visible(el) && !el.disabled && el.getAttribute('aria-disabled') !== 'true');
        if (!trigger) throw new Error('YouTube Ask is unavailable on this watch page.');
        trigger.click();
      }

      const field = await until(id, 4500, () => {
        const input = composer();
        return visible(input) && !input.disabled && !input.readOnly ? input : null;
      }, 'The YouTube Ask question box did not open.');
      if (field.value.trim()) throw new Error('YouTube Ask already has a draft. Send or clear it first.');

      const question = normalize(prompt);
      const prior = items().filter(item => {
        const turn = item.querySelector('yt-chat-user-turn-view-model');
        return turn && normalize(turn.innerText) === question;
      }).length;

      field.focus();
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, prompt);
      field.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: prompt }));
      if (!review) {
        const send = await until(id, 2800, () => {
          const button = field.form?.querySelector('button[aria-label="Send"], button[type="submit"]');
          return visible(button) && !button.disabled && button.getAttribute('aria-disabled') !== 'true' ? button : null;
        }, 'The question is ready in YouTube Ask. Click Send, then read the answer there.');
        send.click();
      }

      return await until(id, review ? 100000 : 55000, () => {
        if (!panel()) throw new Error('YouTube Ask was closed.');
        const turns = items();
        const matching = turns.filter(item => {
          const turn = item.querySelector('yt-chat-user-turn-view-model');
          return turn && normalize(turn.innerText) === question;
        });
        const submitted = matching[prior];
        if (!submitted) return null;
        for (const item of turns.slice(turns.indexOf(submitted) + 1)) {
          if (item.querySelector('yt-chat-user-turn-view-model')) break;
          const actions = item.querySelector('yt-response-actions-view-model button[aria-label="Copy"]');
          const response = item.querySelector('markdown-div');
          if (visible(actions) && response?.innerText.trim()) return response.innerText.trim().slice(0, 24000);
        }
        return null;
      }, 'YouTube Ask did not return an answer in time. Check its panel.');
    } finally {
      pending = false;
    }
  }

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (message.type !== 'retain-watch-ask' || sender.id !== chrome.runtime.id) return;
    ask(message).then(answer => respond({ answer }), error => respond({ error: error.message }));
    return true;
  });
})();

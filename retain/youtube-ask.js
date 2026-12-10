// Use the visible Ask YouTube conversation, scoped to the current video.
(() => {
  const knownPanel = '[target-id="PAyouchat"], [data-panel-id="PAyouchat"]';
  const panelLabel = /^(ask about this video|ask youtube)$/i;
  const watchId = () => location.pathname === '/watch' ? new URL(location.href).searchParams.get('v') : null;
  const visible = el => Boolean(el?.getClientRects().length && !el.closest('[hidden], [inert]') &&
    getComputedStyle(el).visibility === 'visible');
  const usable = el => visible(el) && !el.disabled && el.getAttribute('aria-disabled') !== 'true';
  const normalize = text => (text || '').replace(/\s+/g, ' ').trim();
  const label = el => normalize(el.getAttribute('aria-label') ||
    (el.getAttribute('aria-labelledby') || '').split(/\s+/).map(id => document.getElementById(id)?.textContent).join(' ').trim() ||
    el.innerText);
  let pending = false;
  const quietClass = 'retain-ask-background';
  const style = document.createElement('style');
  style.textContent = `.${quietClass} {
    position: fixed !important; inset: 0 auto auto 0 !important; width: min(360px, 100vw) !important;
    opacity: 0 !important; clip-path: inset(50%) !important; pointer-events: none !important;
  }`;
  document.documentElement.append(style);

  function panel() {
    const known = [...document.querySelectorAll(knownPanel)]
      .find(el => visible(el) && !el.matches('[visibility$="HIDDEN"]'));
    if (known) return known;
    return [...document.querySelectorAll('ytd-watch-flexy [role="dialog"], ytd-watch-flexy [role="region"], ytd-watch-flexy [role="complementary"], [role="dialog"][aria-label], [role="region"][aria-labelledby]')]
      .find(el => visible(el) && (panelLabel.test(label(el)) ||
        [...el.querySelectorAll('h2,h3,[role="heading"]')].some(heading => visible(heading) && panelLabel.test(label(heading)))));
  }

  function trigger() {
    const candidates = document.querySelectorAll('ytd-watch-metadata button, ytd-watch-metadata [role="button"], ytd-watch-flexy button, ytd-watch-flexy [role="button"], button[aria-controls="PAyouchat"]');
    return [...candidates].find(el => usable(el) && !el.closest('#comments, ytd-comments, #related, ytd-masthead') &&
      (el.getAttribute('aria-controls') === 'PAyouchat' || /^(ask|ask youtube|ask questions|ask about this video)$/i.test(label(el))));
  }

  function composer() {
    const root = panel();
    const dedicated = root?.querySelector('yt-chat-input-view-model textarea, [data-ask-composer] textarea');
    if (usable(dedicated) && !dedicated.readOnly) return dedicated;
    const fields = [...(root?.querySelectorAll('textarea, input[type="text"], [role="textbox"][contenteditable="true"]') || [])]
      .filter(el => usable(el) && !el.readOnly);
    return fields.find(el => /ask (a question|about this video)/i.test(label(el) || el.getAttribute('placeholder'))) ||
      (fields.length === 1 ? fields[0] : null);
  }

  const turnSelector = 'you-chat-item-view-model, [data-message-author-role="user"], [data-message-author-role="assistant"], [data-author="user"], [data-author="assistant"]';
  const userSelector = 'yt-chat-user-turn-view-model, [data-message-author-role="user"], [data-author="user"]';
  const items = () => [...(panel()?.querySelectorAll(turnSelector) || [])]
    .filter(item => !item.parentElement.closest(turnSelector));

  function matchingTurns(turns, question) {
    return turns.filter(item => {
      const user = item.matches(userSelector) ? item : item.querySelector(userSelector);
      return user && normalize(user.innerText) === question;
    });
  }

  function answerFor(question, prior) {
    const turns = items();
    const submitted = matchingTurns(turns, question)[prior];
    if (!submitted) return null;
    for (const item of turns.slice(turns.indexOf(submitted) + 1)) {
      if (item.matches(userSelector) || item.querySelector(userSelector)) break;
      const response = item.querySelector('markdown-div, [data-message-content]') || item;
      const copy = item.querySelector('button[aria-label="Copy"], button[aria-label="Copy response"]');
      const complete = item.matches('[data-state="complete"], [aria-busy="false"]') || visible(copy);
      if (complete && response.innerText.trim()) return response.innerText.trim().slice(0, 24000);
    }
    return null;
  }

  function fault(code, message) {
    return Object.assign(new Error(message), { code });
  }

  async function until(id, timeout, find, code, error) {
    const end = performance.now() + timeout;
    while (performance.now() < end) {
      if (watchId() !== id) throw fault('navigation', 'The video changed. Open the video and try again.');
      const value = find();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 140));
    }
    throw fault(code, error);
  }

  async function openComposer(id, beforeOpen) {
    if (!panel()) {
      const button = await until(id, 1800, () => panel() || trigger(), 'unavailable',
        'Retain could not find an Ask button for this video.');
      if (!panel()) { beforeOpen(); button.click(); }
    }
    return until(id, 4800, composer, 'composer', 'YouTube Ask opened, but Retain could not find the question box.');
  }

  async function health(id) {
    if (!id || watchId() !== id) throw fault('navigation', 'Open a YouTube video to check Ask.');
    if (pending) return { status: 'busy' };
    const root = panel();
    if (root) return { status: composer() ? 'ready' : 'composer' };
    const available = await until(id, 2200, () => panel() || trigger(), 'unavailable', 'Retain could not find an Ask button for this video.');
    return { status: available === panel() && !composer() ? 'composer' : 'available' };
  }

  async function ask({ id, prompt, requestId }) {
    if (!id || watchId() !== id) throw fault('navigation', 'Open this video on YouTube first.');
    if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 3500) throw fault('prompt', 'Enter a shorter question for YouTube Ask.');
    if (pending) throw fault('busy', 'YouTube Ask is already working on a Retain question.');
    pending = true;
    let quietPanel, observer, manualHint;
    const quiet = () => {
      const root = panel();
      if (!root || quietPanel === root) return;
      quietPanel?.classList.remove(quietClass);
      quietPanel = root;
      root.classList.add(quietClass);
    };
    try {
      // Also cloak Ask when it was opened before Retain started its request.
      // openComposer() only calls beforeOpen() when it opens the panel itself.
      observer = new MutationObserver(quiet);
      observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'visibility'] });
      quiet();
      const field = await openComposer(id, quiet);
      quiet();
      if ((field.value ?? field.innerText).trim()) throw fault('draft', 'YouTube Ask already has a draft. Send or clear it first.');
      const question = normalize(prompt);
      const prior = matchingTurns(items(), question).length;

      if (field.isContentEditable) field.textContent = prompt;
      else {
        const prototype = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(prototype, 'value').set.call(field, prompt);
      }
      field.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: prompt }));
      const send = await until(id, 2800, () => {
        const scope = field.form || field.closest('form, [data-ask-composer]') || panel();
        return [...(scope?.querySelectorAll('button[aria-label="Send"], button[type="submit"], [role="button"][aria-label="Send"]') || [])].find(usable);
      }, 'send', 'YouTube Ask did not enable Send.').catch(error => {
        if (error.code !== 'send') throw error;
        return null;
      });
      if (send) send.click();
      else {
        observer?.disconnect();
        quietPanel?.classList.remove(quietClass);
        quietPanel = null;
        manualHint = document.createElement('div');
        const instructions = document.createElement('p');
        instructions.setAttribute('role', 'status');
        instructions.textContent = 'Copy the Retain question, replace the text in YouTube’s Ask box, and click Send. The reply will appear in Retain.';
        const copy = document.createElement('button');
        copy.type = 'button';
        copy.textContent = 'Copy Retain question';
        copy.addEventListener('click', async () => {
          try {
            await navigator.clipboard.writeText(prompt);
            instructions.textContent = 'Question copied. Select all the text in the Ask box, paste the question, then click Send.';
          } catch {
            const questionText = document.createElement('textarea');
            questionText.readOnly = true;
            questionText.setAttribute('aria-label', 'Retain question');
            questionText.value = prompt;
            copy.replaceWith(questionText);
            questionText.select();
            instructions.textContent = 'Copy the selected text, replace the text in the Ask box, and click Send.';
          }
        });
        manualHint.append(instructions, copy);
        (field.form || field.parentElement).before(manualHint);
        if (typeof requestId === 'string') {
          chrome.runtime.sendMessage({ type: 'retain-ask-manual-send', id, requestId }).catch(() => {});
        }
      }

      const answer = await until(id, send ? 55000 : 100000, () => {
        if (!panel()) throw fault('closed', 'YouTube Ask was closed.');
        return answerFor(question, prior);
      }, send ? 'answer' : 'send', send ? 'Retain could not read a completed answer. Check the YouTube Ask panel.'
        : 'Retain did not receive an answer after the manual Send step.');
      if (quietPanel) {
        const close = quietPanel.querySelector('button[aria-label="Close"], [role="button"][aria-label="Close"], [data-ask-close]');
        if (usable(close)) close.click();
      }
      return { answer };
    } finally {
      manualHint?.remove();
      observer?.disconnect();
      quietPanel?.classList.remove(quietClass);
      pending = false;
    }
  }

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (!['retain-watch-ask','retain-watch-ask-health'].includes(message.type) || sender.id !== chrome.runtime.id) return;
    const request = message.type === 'retain-watch-ask-health' ? health(message.id) : ask(message);
    request.then(respond, error => respond({ error: error.message, code: error.code || 'unknown' }));
    return true;
  });
})();

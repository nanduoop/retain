// Shared by the side panel (script tag) and the background worker (importScripts).
// Everything here is plain functions on `self`, so both contexts can use it.
(() => {
  const GEMINI = 'https://generativelanguage.googleapis.com/v1beta/openai';
  const MUSE = 'https://api.meta.ai/v1';   // Meta Model API (Muse Spark), OpenAI-compatible
  const wait = ms => new Promise(r => setTimeout(r, ms));

  // Free Gemini keys allow ~15 calls/min, so serialize Gemini calls with a 4.5s gap.
  // Concurrent calls are allowed for muse, openai, and anthropic.
  let chain = Promise.resolve(), lastAt = 0;
  function spaced(settings, fn) {
    if (settings.provider !== 'gemini') return fn();
    const gap = 4500;
    const run = chain.then(async () => {
      const d = lastAt + gap - Date.now(); if (d > 0) await wait(d);
      try { return await fn(); } finally { lastAt = Date.now(); }
    });
    chain = run.catch(() => {});
    return run;
  }

  // Old saved model names that the provider has retired, mapped to the current equivalent.
  function currentModel(s) {
    const m = s.model || '';
    if (s.provider === 'gemini' && m === 'gemini-3.5-flash') return 'gemini-3.5-flash-lite';
    if (s.provider === 'openai' && /api\.groq\.com/i.test(s.base || '') && /^(llama-3\.3-70b-versatile|llama-3\.1-8b-instant)$/.test(m)) return 'openai/gpt-oss-20b';
    if (s.provider === 'openai' && /openrouter\.ai/i.test(s.base || '') && m === 'meta-llama/llama-3.3-70b-instruct:free') return 'google/gemma-4-31b-it:free';
    return m;
  }

  async function once(s, system, user, maxTokens, signal) {
    s = { ...s, model: currentModel(s) };
    let r, text, finishReason;
    if (s.provider === 'anthropic') {
      r = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST', signal,
        headers: { 'content-type': 'application/json', 'x-api-key': s.key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
        body: JSON.stringify({ model: s.model, max_tokens: maxTokens || 1500, system, messages: [{ role: 'user', content: user }] })
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { const e = new Error('AI error ' + r.status + ': ' + (j.error?.message || 'request failed')); e.status = r.status; throw e; }
      text = (j.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
    } else {
      const isMuse = s.provider === 'muse' || /^muse-/i.test(s.model || '');
      const url = (s.provider === 'gemini' ? GEMINI : s.provider === 'muse' ? MUSE : (s.base || '').replace(/\/+$/, '')) + '/chat/completions';
      if (s.provider === 'openai' && !/^https:\/\/[^/\s]+/i.test(url)) {
        throw new Error('Add a Base URL that starts with https:// in Settings, for example https://openrouter.ai/api/v1.');
      }
      // Reasoning models spend part of the budget thinking, so give them room and ask for little of it.
      const reasoner = s.provider === 'openai' && (/openrouter\.ai/i.test(url) || /gpt-oss/i.test(s.model || ''));
      let tokenField = 'max_tokens';   // newer OpenAI models only accept max_completion_tokens
      const send = async tokens => {
        const body = { model: s.model, [tokenField]: tokens, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] };
        if (isMuse) body.reasoning_effort = 'minimal';
        else if (reasoner) { if (/openrouter\.ai/i.test(url)) body.reasoning = { effort: 'low' }; else body.reasoning_effort = 'low'; }
        r = await fetch(url, {
          method: 'POST', signal,
          headers: { 'content-type': 'application/json', authorization: 'Bearer ' + s.key },
          body: JSON.stringify(body)
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) {
          const message = j.error?.message || (Array.isArray(j) && j[0]?.error?.message) || 'request failed';
          if (r.status === 400 && tokenField === 'max_tokens' && /max_completion_tokens/i.test(message) && !signal?.aborted) {
            tokenField = 'max_completion_tokens';
            return send(tokens);
          }
          const e = new Error('AI error ' + r.status + ': ' + message); e.status = r.status; throw e;
        }
        return j;
      };
      let tokens = isMuse ? Math.max((maxTokens || 1500) * 3, 1200) : s.provider === 'gemini' || reasoner ? (maxTokens || 1500) * 3 : (maxTokens || 1500);
      let j = await send(tokens);
      text = j.choices?.[0]?.message?.content || '';
      finishReason = j.choices?.[0]?.finish_reason;
      if (!text && finishReason === 'length' && !signal?.aborted) {
        const retryTokens = Math.min(4800, tokens * 2);
        if (retryTokens > tokens) {
          j = await send(retryTokens);
          text = j.choices?.[0]?.message?.content || '';
          finishReason = j.choices?.[0]?.finish_reason;
        }
      }
    }
    if (!text) {
      if (finishReason === 'length') throw new Error('The AI ran out of tokens on reasoning before producing an answer (reasoning token exhaustion).');
      throw new Error('The AI returned an empty answer.');
    }
    return text;
  }

  // settings: { provider, key, model, base, style, fallbacks: [{ provider, key, model, base }] }
  // Backup keys are tried in order when the main one fails. A key that was refused or rate limited
  // is skipped for a minute so the next call does not wait on it again.
  const cooling = new Map();
  const coolKey = c => c.provider + '|' + (c.base || '') + '|' + c.model + '|' + c.key.slice(-6);
  const skippable = e => [401, 402, 403, 404, 429].includes(e.status);
  async function attempt(c, system, user, maxTokens, signal, isLast) {
    return spaced(c, async () => {
      try { return await once(c, system, user, maxTokens, signal); }
      catch (e) { if (e.status === 429 && isLast && !signal?.aborted) { await wait(9000); return once(c, system, user, maxTokens, signal); } throw e; }   // one retry when rate limited, only if nothing else is left to try
    });
  }
  self.rtAI = async function (settings, system, user, maxTokens, { signal } = {}) {
    if (!settings || !settings.key) throw new Error('Add your AI API key in Settings (⚙) first, or use the "my own AI" buttons.');
    if (settings.style) system += '\n\nThe learner wrote this about how they like answers. Follow it for every explanation you write: ' + settings.style;
    const backups = (Array.isArray(settings.fallbacks) ? settings.fallbacks : []).filter(f => f && f.key && f.model);
    const all = [settings, ...backups.map(f => ({ ...f, style: settings.style }))];
    const live = all.filter(c => (cooling.get(coolKey(c)) || 0) < Date.now());
    const order = live.length ? live : all;   // if everything is cooling down, try anyway
    const errors = [];
    for (let i = 0; i < order.length; i++) {
      const c = order[i];
      try {
        const text = await attempt(c, system, user, maxTokens, signal, i === order.length - 1);
        cooling.delete(coolKey(c));
        return text;
      } catch (e) {
        if (signal?.aborted || e.name === 'AbortError') throw e;
        if (skippable(e)) cooling.set(coolKey(c), Date.now() + 60000);
        errors.push((i === 0 ? 'Main key' : 'Backup key ' + i) + ' (' + c.provider + '): ' + e.message);
        if (i === order.length - 1) {
          if (order.length === 1) throw e;
          throw new Error('All ' + order.length + ' AI keys failed. ' + errors.join(' | '));
        }
      }
    }
  };

  self.rtParse = function (text) {
    const a = text.indexOf('{'), b = text.lastIndexOf('}');
    if (a < 0 || b < a) throw new Error('The AI answer was not in the expected format. Try again.');
    try { return JSON.parse(text.slice(a, b + 1)); } catch (e) { throw new Error('The AI answer was cut off or malformed. Try again.'); }
  };

  // ---- YouTube search without any API key: the results page carries its data as JSON ----
  function extractJSON(html, marker) {
    const i = html.indexOf(marker); if (i < 0) return null;
    const s = html.indexOf('{', i); let depth = 0, inStr = false, esc = false;
    for (let j = s; j < html.length; j++) {
      const c = html[j];
      if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; }
      else if (c === '"') inStr = true;
      else if (c === '{') depth++;
      else if (c === '}') { depth--; if (!depth) { try { return JSON.parse(html.slice(s, j + 1)); } catch (e) { return null; } } }
    }
    return null;
  }
  const secs = t => (t || '').split(':').map(Number).reduce((a, b) => a * 60 + (b || 0), 0);
  const txt = o => !o ? '' : o.simpleText || (o.runs || []).map(r => r.text).join('');
  // Returns up to 20 regular videos: { id, title, channel, len (seconds), views, age, snip }
  self.rtSearch = async function (query, { anonymous = false, signal } = {}) {
    const r = await fetch('https://www.youtube.com/results?search_query=' + encodeURIComponent(query) + '&sp=EgIQAQ%253D%253D&hl=en', { credentials: anonymous ? 'omit' : 'same-origin', signal });
    if (!r.ok) throw new Error('YouTube search failed (' + r.status + ')');
    const html = await r.text(), data = extractJSON(html, 'var ytInitialData = ') || extractJSON(html, 'ytInitialData = ');
    if (!data) throw new Error('Could not read the YouTube results page.');
    const out = [], seen = new Set();
    (function walk(o) {
      if (!o || typeof o !== 'object') return;
      if (o.videoRenderer && o.videoRenderer.videoId) {
        const v = o.videoRenderer;
        if (!seen.has(v.videoId)) {
          seen.add(v.videoId);
          out.push({ id: v.videoId, title: txt(v.title), channel: txt(v.ownerText), len: secs(txt(v.lengthText)), views: txt(v.viewCountText), age: txt(v.publishedTimeText), snip: txt((v.detailedMetadataSnippets || [])[0] && v.detailedMetadataSnippets[0].snippetText) });
        }
        return;
      }
      for (const k in o) walk(o[k]);
    })(data);
    return out.filter(v => v.len > 0);
  };
})();

const R = { data: new Map(), busy: new Set(), failed: new Map(), offered: new Set(), known: new Set() };
const recapCheckKey = (id, i) => `recap-known:${id}:${i}`;

function refreshRecap(id) {
  if (S.tab === 'now' && S.now?.id === id && S.nowTab === 'recap' && !S.quiz) render();
}

async function loadRecap({ id, cachedOnly = false } = {}) {
  id ||= S.now?.id;
  if (!id || R.busy.has(id) || R.data.has(id)) return;
  R.busy.add(id); R.failed.delete(id); refreshRecap(id);
  try {
    const key = 'recap:' + id;
    let recap = (await get(key))[key];
    if (!recap?.items?.length && !cachedOnly) {
      const n = S.now;
      if (n?.id === id && useYouTubeAsk(n)) {
        const text = await askWatchVideo(n, `Create a brief self-check checklist for this video in ${askLanguage()}. Return only JSON { "items": [{ "t": number of seconds, "question": "one short question", "answer": "short answer" }] }. Give 4–8 checks based on different parts of the video. Use only the video.`);
        const result = rtParse(text);
        const items = (Array.isArray(result.items) ? result.items : []).filter(item => item &&
          Number.isFinite(Number(item.t)) && typeof item.question === 'string' && item.question.trim())
          .slice(0, 12).map(item => ({
            t: Math.min(n.dur || Infinity, Math.max(0, Number(item.t))),
            question: item.question.trim().slice(0, 250),
            answer: String(item.answer || '').trim().slice(0, 480)
          })).sort((a, b) => a.t - b.t);
        if (items.length) { recap = { items }; await set({ [key]: recap }); }
      } else {
        recap = await chrome.runtime.sendMessage({ type: 'lesson-recap', id });
      }
    }
    if (cachedOnly && !recap?.items?.length) return;
    if (!recap?.items?.length) throw new Error(recap?.error || 'The checklist could not be built.');
    const checks = await get(recap.items.map((_, i) => recapCheckKey(id, i)));
    for (const [key, known] of Object.entries(checks)) if (known) R.known.add(key);
    R.data.set(id, recap);
  } catch (error) { R.failed.set(id, error.message); }
  finally { R.busy.delete(id); refreshRecap(id); }
}

function offerRecap(now) {
  if (!now?.ended || now.verdict !== 'yes' || !S.v[now.id] || R.offered.has(now.id)) return;
  R.offered.add(now.id);
  if (S.tab === 'now') S.nowTab = 'recap';
  loadRecap({ id: now.id, cachedOnly: S.settings.background_ai !== true || useYouTubeAsk(now) });
}

function recapStatus(id, item, index, items) {
  if (R.known.has(recapCheckKey(id, index))) return ['known', 'Understood'];
  const checkpoints = S.prep?.checkpoints || [], results = S.v[id]?.cpDone || {};
  if (checkpoints.some((cp, i) => Math.abs(cp.t - item.t) <= 35 && results[i]?.c < results[i]?.n)) return ['revisit', 'Missed checkpoint nearby'];
  const w = S.w[id], t = item.t;
  const end = Math.min(w?.dur || S.now.dur || t + 45, items.slice(index + 1).find(next => next.t > t)?.t || t + 45, t + 45);
  if (w?.buckets && end > t) {
    const buckets = new Set(w.buckets), first = Math.floor(t / 10), last = Math.max(first, Math.ceil(end / 10) - 1);
    let seen = 0;
    for (let position = first; position <= last; position++) if (buckets.has(position)) seen++;
    if (seen / (last - first + 1) < .5) return ['revisit', 'Section mostly skipped'];
  }
  return ['practice', 'Check your understanding'];
}

function recapView(id) {
  if (R.busy.has(id)) return '<section class="card lesson-recap"><h2>What did you take away?</h2><p class="small" role="status">Reading the lesson transcript and preparing a checklist…</p></section>';
  const recap = R.data.get(id);
  if (!recap) return `<section class="card lesson-recap"><h2>What did you take away?</h2>${R.failed.has(id) ? `<p class="small" role="status">${esc(R.failed.get(id))}</p>` : '<p class="small">Check the main ideas and see where to go back.</p>'}<button class="btn pri" data-act="loadRecap">${R.failed.has(id) ? 'Try again' : 'Build the checklist'}</button></section>`;
  const rows = recap.items.map((item, index) => ({ item, index, status: recapStatus(id, item, index, recap.items) }));
  const known = rows.filter(row => row.status[0] === 'known').length;
  const ordered = [...rows.filter(row => row.status[0] === 'revisit'), ...rows.filter(row => row.status[0] !== 'revisit')];
  return `<section class="card lesson-recap"><div class="row between"><h2>What did you take away?</h2><span class="small">${known} of ${rows.length} understood</span></div>
    <div class="bar" role="progressbar" aria-label="Ideas understood" aria-valuenow="${known}" aria-valuemax="${rows.length}"><i style="width:${Math.round(100 * known / rows.length)}%"></i></div>
    ${known === rows.length ? '<p class="recap-complete" role="status">You’ve checked every idea in this lesson.</p>' : '<p class="small">Try each question from memory, then reveal the answer or revisit that part.</p>'}
    <ul class="recap-list">${ordered.map(({ item, index, status: [kind, label] }) => `<li class="recap-item">
      <div class="row between"><span class="recap-status ${kind}">${label}</span><button class="btn" data-act="seek" data-t="${item.t}" title="Revisit this part">${clock(item.t)} ↗</button></div>
      <strong>${esc(item.question)}</strong>${item.answer ? `<details class="recap-answer"><summary>Show answer</summary><p>${esc(item.answer)}</p></details>` : ''}
      <button class="btn" data-act="toggleRecapKnown" data-id="${id}" data-index="${index}" aria-pressed="${kind === 'known'}">${kind === 'known' ? 'Mark for another check' : 'I understand this'}</button></li>`).join('')}</ul></section>`;
}

const recapActions = {
  loadRecap,
  async toggleRecapKnown({ id, index }) {
    const key = recapCheckKey(id, index);
    await set({ [key]: !R.known.has(key) });
    refreshRecap(id);
  }
};

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  for (const [key, value] of Object.entries(changes)) {
    if (key.startsWith('recap-known:')) {
      if (value.newValue) R.known.add(key); else R.known.delete(key);
      refreshRecap(key.split(':')[1]);
    }
  }
});

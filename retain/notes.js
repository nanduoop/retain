// Timestamped notes and recall practice. Note writes are serialized in the worker.
const N = {
  records: new Map(), drafts: new Map(), mode: 'practice', filter: '', edit: null,
  revealed: null, dueCount: 0, capturing: false, saving: false
};
const notePrefix = 'note:';
const noteDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function updateNote(key, note) {
  const id = key.slice(notePrefix.length);
  if (/^[\da-f-]{36}$/.test(id) && note && typeof note.text === 'string' && typeof note.prompt === 'string' &&
      /^[\w-]{11}$/.test(note.videoId) && Number.isSafeInteger(note.time) && Number.isFinite(note.dueAt)) {
    N.records.set(id, { ...note, id });
  } else N.records.delete(id);
}

async function loadNotes() {
  const storage = chrome.storage.local;
  const keys = storage.getKeys ? (await storage.getKeys()).filter(k => k.startsWith(notePrefix)) : null;
  const items = await storage.get(keys);
  for (const [key, note] of Object.entries(items)) if (key.startsWith(notePrefix)) updateNote(key, note);
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  const keys = Object.keys(changes).filter(k => k.startsWith(notePrefix));
  if (!keys.length) return;
  for (const key of keys) updateNote(key, changes[key].newValue);
  patchNoteResults();
  refreshReviewQueue(true);
});

function noteUrl(note) {
  return `https://www.youtube.com/watch?v=${note.videoId}&t=${note.time}s`;
}

function noteSource(note) {
  return `<a class="note-source" href="${esc(noteUrl(note))}" target="_blank" rel="noopener" title="Open video at ${clock(note.time)}">${clock(note.time)}</a>`;
}

function noteFields(note, target) {
  return `<label>Note<textarea data-note-target="${target}" data-note-field="text" maxlength="4000" placeholder="What would you want to remember?">${esc(note.text)}</textarea></label>
    <label><span>Recall question (optional)</span><input type="text" data-note-target="${target}" data-note-field="prompt" maxlength="300" value="${esc(note.prompt)}" placeholder="Ask a question your note answers"></label>`;
}

function captureView(now) {
  if (!/^[\w-]{11}$/.test(now.id)) return '';
  const draft = N.drafts.get(now.id);
  if (!draft) return '<div class="row note-actions"><button class="btn" data-act="startNote">Take timestamped note</button></div>';
  return `<section class="note-editor"><h3>Note at ${clock(draft.source.time)}</h3>${noteFields(draft, now.id)}
    <div class="row"><button class="btn pri" data-act="saveNote" data-video="${now.id}">Save note</button><button class="btn" data-act="cancelNote" data-video="${now.id}">Cancel</button></div></section>`;
}

async function startNote() {
  const videoId = S.now?.id;
  if (!videoId || N.capturing || N.drafts.has(videoId)) return;
  N.capturing = true;
  try {
    await run('Reading the video timestamp…', async () => {
      const tab = (Q.has('embed') && await chrome.tabs.getCurrent()) || await ytTab();
      let source;
      try { if (tab) source = await chrome.tabs.sendMessage(tab.id, { type: 'note-position', id: videoId }); } catch (e) {}
      if (!source || source.videoId !== videoId) throw new Error('Play or pause this video on its page, then try taking a note again.');
      N.drafts.set(videoId, { source, text: '', prompt: '' });
    });
    focusNoteField(videoId);
  } finally { N.capturing = false; }
}

function focusNoteField(target) {
  $(`[data-note-target="${target}"][data-note-field="text"]`)?.focus();
}

document.addEventListener('input', e => {
  if (e.target.id === 'noteFilter') {
    N.filter = e.target.value;
    patchNoteResults();
    return;
  }
  const { noteTarget, noteField } = e.target.dataset;
  if (!noteField) return;
  const draft = noteTarget === 'edit' ? N.edit : N.drafts.get(noteTarget);
  if (draft) draft[noteField] = e.target.value;
});

async function writeNote(label, data, done) {
  if (N.saving) return;
  N.saving = true;
  try {
    await run(label, async () => {
      const reply = await chrome.runtime.sendMessage({ type: 'change-note', ...data });
      if (!reply?.ok) throw new Error(reply?.error || 'Could not save the change. Try again.');
      done();
    });
  } finally { N.saving = false; }
}

function saveNote({ video }) {
  const draft = N.drafts.get(video);
  if (!draft) return;
  return writeNote('Saving note…', { action: 'save', ...draft }, () => {
    N.drafts.delete(video);
    const message = $('#msg');
    S.keepMsg = true; message.textContent = 'Note saved. Find it in Review → Notes.';
  });
}

function editNote({ id }) {
  const note = N.records.get(id);
  if (!note) return;
  N.edit = { id, revision: note.revision, text: note.text, prompt: note.prompt, deleting: false };
  render();
  focusNoteField('edit');
}

function saveNoteEdit() {
  if (N.edit) return writeNote('Saving note…', { action: 'save', ...N.edit }, () => { N.edit = null; });
}

function deleteNote() {
  if (!N.edit) return;
  if (!N.edit.deleting) { N.edit.deleting = true; render(); $('#confirmNoteDelete')?.focus(); return; }
  const { id, revision } = N.edit;
  return writeNote('Deleting note…', { action: 'delete', id, revision }, () => { N.edit = null; });
}

function reviewDue() {
  const now = Date.now();
  return [...N.records.values()].filter(note => note.prompt && note.dueAt <= now).sort((a, b) => a.dueAt - b.dueAt);
}

function reviewQueue(due = reviewDue()) {
  N.dueCount = due.length;
  const revealed = due.find(note => note.revision === N.revealed);
  const note = revealed || due[0];
  if (!note) {
    const hasCards = [...N.records.values()].some(item => item.prompt);
    return `<h3>Recall practice</h3><p class="title" tabindex="-1" id="recallQuestion">${hasCards ? 'You’re caught up' : 'No recall cards yet'}</p><p class="small">${hasCards ? 'Your next review time is listed next to each card in Notes.' : 'Add a recall question when you take a note. The note becomes the answer you’ll practice remembering.'}</p>`;
  }
  return `<div class="row between"><h3>Recall practice</h3><span class="small">${due.length} due</span></div>
    <p class="title note-body" id="recallQuestion" tabindex="-1">${esc(note.prompt)}</p>` + (revealed
    ? `<p class="answer note-body" tabindex="-1" id="recallAnswer">${esc(note.text)}</p><p class="small">${noteSource(note)} · ${esc(note.title || note.videoId)}</p>
       <div class="row"><button class="btn" data-act="rateNote" data-rating="again" data-id="${note.id}">Again in 10 min</button><button class="btn pri" data-act="rateNote" data-rating="remembered" data-id="${note.id}">Remembered</button></div>`
    : `<p class="small">Try answering from memory first.</p><button class="btn pri" data-act="revealNote" data-id="${note.id}">Show answer</button>`);
}

function refreshReviewQueue(force = false) {
  const root = $('#reviewQueue');
  if (!root) return;
  const due = reviewDue();
  if (force || due.length !== N.dueCount) root.innerHTML = reviewQueue(due);
}

setInterval(refreshReviewQueue, 30000);
window.addEventListener('focus', () => refreshReviewQueue());

function revealNote({ id }) {
  const note = N.records.get(id);
  if (!note || note.dueAt > Date.now()) return;
  N.revealed = note.revision;
  refreshReviewQueue(true);
  $('#recallAnswer')?.focus();
}

async function rateNote({ id, rating }) {
  const note = N.records.get(id);
  if (!note || note.revision !== N.revealed) return;
  await writeNote('Scheduling next review…', { action: 'rate', id, revision: note.revision, rating }, () => { N.revealed = null; });
  $('#recallQuestion')?.focus();
}

const newestNotes = () => [...N.records.values()].sort((a, b) => b.created - a.created);

function noteResults() {
  const words = N.filter.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = newestNotes().filter(note => {
    const searchable = [note.text, note.prompt, note.title, note.channel].join(' ').toLowerCase();
    return words.every(word => searchable.includes(word));
  });
  if (!matches.length) return `<p class="small">${N.records.size ? 'No notes match your search.' : 'No saved notes yet. Take a timestamped note in the Now tab.'}</p>`;
  return matches.map(note => `<article class="note-entry">
    <div class="title">${esc(note.title || note.videoId)}</div>
    <div class="sub">${noteSource(note)}${note.channel ? ' · ' + esc(note.channel) : ''}</div>
    <p class="note-body">${esc(note.text)}</p>
    ${note.prompt ? `<p class="small note-body"><strong>Recall</strong> ${esc(note.prompt)}<br>${note.dueAt <= Date.now() ? 'Review due' : 'Next review ' + esc(noteDate.format(note.dueAt))}</p>` : ''}
    <button class="btn" data-act="editNote" data-id="${note.id}">Edit note</button></article>`).join('');
}

function patchNoteResults() {
  const results = $('#noteResults');
  if (results) results.innerHTML = noteResults();
  const button = $('[data-act="exportNotes"]');
  if (button) button.disabled = !N.records.size;
}

function viewReview() {
  const tabs = `<div class="seg review-tabs" aria-label="Review sections">${[['practice', 'Practice'], ['notes', 'Notes']].map(([id, label]) =>
    `<button class="${N.mode === id ? 'on' : ''}" aria-pressed="${N.mode === id}" data-act="reviewMode" data-mode="${id}">${label}</button>`).join('')}</div>`;
  if (N.mode === 'practice') return tabs + `<section class="card" id="reviewQueue">${reviewQueue()}</section>`;
  if (N.edit) {
    const edit = N.edit;
    return tabs + (edit.deleting
      ? `<section class="card note-editor"><h3>Delete this note?</h3><p class="small">The note and its review progress will be removed.</p><div class="row"><button class="btn" data-act="keepNote">Keep note</button><button class="btn pri" id="confirmNoteDelete" data-act="deleteNote">Delete note</button></div></section>`
      : `<section class="card note-editor"><h3>Edit note</h3>${noteFields(edit, 'edit')}<div class="row"><button class="btn pri" data-act="saveNoteEdit">Save changes</button><button class="btn" data-act="closeNoteEdit">Cancel</button><button class="btn note-delete" data-act="deleteNote">Delete note</button></div></section>`);
  }
  return tabs + `<section class="card"><div class="row between"><h3>Saved notes</h3><button class="btn" data-act="exportNotes"${N.records.size ? '' : ' disabled'}>Export Markdown</button></div>
    <input type="text" id="noteFilter" aria-label="Search notes" placeholder="Search notes, videos, or channels" value="${esc(N.filter)}"><div id="noteResults">${noteResults()}</div></section>`;
}

function exportNotes() {
  const markdownText = s => String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])).replace(/[\\`*_[\]~#]/g, '\\$&');
  const quote = s => markdownText(s).split(/\r?\n/).map(line => '> ' + line).join('\n');
  const body = newestNotes().map(note => `## ${markdownText(note.title || note.videoId).replace(/\s+/g, ' ')}\n\n[${clock(note.time)}](${noteUrl(note)})\n\n${quote(note.text)}` +
    (note.prompt ? `\n\n**Recall question**\n\n${quote(note.prompt)}` : '')).join('\n\n');
  const url = URL.createObjectURL(new Blob([`# Retain notes\n\n${body}\n`], { type: 'text/markdown;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url; link.download = `retain-notes-${dkey(new Date())}.md`; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

const noteActions = {
  startNote, saveNote, editNote, saveNoteEdit, deleteNote, revealNote, rateNote, exportNotes,
  cancelNote: ({ video }) => { N.drafts.delete(video); render(); $('[data-act="startNote"]')?.focus(); },
  closeNoteEdit: () => { N.edit = null; render(); $('#noteFilter')?.focus(); },
  keepNote: () => { N.edit.deleting = false; render(); focusNoteField('edit'); },
  reviewMode: ({ mode }) => { N.mode = mode; N.revealed = null; render(); $(`[data-mode="${mode}"]`)?.focus(); }
};

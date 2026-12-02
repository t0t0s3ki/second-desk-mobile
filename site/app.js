import { connect, noteMarkdown, notePath } from './model.mjs';
import { createCalendar, dayKey } from './calendar.js';

const $ = id => document.getElementById(id);
const status = $('status');
const destination = $('destination');
const editor = $('note-editor');
const settings = $('mobile-settings');
const editBody = $('edit-body');
const defaults = { theme: 'system', face: 'sans', size: '17', leading: '1.75', weekStart: '0', launch: 'notes', formatBar: 'on' };
const choices = { size: ['16', '17', '19', '21'], leading: ['1.6', '1.75', '1.95'], face: ['sans', 'serif'] };

function loadLocal(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
function saveLocal(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
}
const prefs = { ...defaults, ...loadLocal('second-desk-mobile:settings', {}) };
for (const [key, allowed] of Object.entries(choices)) if (!allowed.includes(String(prefs[key]))) prefs[key] = defaults[key];
let view = prefs.launch === 'calendar' ? 'calendar' : 'notes';
let items = [];
let noteFilter = 'active';
const filterButtons = [...document.querySelectorAll('[data-filter]')];
for (const button of filterButtons) button.addEventListener('click', () => {
  noteFilter = button.dataset.filter;
  for (const option of filterButtons) option.setAttribute('aria-pressed', String(option === button));
  status.textContent = '';
  renderNotes();
});
let editing = null;
const calendar = createCalendar({ onSelect: renderNotes });
const tabButtons = [...document.querySelectorAll('[data-view]')];

const db = new Promise((resolve, reject) => {
  const request = indexedDB.open('second-desk-mobile', 1);
  request.onupgradeneeded = () => request.result.createObjectStore('captures', { keyPath: 'id' });
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
async function captures(mode, operation) {
  const transaction = (await db).transaction('captures', mode);
  const request = operation(transaction.objectStore('captures'));
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(transaction.error);
  });
}
const notes = () => captures('readonly', store => store.getAll());
const createNote = async note => {
  await captures('readwrite', store => store.add(note));
  return note;
};

async function updateNote(id, change) {
  const transaction = (await db).transaction('captures', 'readwrite');
  const store = transaction.objectStore('captures');
  const request = store.get(id);
  let reason, saved;
  request.onsuccess = () => {
    try {
      if (!request.result) throw Error('メモが見つかりません。');
      saved = change(request.result);
      store.put(saved);
    } catch (error) {
      reason = error;
      transaction.abort();
    }
  };
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve(saved);
    transaction.onabort = () => reject(reason || transaction.error);
  });
}

function exportMarkdown(note) {
  const url = URL.createObjectURL(new Blob([noteMarkdown(note)], { type: 'text/markdown;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = notePath(note).split('/').at(-1);
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

const shortDate = new Intl.DateTimeFormat('ja-JP', { month: 'long', day: 'numeric' });
const clock = new Intl.DateTimeFormat('ja-JP', { hour: '2-digit', minute: '2-digit' });
const fullDate = new Intl.DateTimeFormat('ja-JP', { year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' });
function dateLabel(day, relative = false) {
  if (relative) {
    const now = new Date();
    if (day === dayKey(now)) return '今日';
    now.setDate(now.getDate() - 1);
    if (day === dayKey(now)) return '昨日';
  }
  const date = new Date(day + 'T12:00:00');
  return Number.isNaN(date.getTime()) ? day : shortDate.format(date);
}

// 一覧の抜粋では記号を落として、中身だけ見せる
function plainLine(line) {
  return line.replace(/^#{1,6}\s+|^>\s?|^([-*・]|\d+[.)])\s+(\[[ xX]\]\s+)?/, '').replace(/\*\*([^*]+)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1');
}

function makeRow(note) {
  const row = document.createElement('li');
  const open = document.createElement('button');
  open.type = 'button';
  open.id = note.id + '-open';
  open.className = 'mobile-note';
  const [first, ...rest] = note.body.split('\n').map(line => line.trim()).filter(Boolean);
  const title = document.createElement('span');
  title.className = 'mobile-note-title';
  title.textContent = first ? plainLine(first) : '無題';
  open.append(title);
  const text = document.createElement('span');
  text.className = 'mobile-note-excerpt';
  const stamp = new Date(note.createdAt);
  if (!Number.isNaN(stamp.getTime())) {
    const time = document.createElement('time');
    time.dateTime = note.createdAt;
    time.textContent = clock.format(stamp);
    text.append(time);
  }
  text.append(rest.map(plainLine).join(' '));
  open.append(text);
  if (note.sentMarkdown && !note.sent) {
    const state = document.createElement('small');
    state.textContent = '編集を未送信';
    open.append(state);
  }
  open.addEventListener('click', () => openEditor(note));
  row.append(open);
  return row;
}

function saveEditedNote(note, body) {
  return updateNote(note.id, current => {
    if (current.body !== note.body) {
      const error = Error('別の画面で更新されました。');
      error.name = 'NoteConflictError';
      throw error;
    }
    const sentMarkdown = current.sentMarkdown || (current.sent ? noteMarkdown(current) : undefined);
    return { ...current, body, updatedDay: dayKey(), sentMarkdown, sent: false };
  });
}

function renderNotes() {
  const terms = $('find-note').value.trim().normalize('NFKC').toLowerCase().split(/\s+/).filter(Boolean);
  const scope = items.filter(note => view === 'calendar' || noteFilter !== 'archived' ?
    !note.archived && (view === 'calendar' || noteFilter !== 'pinned' || note.pinned) : note.archived);
  const filtered = scope.filter(note => {
    if (view === 'calendar') return note.day === calendar.selected;
    const text = note.body.normalize('NFKC').toLowerCase();
    return terms.every(term => text.includes(term));
  });
  const pinFirst = view === 'notes' && noteFilter === 'active';
  if (pinFirst) filtered.sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));
  const fragment = document.createDocumentFragment();
  let lastDay;
  for (const note of filtered) {
    const groupKey = pinFirst && note.pinned ? 'pinned' : note.day;
    if (view === 'notes' && lastDay !== groupKey) {
      const group = document.createElement('li');
      group.className = 'note-group';
      group.textContent = groupKey === 'pinned' ? 'ピン留め' : dateLabel(note.day, true);
      fragment.append(group);
      lastDay = groupKey;
    }
    fragment.append(makeRow(note));
  }
  $('notes').replaceChildren(fragment);
  const total = $('library-total');
  total.hidden = !scope.length;
  total.textContent = scope.length + '件';
  $('note-count').textContent = view === 'calendar'
    ? dateLabel(calendar.selected) + ' ・ ' + filtered.length + '件'
    : filtered.length ? '' : terms.length ? '一致するメモはありません。' : noteFilter === 'archived' ? 'アーカイブは空です。' :
      noteFilter === 'pinned' ? 'ピン留めしたメモはありません。' : 'まだメモがありません。';
}
async function refreshNotes() {
  items = (await notes()).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  calendar.update(items.filter(note => !note.archived).map(note => note.day), Number(prefs.weekStart));
  renderNotes();
}
function switchView(value) {
  view = value === 'calendar' ? 'calendar' : 'notes';
  $('library-title').textContent = view === 'calendar' ? 'カレンダー' : 'メモ';
  for (const button of tabButtons) button.setAttribute('aria-pressed', String(button.dataset.view === view));
  $('browse-notes').hidden = false;
  $('calendar').hidden = view !== 'calendar';
  $('find-note').hidden = view !== 'notes';
  $('library-filters').hidden = view !== 'notes';
  renderNotes();
}
for (const button of tabButtons) button.addEventListener('click', () => {
  status.textContent = '';
  switchView(button.dataset.view);
});
$('write-new').addEventListener('click', () => openEditor(null, true));
$('find-note').addEventListener('input', renderNotes);
$('calendar').append(calendar.element);


function setFormatOpen(field, open) {
  const bar = $(field + '-format');
  const toggle = document.querySelector('[data-format-toggle="' + field + '"]');
  bar.hidden = !open;
  toggle.setAttribute('aria-expanded', String(open));
}
const formatToggles = [...document.querySelectorAll('[data-format-toggle]')];
for (const button of formatToggles) button.addEventListener('click', () => {
  setFormatOpen(button.dataset.formatToggle, button.getAttribute('aria-expanded') !== 'true');
});

const viewport = window.visualViewport;
function adjustViewport() {
  if (!viewport) return;
  const zoomed = viewport.scale > 1.01;
  const height = zoomed ? window.innerHeight : viewport.height;
  const keyboard = !zoomed && window.innerHeight - height > 120;
  editor.style.setProperty('--visible-height', Math.round(height) + 'px');
  editor.style.setProperty('--visible-top', Math.round(zoomed ? 0 : viewport.offsetTop) + 'px');
  editor.toggleAttribute('data-keyboard', keyboard);
}
viewport?.addEventListener('resize', adjustViewport);
viewport?.addEventListener('scroll', adjustViewport);
window.addEventListener('resize', adjustViewport);
adjustViewport();

function applySettings() {
  const root = document.documentElement;
  root.dataset.theme = prefs.theme;
  root.dataset.face = prefs.face;
  root.style.setProperty('--note-size', Number(prefs.size) + 'px');
  root.style.setProperty('--leading', prefs.leading);
  paint();
  for (const button of formatToggles) {
    button.hidden = prefs.formatBar !== 'on' || (button.dataset.formatToggle === 'edit-body' && !preview.hidden);
    setFormatOpen(button.dataset.formatToggle, !button.hidden);
  }
  calendar.update(items.filter(note => !note.archived).map(note => note.day), Number(prefs.weekStart));
}
$('preferences').addEventListener('click', () => {
  for (const control of settings.querySelectorAll('[data-pref]')) control.value = prefs[control.dataset.pref];
  settings.showModal();
});
settings.addEventListener('change', event => {
  const key = event.target.dataset.pref;
  if (!Object.hasOwn(defaults, key)) return;
  prefs[key] = event.target.value;
  saveLocal('second-desk-mobile:settings', prefs);
  applySettings();
});

function newNote(body) {
  const now = new Date();
  return { id: crypto.randomUUID(), day: dayKey(now), createdAt: now.toISOString(), body, sent: false };
}

// ---------- 本文の下の層（記号を薄く見せる） ----------
const mirror = $('edit-mirror');
const sheetScroll = document.querySelector('.sheet-scroll');
function span(text, cls) {
  if (!cls) return document.createTextNode(text);
  const node = document.createElement('span');
  node.className = cls;
  node.textContent = text;
  return node;
}
function inlineMarks(text, base) {
  const out = [];
  for (const part of text.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/g)) {
    if (!part) continue;
    if (part.length > 4 && part.startsWith('**') && part.endsWith('**')) out.push(span('**', 'mk'), span(part.slice(2, -2), 'hl'), span('**', 'mk'));
    else if (part.length > 2 && part.startsWith('`') && part.endsWith('`')) out.push(span('`', 'mk'), span(part.slice(1, -1), 'code'), span('`', 'mk'));
    else out.push(span(part, base));
  }
  return out;
}
function paintLine(line, inCode) {
  if (inCode || /^(`{3,}|~{3,})/.test(line)) return [span(line, 'code')];
  let m = line.match(/^(#{1,6}\s+)(.*)$/);
  if (m) return [span(m[1], 'mk'), ...inlineMarks(m[2], 'h')];
  m = line.match(/^(\s*)([-*・]|\d+[.)])(\s+)(\[([ xX])\]\s+)?(.*)$/);
  if (m) {
    const done = m[5] && m[5] !== ' ';
    const bullet = /^[-*・]$/.test(m[2]);
    const mark = m[4] ? [span(m[2] + m[3], 'mk-hide'), span(m[4].slice(0, 3), done ? 'box-on' : 'box'), span(m[4].slice(3))]
      : [span(m[2], bullet ? 'bullet' : 'mk'), span(m[3])];
    return [span(m[1]), ...mark, ...(done ? [span(m[6], 'done')] : inlineMarks(m[6]))];
  }
  m = line.match(/^(>\s?)(.*)$/);
  if (m) return [span(m[1], 'qbar'), ...inlineMarks(m[2], 'q')];
  return inlineMarks(line);
}
function fitBody() {
  if (!editor.open || editBody.closest('[hidden]')) return;
  const scrollTop = sheetScroll.scrollTop;
  editBody.style.height = 'auto';
  editBody.style.height = editBody.scrollHeight + 'px';
  if (sheetScroll.scrollTop !== scrollTop) sheetScroll.scrollTop = scrollTop;
}

function paint() {
  if (document.activeElement === editBody || editing?.composing) {
    fitBody();
    return;
  }
  const lines = editBody.value.split('\n');
  const fragment = document.createDocumentFragment();
  let inCode = false;
  const firstLine = lines.findIndex(text => text.trim());
  lines.forEach((line, index) => {
    const fence = /^(`{3,}|~{3,})/.test(line);
    const lead = !inCode && index === firstLine && !/^(#|>|`{3,}|\s*([-*・]|\d+[.)])\s)/.test(line);
    fragment.append(...(lead ? inlineMarks(line, 'lead') : paintLine(line, inCode)));
    if (fence) inCode = !inCode;
    if (index < lines.length - 1) fragment.append('\n');
  });
  fragment.append('​');
  mirror.replaceChildren(fragment);
  fitBody();
}
window.addEventListener('resize', () => { if (editor.open) paint(); });

const scratch = id => 'second-desk-mobile:draft:' + id;
const preview = $('edit-preview');
const previewToggle = $('edit-preview-toggle');

function inlinePreview(node, text) {
  for (const part of text.split(/(\*\*[^*]+\*\*|\x60[^\x60]+\x60)/g)) {
    const tag = part.startsWith('**') && part.endsWith('**') && part.length > 4 ? 'strong' :
      part.startsWith('\x60') && part.endsWith('\x60') && part.length > 2 ? 'code' : '';
    if (!tag) { node.append(part); continue; }
    const span = document.createElement(tag);
    span.textContent = tag === 'strong' ? part.slice(2, -2) : part.slice(1, -1);
    node.append(span);
  }
}

function renderMemo(target, text, update) {
  target.replaceChildren();
  let list = null;
  let code = null;
  const lines = text.split('\n');
  for (const [index, line] of lines.entries()) {
    if (/^(\x60{3,}|~{3,})/.test(line)) {
      if (code) code = null;
      else { code = document.createElement('pre'); target.append(code); }
      list = null;
      continue;
    }
    if (code) { code.append(line + '\n'); continue; }
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    const item = line.match(/^([-*]|\d+\.)\s+(.*)$/);
    if (item) {
      const kind = item[1].endsWith('.') ? 'OL' : 'UL';
      if (list?.tagName !== kind) { list = document.createElement(kind); target.append(list); }
      const li = document.createElement('li');
      const task = item[2].match(/^\[([ xX])\]\s+(.*)$/);
      if (task) {
        const label = document.createElement('label');
        const tick = document.createElement('input');
        tick.type = 'checkbox';
        tick.checked = task[1] !== ' ';
        tick.disabled = !update;
        tick.addEventListener('change', () => {
          lines[index] = line.replace(/\[[ xX]\]/, tick.checked ? '[x]' : '[ ]');
          update?.(lines.join('\n'));
        });
        label.append(tick);
        inlinePreview(label, task[2]);
        li.classList.add('check-preview');
        li.append(label);
      } else inlinePreview(li, item[2]);
      list.append(li);
      continue;
    }
    list = null;
    if (!line.trim()) continue;
    const quote = /^>\s?/.test(line);
    const node = document.createElement(heading ? 'h' + Math.min(heading[1].length + 1, 6) : quote ? 'blockquote' : 'p');
    inlinePreview(node, heading?.[2] ?? line.replace(/^>\s?/, ''));
    target.append(node);
  }
}

function showPreview(show) {
  if (show) renderMemo(preview, editBody.value, value => {
    editBody.value = value;
    editBody.dispatchEvent(new Event('input', { bubbles: true }));
  });
  preview.hidden = !show;
  $('edit-field').hidden = show;
  const tool = document.querySelector('[data-format-toggle="edit-body"]');
  tool.hidden = show || prefs.formatBar !== 'on';
  setFormatOpen('edit-body', !show && prefs.formatBar === 'on');
  previewToggle.textContent = show ? '本文に戻る' : 'Markdownのプレビュー';
  previewToggle.setAttribute('aria-pressed', String(show));
}
previewToggle.addEventListener('click', () => showPreview(preview.hidden));


const editBack = $('edit-close');
const editDone = $('edit-done');
const editState = $('edit-state');
const editStatus = $('edit-status');
const saveCopy = $('edit-save-copy');
const pinNote = $('edit-pin');
const archiveNote = $('edit-archive');

function updateManageActions(note) {
  pinNote.hidden = !note || Boolean(note.archived);
  archiveNote.hidden = !note;
  pinNote.textContent = note?.pinned ? 'ピン留めを外す' : 'ピン留め';
  archiveNote.textContent = note?.archived ? '復元する' : 'アーカイブ';
}

async function changeNoteFlag(key) {
  const session = editing;
  if (!session?.note || pinNote.disabled) return;
  pinNote.disabled = archiveNote.disabled = true;
  try {
    if (!await flushNote(session) || editing !== session) return;
    const value = !session.note[key];
    session.note = await updateNote(session.note.id, current => ({ ...current, [key]: value }));
    $('note-tools').open = false;
    updateManageActions(session.note);
    if (key === 'archived') {
      await leaveNote();
      status.textContent = value ? 'アーカイブしました。' : '一覧に戻しました。';
    } else {
      setState(value ? 'ピン留めしました' : 'ピン留めを外しました', true);
    }
  } catch { showStatus('メモの整理を保存できませんでした。'); }
  finally { pinNote.disabled = archiveNote.disabled = false; }
}
pinNote.addEventListener('click', () => changeNoteFlag('pinned'));
archiveNote.addEventListener('click', () => changeNoteFlag('archived'));
const scrollKey = id => 'second-desk-mobile:position:' + id;
let leaving = false;

let quietTimer;
function setState(text, fade = false) {
  clearTimeout(quietTimer);
  editState.textContent = text;
  editState.classList.remove('is-quiet');
  if (fade) quietTimer = setTimeout(() => editState.classList.add('is-quiet'), 1400);
}

function showStatus(message = '') {
  editStatus.textContent = message;
}

function keepRecovery(session) {
  const value = editBody.value;
  if (session.note && session.note.body === value) {
    saveLocal(scratch(session.note.id), null);
    return true;
  }
  if (session.note) return saveLocal(scratch(session.note.id), {
    base: session.recoveryBase, value,
  });
  return saveLocal(scratch('new'), value ? { seed: session.seed, value } : null);
}

function openEditor(note, focusText = false, recordHistory = true) {
  if (editor.open) return;
  const newDraft = !note && loadLocal(scratch('new'), null);
  const seed = newDraft?.seed ?? newNote('');
  const recoveredNew = !note && newDraft?.seed && items.find(item => item.id === seed.id);
  note ||= recoveredNew || null;
  const recovery = note && loadLocal(scratch(note.id), null);
  const legacyAppend = note && loadLocal(scratch('append:' + note.id), '').trim();
  const draft = recovery?.value ?? (typeof newDraft === 'string' ? newDraft : newDraft?.value) ?? note?.body ?? '';
  const body = legacyAppend ? [draft.trimEnd(), legacyAppend].filter(Boolean).join('\n\n') : draft;
  delete editBody.parentElement.dataset.composing;
  editing = {
    note, seed, recoveryBase: recovery?.base ?? note?.body, conflict: !!(note && recovery && recovery.base !== note.body),
    legacyAppend, timer: undefined, pending: null, composing: false,
  };
  const date = note?.day ?? seed.day;
  editBody.value = body;
  paint();
  editBody.selectionStart = editBody.selectionEnd = 0;
  editDone.hidden = true;
  setState('');
  $('edit-title').textContent = note ? '本文' : '新規メモ';
  updateManageActions(note);
  const stamp = new Date(note?.createdAt ?? seed.createdAt);
  $('edit-date').textContent = Number.isNaN(stamp.getTime()) ? dateLabel(date) : fullDate.format(stamp);
  $('edit-date').dateTime = date;
  $('note-tools').open = false;
  setFormatOpen('edit-body', prefs.formatBar === 'on');
  saveCopy.hidden = !editing.conflict && !note?.sent && !note?.sentMarkdown;
  showStatus(editing.conflict ? '別の画面で更新されています。この書きかけは「別のメモとして保存」で残せます。' :
    body !== (note?.body ?? '') ? '前回の書きかけを開きました。' : '');
  showPreview(false);
  editor.showModal();
  adjustViewport();
  paint(); // 開く前は高さが測れないので、表示してから測り直す
  if (recordHistory) history.pushState({
    ...history.state, secondDeskNote: note?.id ?? seed.id, secondDeskDraft: !note,
  }, '');
  sheetScroll.scrollTop = note ? loadLocal(scrollKey(note.id), 0) : 0;
  if (focusText) {
    editBody.setSelectionRange(body.length, body.length);
    editBody.focus();
    editDone.hidden = document.activeElement !== editBody;
  }
}

function commitNote(session) {
  clearTimeout(session.timer);
  if (session.pending) return session.pending;
  const body = editBody.value;
  if (session.conflict) return Promise.resolve(false);
  if (session.note?.body === body || (!session.note && !body.trim())) return Promise.resolve(true);
  if (!body.trim()) {
    showStatus('本文が空です。元のメモは保存してあります。');
    return Promise.resolve(false);
  }
  setState('保存中');
  session.pending = (async () => {
    try {
      const firstSave = !session.note;
      const note = firstSave
        ? await createNote({ ...session.seed, body })
        : await saveEditedNote(session.note, body);
      session.note = note;
      updateManageActions(note);
      session.recoveryBase = note.body;
      if (session.legacyAppend) saveLocal(scratch('append:' + note.id), '');
      session.legacyAppend = null;
      keepRecovery(session);
      if (firstSave) {
        saveLocal(scratch('new'), null);
        if (history.state?.secondDeskDraft) history.replaceState({
          ...history.state, secondDeskNote: note.id, secondDeskDraft: false,
        }, '');
      }
      setState('保存しました', true);
      showStatus();
      return true;
    } catch (error) {
      if (error.name === 'NoteConflictError') {
        session.conflict = true;
        saveCopy.hidden = false;
      }
      setState('');
      showStatus(session.conflict ? '別の画面で更新されています。この書きかけは「別のメモとして保存」で残せます。' :
        '保存できません。入力はこの画面に残っています。');
      return false;
    } finally {
      session.pending = null;
    }
  })();
  return session.pending;
}

function scheduleSave(session) {
  clearTimeout(session.timer);
  if (!session.composing && !session.conflict) session.timer = setTimeout(() => commitNote(session), 550);
}

editBody.addEventListener('input', () => {
  paint();
  const session = editing;
  if (!session) return;
  editDone.hidden = false;
  if (!keepRecovery(session)) showStatus('書きかけの控えを作れません。本文は画面に残っています。');
  if (session.pending) session.pending.then(() => { if (editing === session) scheduleSave(session); });
  else scheduleSave(session);
});
editBody.addEventListener('focus', () => { editDone.hidden = false; });
editBody.addEventListener('blur', () => paint());
editBody.addEventListener('compositionstart', () => {
  if (!editing) return;
  editing.composing = true;
  clearTimeout(editing.timer);
  editBody.parentElement.dataset.composing = '';
});
editBody.addEventListener('compositionend', () => {
  delete editBody.parentElement.dataset.composing;
  if (!editing) return;
  editing.composing = false;
  paint();
  keepRecovery(editing);
  scheduleSave(editing);
});

// 箇条の続き：Enter で同じ形の次の行を出す。中身の無い行で Enter なら箇条を抜ける。
const listLine = /^(\s*)([-*・]|\d+[.)])(\s+)(\[[ xX]\]\s+)?/;
editBody.addEventListener('keydown', event => {
  if (event.key !== 'Enter' || editing?.composing || event.isComposing || event.keyCode === 229 || event.shiftKey || event.altKey || event.metaKey || event.ctrlKey) return;
  const { selectionStart: start, selectionEnd: end, value } = editBody;
  if (start !== end) return;
  const lineStart = value.lastIndexOf('\n', start - 1) + 1;
  const after = value.indexOf('\n', start);
  const lineEnd = after === -1 ? value.length : after;
  const line = value.slice(lineStart, lineEnd);
  const match = line.match(listLine);
  if (!match || start < lineStart + match[0].length) return;
  event.preventDefault();
  const insert = (text, from, to) => {
    editBody.setSelectionRange(from, to);
    if (!document.execCommand('insertText', false, text)) {
      editBody.setRangeText(text, from, to, 'end');
      editBody.dispatchEvent(new Event('input', { bubbles: true }));
    }
  };
  if (!line.slice(match[0].length).trim()) { insert('', lineStart, lineEnd); return; }
  const [, indent, mark, gap, box] = match;
  const number = mark.match(/^(\d+)([.)])$/);
  const next = number ? Number(number[1]) + 1 + number[2] : mark;
  insert('\n' + indent + next + gap + (box ? '[ ] ' : ''), start, start);
});

async function flushNote(session) {
  if (session.pending) await session.pending;
  return commitNote(session);
}
editDone.addEventListener('click', async () => {
  const session = editing;
  if (!session) return;
  editBody.blur();
  editDone.hidden = true;
  $('note-tools').open = false;
  await flushNote(session);
});
async function leaveNote(fromHistory = false) {
  const session = editing;
  if (!session || leaving) return;
  leaving = true;
  editBack.disabled = true;
  try {
    editBody.blur();
    const saved = await flushNote(session);
    if (!saved && !keepRecovery(session)) {
      if (fromHistory) history.pushState({
        ...history.state, secondDeskNote: session.note?.id ?? session.seed.id, secondDeskDraft: !session.note,
      }, '');
      return;
    }
    const note = session.note;
    if (note) saveLocal(scrollKey(note.id), sheetScroll.scrollTop);
    clearTimeout(session.timer);
    editing = null;
    editor.close();
    if (!fromHistory && history.state?.secondDeskNote) history.back();
    if (note) {
      await refreshNotes();
      $(note.id + '-open')?.focus({ preventScroll: true });
    }
  } finally {
    editBack.disabled = false;
    leaving = false;
  }
}
editBack.addEventListener('click', () => leaveNote());
editor.addEventListener('cancel', event => {
  event.preventDefault();
  void leaveNote();
});
function restoreOpenNote() {
  const id = history.state?.secondDeskNote;
  if (!id) return;
  const note = items.find(item => item.id === id);
  if (note || history.state.secondDeskDraft) openEditor(note ?? null, false, false);
}
window.addEventListener('popstate', () => {
  if (editor.open) void leaveNote(true);
  else restoreOpenNote();
});
$('edit-export').addEventListener('click', () => {
  if (editing && editBody.value.trim()) exportMarkdown({ ...(editing.note ?? editing.seed), body: editBody.value });
});
saveCopy.addEventListener('click', async () => {
  const session = editing;
  const body = editBody.value;
  if (!session || !body.trim()) return;
  if (session.pending) await session.pending;
  if (editing !== session || leaving) return;
  saveCopy.disabled = true;
  try {
    const note = await createNote(newNote(body));
    if (session.note) {
      saveLocal(scratch(session.note.id), null);
      saveLocal(scratch('append:' + session.note.id), '');
    }
    session.note = note;
    session.recoveryBase = body;
    if (history.state?.secondDeskNote) history.replaceState({
      ...history.state, secondDeskNote: note.id, secondDeskDraft: false,
    }, '');
    session.legacyAppend = null;
    session.conflict = false;
    saveCopy.hidden = true;
    $('note-tools').open = false;
    setState('別のメモに保存しました', true);
    showStatus();
  } catch { showStatus('別のメモとして保存できません。'); }
  finally { saveCopy.disabled = false; }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && editing) {
    if (editing.note) saveLocal(scrollKey(editing.note.id), sheetScroll.scrollTop);
    keepRecovery(editing);
    if (!editing.composing) void flushNote(editing);
  }
});

function formatText(field, action) {
  field.focus();
  let start = field.selectionStart, end = field.selectionEnd;
  let text;
  if (action === 'bold') {
    const selection = field.value.slice(start, end);
    if (selection.includes('\n')) return;
    text = '**' + selection + '**';
  } else {
    const value = field.value;
    start = start === 0 ? 0 : value.lastIndexOf('\n', start - 1) + 1;
    const last = end > start && value[end - 1] === '\n' ? end - 1 : end;
    const next = value.indexOf('\n', last);
    end = next === -1 ? value.length : next;
    const lines = value.slice(start, end).split('\n');
    const prefix = action === 'heading' ? '## ' : action === 'quote' ? '> ' : action === 'check' ? '- [ ] ' : '- ';
    const strip = action === 'number' ? /^\d+\.\s/ : action === 'check' ? /^-\s\[[ xX]\]\s/ : null;
    const remove = lines.every(line => strip ? strip.test(line) : line.startsWith(prefix));
    text = lines.map((line, i) => {
      if (remove) return strip ? line.replace(strip, '') : line.slice(prefix.length);
      return (action === 'number' ? i + 1 + '. ' : prefix) + line;
    }).join('\n');
  }
  field.setSelectionRange(start, end);
  if (!document.execCommand('insertText', false, text)) {
    field.setRangeText(text, start, end, 'end');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  }
  if (action === 'bold') field.setSelectionRange(start + 2, end + 2);
}

for (const toolbar of document.querySelectorAll('[data-format-for]')) {
  const field = $(toolbar.dataset.formatFor);
  toolbar.addEventListener('mousedown', event => { if (event.target.closest('button')) event.preventDefault(); });
  toolbar.addEventListener('click', event => {
    const button = event.target.closest('[data-format-text]');
    if (button && !editing?.composing) formatText(field, button.dataset.formatText);
  });
}

$('connect').addEventListener('click', () => {
  settings.close();
  $('transfer-status').textContent = '';
  destination.showModal();
});
$('close').addEventListener('click', () => destination.close());
destination.addEventListener('close', () => { $('token').value = ''; });
$('transfer').addEventListener('submit', async event => {
  event.preventDefault();
  const result = $('transfer-status');
  const button = $('send');
  button.disabled = true;
  let sent = 0;
  try {
    const queued = (await notes()).filter(note => !note.sent);
    if (!queued.length) {
      result.textContent = '未送信のメモはありません。';
      return;
    }
    const sender = await connect({ repo: $('repo').value.trim(), branch: $('branch').value.trim(), token: $('token').value.trim() });
    for (const note of queued) {
      result.textContent = '送信中 ' + (sent + 1) + ' / ' + queued.length;
      const { text, target } = await sender(note);
      await updateNote(note.id, current => ({
        ...current, sent: current.body === note.body && current.updatedDay === note.updatedDay,
        sentMarkdown: text, sentTarget: target,
      }));
      sent++;
    }
    result.textContent = sent + '件をVaultに送りました。';
  } catch (error) {
    result.textContent = (sent ? sent + '件送信済み。' : '') + error.message;
  } finally {
    button.disabled = false;
    await refreshNotes().catch(() => {});
  }
});

applySettings();
switchView(view);
refreshNotes().then(() => {
  restoreOpenNote();
  if (prefs.launch === 'write' && !editor.open) openEditor(null);
}).catch(() => {
  status.textContent = 'この端末の保存領域を開けません。';
});
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});

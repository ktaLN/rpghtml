'use strict';
/* [SEC:CLOUD] Nuvem: criptografia, Firebase, NPCs, salvar/abrir ficha e sincronização
   Arquivo: js/cloud.js (dividido de js/fichas.js; ordem de carregamento importa) */
/* =====================================================================
   NUVEM — Firebase Realtime Database (plano grátis, sem cartão)
   - Cada ficha é uma linha do tempo append-only de revisões criptografadas.
   - PJ: criptografada com a senha do jogador (PBKDF2 + AES-GCM). O mestre
     guarda a senha de cada PJ cifrada com a chave-mestre, para abrir e editar
     qualquer ficha sem digitar senha.
   - NPC: criptografado só com a chave-mestre; jogador não consegue abrir.
   - A chave-mestre vive no endereço do mestre (#m=...) e fica só no aparelho
     dele (localStorage). O site publicado não contém a chave.
   ===================================================================== */
const DB_URL = 'https://multipunk-fichas-default-rtdb.firebaseio.com';
const PBKDF2_ITER = 120000;
const MP = { master: false, masterKey: null, masterAes: null, metaPlayers: {}, npcs: {}, publicPlayers: {}, masterMeta: null };
let session = null, loadingSheet = false, savingNow = false, pollTimer = null, lastSavedAt = null;

const te = new TextEncoder(), td = new TextDecoder();
// [FN:b64u]
function b64u(buf) {
  let s = '';
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
// [FN:unb64u]
function unb64u(s) {
  s = String(s).replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const bin = atob(s);
  const b = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
  return b;
}
// [FN:esc]
function esc(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
// [FN:randBytes]
function randBytes(n) { const b = new Uint8Array(n); crypto.getRandomValues(b); return b; }
// [FN:randToken]
function randToken(n) { return b64u(randBytes(n)); }
// [FN:slugify]
function slugify(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'npc';
}
// [FN:aesImportRaw]
async function aesImportRaw(bytes) {
  return crypto.subtle.importKey('raw', bytes, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}
// [FN:derivePlayerKey]
async function derivePlayerKey(password, saltB64) {
  const base = await crypto.subtle.importKey('raw', te.encode(String(password)), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: unb64u(saltB64), iterations: PBKDF2_ITER, hash: 'SHA-256' },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
// [FN:encStr]
async function encStr(str, key) {
  const iv = randBytes(12);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, te.encode(String(str)));
  return b64u(iv) + '.' + b64u(ct);
}
// [FN:decStr]
async function decStr(str, key) {
  try {
    const parts = String(str).split('.');
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64u(parts[0]) }, key, unb64u(parts[1]));
    return td.decode(pt);
  } catch (e) { return null; }
}
// [FN:encJson]
async function encJson(obj, key) { return encStr(JSON.stringify(obj), key); }
// [FN:decJson]
async function decJson(str, key) {
  const s = await decStr(str, key);
  if (s == null) return null;
  try { return JSON.parse(s); } catch (e) { return null; }
}

// [FN:dbGet]
async function dbGet(path) {
  const r = await fetch(DB_URL + path + '.json', { cache: 'no-store' });
  if (!r.ok) throw new Error('GET ' + path + ' ' + r.status);
  return r.json();
}
// [FN:dbPut]
async function dbPut(path, val) {
  const r = await fetch(DB_URL + path + '.json', {
    method: 'PUT', headers: { 'Content-Type': 'text/plain;charset=UTF-8' }, body: JSON.stringify(val)
  });
  if (!r.ok) throw new Error((await r.text()) || ('PUT ' + r.status));
}
// [FN:dbPost]
async function dbPost(path, val) {
  const r = await fetch(DB_URL + path + '.json', {
    method: 'POST', headers: { 'Content-Type': 'text/plain;charset=UTF-8' }, body: JSON.stringify(val)
  });
  if (!r.ok) throw new Error((await r.text()) || ('POST ' + r.status));
  const j = await r.json();
  return j && j.name;
}
// [FN:dbDelete]
async function dbDelete(path) {
  const r = await fetch(DB_URL + path + '.json', { method: 'DELETE' });
  if (!r.ok) throw new Error((await r.text()) || ('DELETE ' + r.status));
}
// [FN:listRevs]
async function listRevs(id) {
  const r = await fetch(DB_URL + '/revs/' + encodeURIComponent(id) + '.json?shallow=true', { cache: 'no-store' });
  if (!r.ok) throw new Error('list ' + r.status);
  const txt = await r.text();
  if (!txt || txt === 'null') return [];
  let j = null;
  try { j = JSON.parse(txt); } catch (e) { return []; }
  return j ? Object.keys(j).sort().reverse() : [];
}
// [FN:findLatestDecrypt]
async function findLatestDecrypt(id, key, field) {
  const keys = await listRevs(id);
  if (!keys.length) throw new Error('ficha ainda não tem conteúdo salvo');
  for (const k of keys.slice(0, 8)) {
    const rev = await dbGet('/revs/' + encodeURIComponent(id) + '/' + encodeURIComponent(k));
    if (!rev || typeof rev[field] !== 'string') continue;
    const sheet = await decJson(rev[field], key);
    if (sheet && sheet.character) return { sheet: sheet, key: k, rev: rev };
  }
  throw new Error('não consegui abrir a ficha (senha errada ou trocada pelo mestre)');
}
// [FN:purgeExpiredNpcs]
async function purgeExpiredNpcs() {
  const now = Date.now();
  let n = 0;
  for (const [id, info] of Object.entries(MP.npcs || {})) {
    if (!info || !info.deletedAt || (now - info.deletedAt) <= NPC_TRASH_MS) continue;
    try { await dbDelete('/meta/npcs/' + encodeURIComponent(id)); delete MP.npcs[id]; n++; }
    catch (e) { console.warn(e); }
  }
  return n;
}
// [FN:trashNpc]
async function trashNpc(id) {
  const n = MP.npcs[id];
  if (!n || n.deletedAt) return;
  const upd = { id: id, name: n.name || id, deletedAt: Date.now() };
  await dbPut('/meta/npcs/' + encodeURIComponent(id), upd);
  MP.npcs[id] = upd;
  const open = tabs.filter((t) => t.session && t.session.id === id && t.session.kind === 'npc');
  if (open.length) {
    open.forEach((t) => { const i = tabs.findIndex((x) => x.id === t.id); if (i >= 0) tabs.splice(i, 1); });
    renderTabs(); saveMeta();
  }
  toast('NPC movido para a lixeira.');
}
// [FN:restoreNpc]
async function restoreNpc(id) {
  const n = MP.npcs[id];
  if (!n) return;
  const upd = { id: id, name: n.name || id };
  await dbPut('/meta/npcs/' + encodeURIComponent(id), upd);
  MP.npcs[id] = upd;
  toast('NPC restaurado.');
}
// [FN:deleteNpcForever]
async function deleteNpcForever(id) {
  const n = MP.npcs[id];
  if (!n) return;
  await dbDelete('/meta/npcs/' + encodeURIComponent(id));
  delete MP.npcs[id];
  toast('NPC excluído.');
}

// [FN:refreshMeta]
async function refreshMeta() {
  const [mp, mn, pub, mm] = await Promise.all([
    dbGet('/meta/players'), dbGet('/meta/npcs'), dbGet('/public/players'), dbGet('/meta/master')
  ]);
  MP.metaPlayers = mp || {};
  MP.npcs = mn || {};
  MP.publicPlayers = pub || {};
  MP.masterMeta = mm || null;
}
// [FN:hydratePhoto]
async function hydratePhoto(sheet) {
  const ch = sheet && sheet.character;
  const ph = ch && ch.photo;
  if (!ph || !ph.data || typeof ph.data !== 'object' || !ph.data.blob) return null;
  const ref = ph.data;
  const blobStr = await dbGet('/blobs/' + encodeURIComponent(ref.blob));
  const k = await aesImportRaw(unb64u(ref.key));
  const parts = String(blobStr).split('.');
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64u(parts[0]) }, k, unb64u(parts[1]));
  ph.data = td.decode(pt);
  return { ref: ref, url: ph.data };
}

// [FN:hhmm]
function hhmm(d) {
  const p = (v) => String(v).padStart(2, '0');
  return p(d.getHours()) + ':' + p(d.getMinutes());
}
// [FN:setSyncStatus]
function setSyncStatus(txt) { const el = $('#syncStatus'); if (el) el.textContent = txt || ''; }

// [SEC:CLOUD-SAVE]
/* ---------- Salvar na nuvem ---------- */
// [FN:cloudSave]
function cloudSave(sheet, s, seq) {
  if (!s) return;
  if (s.saving) { s.pendingSave = true; s.pendingSheet = sheet; s.pendingSeq = seq; return; }
  s.saving = true;
  s.pendingSave = false;
  if (session === s) setSyncStatus('salvando…');
  doCloudSave(s, sheet, seq).then(() => {
    s.saving = false;
    if (s.pendingSave) {
      const sh = s.pendingSheet, sq = s.pendingSeq;
      s.pendingSave = false; s.pendingSheet = null;
      cloudSave(sh, s, sq);
    }
  }).catch((err) => {
    s.saving = false;
    console.error(err);
    s.dirty = true;
    if (session === s) {
      setSyncStatus('erro ao salvar');
      toast('Não consegui salvar (' + err.message + '). Tentando de novo…', 'warn');
    }
    s.pendingSave = true; s.pendingSheet = sheet; s.pendingSeq = seq;
    setTimeout(() => {
      if (s.pendingSave && !s.saving) {
        const sh = s.pendingSheet, sq = s.pendingSeq;
        s.pendingSave = false; s.pendingSheet = null;
        cloudSave(sh, s, sq);
      }
    }, 4000);
  });
}
// [FN:doCloudSave]
async function doCloudSave(s, sheet, seq) {
  const ch = sheet.character || (sheet.character = {});
  const ph = ch.photo || (ch.photo = {});
  if (typeof ph.data === 'string' && ph.data) {
    let ref = (s.photoUrl === ph.data && s.photoRef) ? s.photoRef : null;
    if (!ref) {
      const rawKey = randBytes(32);
      const ik = await aesImportRaw(rawKey);
      const iv = randBytes(12);
      const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, ik, te.encode(ph.data));
      const hb = new Uint8Array(await crypto.subtle.digest('SHA-256', ct));
      let hash = '';
      for (let i = 0; i < 12; i++) hash += hb[i].toString(16).padStart(2, '0');
      await dbPut('/blobs/' + hash, b64u(iv) + '.' + b64u(ct));
      ref = { blob: hash, key: b64u(rawKey) };
      s.photoRef = ref; s.photoUrl = ph.data;
    }
    ph.data = ref;
  } else if (ph.data == null) {
    s.photoRef = null; s.photoUrl = null;
  }
  const at = Date.now();
  const revKey = String(at).padStart(13, '0') + '-' + b64u(randBytes(3));
  const rev = { v: 1, at: at, by: s.master ? 'master' : 'player' };
  if (s.kind === 'pj') rev.enc = await encJson(sheet, s.playerAes);
  else rev.menc = await encJson(sheet, MP.masterAes);
  await dbPut('/revs/' + encodeURIComponent(s.id) + '/' + revKey, rev);
  s.lastKey = revKey;
  s.dirty = (s.editSeq || 0) !== seq;
  if (session === s) {
    lastSavedAt = at;
    setSyncStatus('salvo ' + hhmm(new Date(at)));
  }
}

// [SEC:CLOUD-OPEN]
/* ---------- Abrir ficha / sessão ---------- */
// [FN:emptyCharacter]
function emptyCharacter() { return {}; }
// [FN:prepareSheet]
async function prepareSheet(sess, sheetOrChar) {
  let sheet = sheetOrChar;
  if (sheet && !sheet.character) sheet = { type: APP_TYPE, character: sheet };
  session = sess;
  sess.photoRef = null; sess.photoUrl = null;
  sess.saving = false; sess.dirty = false; sess.pendingSave = false;
  sess.editSeq = 0;
  loadingSheet = true;
  try {
    if (sheet && sheet.character) {
      const ph = await hydratePhoto(sheet);
      if (ph) { sess.photoRef = ph.ref; sess.photoUrl = ph.url; }
      applyState(sheet.character);
    } else {
      applyState(emptyCharacter());
    }
  } finally { loadingSheet = false; }
  return sheet;
}
// [FN:openSession]
async function openSession(sess, sheetOrChar) {
  if (sess && sess.master) {
    const existing = tabs.find((t) => t.session && t.session.id === sess.id && t.session.kind === sess.kind);
    if (existing) {
      if (existing.id === activeTabId && session) { closeModals(); return; }
      if (session) {
        const cur = currentTab();
        if (cur) cur.pane = sheetPane;
        persistNow();
      }
      closeModals();
      activeTabId = existing.id;
      activateTab(existing);
      saveMeta();
      return;
    }
    if (session) {
      const cur = currentTab();
      if (cur) cur.pane = sheetPane;
      persistNow();
    }
    const sheet = await prepareSheet(sess, sheetOrChar);
    const t = { id: newId(), name: sess.name, state: snapshot(), session: sess, pane: 'ficha' };
    tabs.push(t);
    activeTabId = t.id;
    t.name = tabName(t.state) || sess.name;
    activateTab(t);
    saveMeta();
    return;
  }
  /* jogador: uma aba só */
  tabs.length = 0;
  const sheet = await prepareSheet(sess, sheetOrChar);
  const t = { id: newId(), name: sess.name, state: snapshot(), session: sess, pane: 'ficha' };
  tabs.push(t);
  activeTabId = t.id;
  t.name = tabName(t.state) || sess.name;
  activateTab(t);
  saveMeta();
}

// [SEC:CLOUD-POLL]
/* ---------- Sincronização ao vivo (consulta a cada 6 s) ---------- */
// [FN:startPolling]
function startPolling() {
  clearInterval(pollTimer);
  pollTimer = setInterval(pollRemote, 6000);
}
// [FN:pollRemote]
async function pollRemote() {
  if (!session || document.visibilityState === 'hidden') return;
  if (session.saving || session.dirty || saveTimer) return;
  const s = session;
  try {
    const keys = await listRevs(s.id);
    if (!keys.length) return;
    const newest = keys[0];
    if (session !== s || newest === s.lastKey || (s.lastKey && newest < s.lastKey)) return;
    const rev = await dbGet('/revs/' + encodeURIComponent(s.id) + '/' + encodeURIComponent(newest));
    if (!rev) return;
    const field = s.kind === 'pj' ? 'enc' : 'menc';
    const key = s.kind === 'pj' ? s.playerAes : MP.masterAes;
    const sheet = await decJson(rev[field], key);
    if (!sheet || !sheet.character) return;
    if (session !== s || s.dirty || saveTimer || s.saving) return;
    loadingSheet = true;
    try {
      const ph = await hydratePhoto(sheet);
      if (ph) { s.photoRef = ph.ref; s.photoUrl = ph.url; }
      applyState(sheet.character);
    } finally { loadingSheet = false; }
    s.lastKey = newest; s.dirty = false; s.editSeq = 0;
    const t = currentTab();
    if (t) { t.state = snapshot(); t.name = tabName(t.state); renderTabs(); }
    lastSavedAt = parseSavedAt(newest);
    setSyncStatus(lastSavedAt ? ('salvo ' + hhmm(new Date(lastSavedAt))) : 'novo');
    renderPD(); growAll(); computeLocks();
    toast('Ficha atualizada por ' + (rev.by === 'master' ? 'outro editor (mestre)' : 'outro editor') + '.');
  } catch (e) { /* rede oscilou: tenta no próximo ciclo */ }
}

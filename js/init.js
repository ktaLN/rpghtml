'use strict';
/* [SEC:INIT] Troca de ficha, service worker, retomar sessão, boot e init
   Arquivo: js/init.js (dividido de js/fichas.js; ordem de carregamento importa) */
// [SEC:SWITCH]
/* ---------- Trocar de ficha ---------- */
// [FN:switchButton]
function switchButton() {
  if (!session) return;
  const cur = currentTab();
  if (cur) cur.pane = sheetPane;
  if (session.dirty) persistNow();
  clearInterval(pollTimer);
  clearResume();
  session = null;
  refreshMeta().then(() => {
    if (MP.master) showMasterGate(); else showPlayerGate();
  }).catch(showServerOffline);
}

// [SEC:INIT]
/* ---------- Inicialização ---------- */
/* Com o servidor local (http://localhost), o service worker guarda a página
   no cache: depois da primeira abertura ela abre mesmo com o servidor desligado. */
// [FN:registerSW]
function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  if (!/^https?:$/.test(location.protocol)) return; // file:// não registra SW
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
// [FN:tryResumeSession]
async function tryResumeSession() {
  let r = null;
  try { r = JSON.parse(sessionStorage.getItem(SS_RESUME) || 'null'); } catch (e) {}
  if (!r || !r.id) return false;
  try {
    if (r.master) {
      if (!MP.master || !MP.masterAes) return false;
      if (r.kind === 'pj') {
        const m = MP.metaPlayers[r.id];
        if (!m) throw new Error('personagem não encontrado');
        const pass = await decStr(m.pass, MP.masterAes);
        if (pass == null) throw new Error('chave-mestre não decifra esta ficha');
        const key = await derivePlayerKey(pass, m.salt);
        const rev = await findLatestDecrypt(r.id, key, 'enc');
        await openSession({ id: r.id, kind: 'pj', role: 'master', master: true, name: m.name || r.id, playerAes: key, salt: m.salt, password: pass, lastKey: rev.key }, rev.sheet);
      } else {
        const rev = await findLatestDecrypt(r.id, MP.masterAes, 'menc');
        const nm = (MP.npcs[r.id] && MP.npcs[r.id].name) || r.name || r.id;
        await openSession({ id: r.id, kind: 'npc', role: 'master', master: true, name: nm, playerAes: null, lastKey: rev.key }, rev.sheet);
      }
      startPolling();
    } else {
      if (r.kind !== 'pj' || !r.password) return false;
      const meta = MP.metaPlayers[r.id];
      if (!meta) throw new Error('personagem não encontrado');
      const key = await derivePlayerKey(r.password, meta.salt);
      const rev = await findLatestDecrypt(r.id, key, 'enc');
      await openSession({ id: r.id, kind: 'pj', role: 'player', master: false, name: meta.name || r.name || r.id, playerAes: key, salt: meta.salt, password: r.password, lastKey: rev.key }, rev.sheet);
      startPolling();
    }
    if (r.view === 'map' || r.pane === 'map') {
      try { updateViewSwitch(); setRoomView('map', false); } catch (e) {}
    } else if (r.pane && r.pane !== 'ficha') {
      try {
        const cur = currentTab(); if (cur) cur.pane = r.pane;
        showPane(r.pane, false);
      } catch (e) {}
    }
    if (r.mode === 'view' || r.mode === 'edit') {
      try {
        setMode(r.mode);
        toast(r.mode === 'view' ? 'Modo visualização' : 'Modo edição');
      } catch (e) {}
    }
    return true;
  } catch (e) {
    console.warn('não consegui retomar a ficha:', e);
    clearResume();
    return false;
  }
}
// [FN:bootGate]
async function bootGate() {
  const hm = /(?:^#|&)m=([^&]+)/.exec(location.hash || '');
  if (hm) { try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {} }
  try { await refreshMeta(); } catch (e) { console.warn(e); showServerOffline(); return; }
  let mk = null;
  try { mk = localStorage.getItem('mp.master') || sessionStorage.getItem('mp.master'); } catch (e) {}
  if (mk) {
    try {
      const aes = await aesImportRaw(unb64u(mk));
      let ok = true;
      const ids = Object.keys(MP.metaPlayers || {});
      if (ids.length) ok = (await decStr(MP.metaPlayers[ids[0]].pass, aes)) != null;
      if (!ok) throw new Error('chave-mestre inválida');
      MP.master = true; MP.masterKey = mk; MP.masterAes = aes;
    } catch (e) {
      console.warn(e);
      clearMasterSession();
    }
  }
  if (await tryResumeSession()) return;
  if (MP.master) showMasterGate();
  else showPlayerGate();
}
// [FN:wireRollColor]
function wireRollColor() {
  const btn = $('#btnRollColor'), modal = $('#rollColorModal');
  if (!btn || !modal) return;
  const input = $('#rollColorInput'), prev = $('#rollColorPreview'), presets = $('#rollColorPresets');
  let draft = ROLL_DEFAULT_COLOR;
  const paint = () => {
    prev.textContent = (session && session.name) || '';
    prev.style.background = draft;
    prev.style.color = rollContrast(draft);
    if (rollHex(input.value) !== draft) input.value = draft;
    $$('.rc-swatch', presets).forEach((b) => b.classList.toggle('on', b.dataset.color === draft));
  };
  ROLL_PRESETS.forEach((c) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'rc-swatch'; b.dataset.color = c; b.style.background = c;
    b.setAttribute('aria-label', 'Cor ' + c);
    b.addEventListener('click', () => { draft = c; paint(); });
    presets.appendChild(b);
  });
  input.addEventListener('input', () => {
    draft = rollHex(input.value) || ROLL_DEFAULT_COLOR;
    prev.style.background = draft;
    prev.style.color = rollContrast(draft);
    $$('.rc-swatch', presets).forEach((b) => b.classList.toggle('on', b.dataset.color === draft));
  });
  btn.addEventListener('click', () => {
    if (!session || session.kind !== 'pj') return;
    draft = rollColorOf(session.id);
    paint();
    openModal(modal);
  });
  const close = () => { modal.hidden = true; };
  $('#rollColorClose').addEventListener('click', close);
  $('#rollColorCancel').addEventListener('click', close);
  modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
  $('#rollColorSave').addEventListener('click', async () => {
    if (!session || session.kind !== 'pj') return;
    const id = session.id, color = rollHex(draft) || ROLL_DEFAULT_COLOR;
    const saveBtn = $('#rollColorSave');
    saveBtn.disabled = true;
    try {
      await saveRollColor(id, color);
      close();
      toast('Cor do nome salva.');
    } catch (e) {
      console.error(e);
      toast('Não consegui salvar a cor: ' + e.message, 'warn');
    }
    saveBtn.disabled = false;
  });
}
// [FN:wireShortcuts]
function wireShortcuts() {
  document.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (!mod || e.altKey) return;
    const k = String(e.key || '').toLowerCase();
    if (k !== 's') return;
    e.preventDefault();
    if (typeof roomView !== 'undefined' && roomView === 'map') return; // o mapa salva pelo próprio map.js
    if (!session) return;
    try { persistNow(); toast('Ficha salva.', ''); } catch (err) {}
  });
}
// [FN:init]
function init() {
  try { Mapa.init(); } catch (e) { console.error(e); }
  wireShortcuts();
  buildSkills();
  wire();
  wireTabs();
  wireViewSwitch();
  updateViewSwitch();
  wireSheetTabs();
  wireInfo();
  wireAspectHelp();
  wireDice();
  wireRollColor();
  wireInventory();
  wireSkillRandom();
  setMode('edit');
  showPane('ficha');
  renderPD();
  growAll();
  computeLocks();
  renderTabs();
  registerSW();
  bootGate();
}
document.addEventListener('DOMContentLoaded', init);

'use strict';
/* [SEC:CORE] Atalhos, constantes, estado, utilitários, abas, sessão local e renderização das abas
   Arquivo: js/core.js (dividido de js/fichas.js; ordem de carregamento importa) */
/* =====================================================================
   FICHAS PARA O MESTRE — FATE CORE MODIFICADO (arquivo único)
   - ABAS: cada aba é uma ficha independente (como no navegador). O + abre
     outra, o × fecha, cada aba tem seu próprio autosave e nome na aba.
   - Pirâmide de perícias 5×5: 10 blocos OBRIGATÓRIOS no nível 1 (+4×1,
     +3×2, +2×3, +1×4); do nível 2 em diante o nível dá VAGAS LIVRES
     (10 + 1 por nível) para usar em QUALQUER bloco com apoio, sem ordem
     fixa. Lógica de edifício: apoio direto abaixo — tentar escrever sem
     apoio dispara o aviso vermelho "Bloco sem apoio"
   - HP com dano e cura, com flash vermelho/verde nos botões
   - Página 2: folha em branco para anotações livres da sessão
   - Consequências dinâmicas: ×1.0–×2.5 por linha + caixinha "dano";
     o dano multiplica a SOMA ADITIVA dos × das linhas marcadas
     (total = 1 + Σ(×−1); o total pode passar de 2,5, o × individual não)
   - Baixar Json (com nome do personagem) / Abrir Json (carrega o arquivo nesta aba)
   - Botão único alterna Modo Edição x Visualização (dicas só na edição)
   ===================================================================== */

// [SEC:CONST]
/* ---------------- Atalhos e constantes ---------------- */
const $  = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const APP_TYPE    = 'fate-sheet-modificado';
const APP_VERSION = 14;
const LS_META     = 'fateModSheet.tabs.v1';       // lista de abas abertas + aba ativa
const LS_TAB      = 'fateModSheet.tab.';          // rascunho de cada aba (uma chave por aba)
const LS_OLD      = 'fateModSheet.autosave.v1';   // rascunho antigo (versão sem abas)
const PD_MAX      = 3; // limite máximo fixo de Pontos de Destino

/* Linhas da grade, de cima (+5) para a base (+1) — todas com 5 blocos */
const SKILL_LEVELS = [
  { lv: 5, name: 'Excelente' },
  { lv: 4, name: 'Ótimo' },
  { lv: 3, name: 'Bom' },
  { lv: 2, name: 'Razoável' },
  { lv: 1, name: 'Médio' }
];
const DEFAULT_ASPECT_LABELS = ['Conceito Alto', 'Problema', 'Aspecto 3', 'Aspecto 4', 'Aspecto 5'];
/* Lista base de perícias — regras/pericias.txt (22 perícias) */
const BASE_SKILLS = ['Agilidade', 'Arrombamento', 'Atletismo', 'Carisma', 'Conhecimento', 'Contatos', 'Criar', 'Enganar', 'Força', 'Furtividade', 'Hackear', 'Investigar', 'Lutar', 'Performance', 'Percepção', 'Pontaria', 'Recursos', 'Resistência Física', 'Roubo', 'Sorte', 'Sucatear', 'Vontade'];

// [SEC:STATE]
/* ---------------- Estado de execução ---------------- */
const pd    = { cur: 3, total: PD_MAX };
const photo = { data: null, visible: true };
let mode    = 'edit'; // 'edit' | 'view'
let saveTimer = null;
let aspectHelp = ['', '', '', '', ''];
let stuntsNeedsSave = false;
let aspectHelpIdx = -1;
let sheetPane = 'ficha';
let roomView = 'sheet'; // 'sheet' (ficha/abas) | 'map' (mapa em tela própria)
const NPC_TRASH_MS = 30 * 24 * 60 * 60 * 1000;

/* Inventário — maleta estilo RE4 (bolsos/mochilas com grade própria) */
const INV_MAX = 12;
const INV_DEF_COLS = 8, INV_DEF_ROWS = 5;
let invContainers = [];
let invActive = null;
let invSel = null;   // { cid, id }
let invEditorOpen = false; // editor só abre pelo lápis (ou ao criar item)
let invBoxEdit = null; // cid do bolso aberto para edição (mestre)

/* ---------------- Vagas de perícia por nível ----------------
   Nível 1: os 10 blocos OBRIGATÓRIOS em escada (+4×1, +3×2, +2×3, +1×4).
   Do nível 2 em diante o nível dá VAGAS LIVRES (10 + 1 por nível): a vaga
   vale para qualquer bloco com apoio, sem posição fixa. Quadrado completo
   (25 perícias) no nível 16. */
// [FN:skillCapacity]
function skillCapacity(pjLevel) {
  const lvl = Math.max(1, Math.min(20, parseInt(pjLevel, 10) || 1));
  return Math.min(25, 9 + lvl);
}
/* Escada obrigatória do nível 1 (colunas 1-based): +1×4, +2×3, +3×2, +4×1 */
// [FN:isLadder]
function isLadder(l, c1) { return c1 <= 5 - l; }

/* Helpers da grade: linhas de inputs, posição de um bloco e cascatas */
// [FN:skillBoxes]
function skillBoxes() {
  const rows = {};
  for (let l = 1; l <= 5; l++) rows[l] = $$('.skill-row[data-level="' + l + '"] .skill-box');
  return rows;
}
// [FN:skillPos]
function skillPos(inp) {
  const row = inp.closest('.skill-row');
  return {
    l: parseInt(row.dataset.level, 10),
    c: Array.prototype.indexOf.call(row.querySelector('.blocks').children, inp)
  };
}
/* Nº de blocos preenchidos acima, na mesma coluna (apoio em cadeia) */
// [FN:countDependents]
function countDependents(l, c) {
  const rows = skillBoxes(); let k = 0;
  for (let x = l + 1; x <= 5; x++) { if (rows[x][c].value.trim() === '') break; k++; }
  return k;
}
// [FN:clearStack]
function clearStack(l, c) {
  const rows = skillBoxes();
  for (let x = l + 1; x <= 5; x++) { if (rows[x][c].value.trim() === '') break; rows[x][c].value = ''; }
}
/* Remove perícias sem apoio (p. ex., de um JSON importado) — de baixo p/ cima */
// [FN:pruneSkills]
function pruneSkills() {
  const rows = skillBoxes(); let n = 0;
  for (let l = 2; l <= 5; l++) {
    rows[l].forEach((inp, c) => {
      if (inp.value.trim() !== '' && rows[l - 1][c].value.trim() === '') { inp.value = ''; n++; }
    });
  }
  return n;
}

// [SEC:UTIL]
/* ---------------- Utilitários ---------------- */
// [FN:toast]
function toast(msg, kind) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.toggle('warn', kind === 'warn');
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), 2800);
}
// [FN:download]
function download(filename, blob) {
  const a = document.createElement('a');
  const url = URL.createObjectURL(blob);
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
/* Nome do arquivo: nome do personagem + "Ficha RPG" + data e hora,
   para distinguir a versão atual das antigas
   (ex.: "Alana Corvo Ficha RPG 2026-12-17 14h32.json") */
// [FN:backupName]
function backupName() {
  const n = ($('#fName').value || '').trim().replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ');
  const d = new Date();
  const p = (v) => String(v).padStart(2, '0');
  const stamp = d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) +
                ' ' + p(d.getHours()) + 'h' + p(d.getMinutes());
  return ((n ? n + ' ' : '') + 'Ficha RPG ' + stamp) + '.json';
}
// [FN:clampMult]
function clampMult(v) {
  v = parseFloat(String(v).replace(',', '.'));
  if (isNaN(v)) v = 1;
  return Math.min(2.5, Math.max(1, v));
}
/* Encolhe a foto (máx. 640px, JPEG) antes de guardar — cabe folgado
   na memória do navegador e não derruba o autosave das outras abas. */
// [FN:shrinkImage]
function shrinkImage(file, maxSide, cb) {
  const rd = new FileReader();
  rd.onerror = () => cb(null);
  rd.onload = () => {
    const img = new Image();
    img.onerror = () => cb(rd.result);
    img.onload = () => {
      let w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
      if (!w || !h) { cb(rd.result); return; }
      const k = Math.min(1, maxSide / Math.max(w, h));
      w = Math.max(1, Math.round(w * k)); h = Math.max(1, Math.round(h * k));
      const cv = document.createElement('canvas');
      cv.width = w; cv.height = h;
      const ctx = cv.getContext('2d');
      if (!ctx) { cb(rd.result); return; }
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      try { cb(cv.toDataURL('image/jpeg', 0.82)); } catch (e) { cb(rd.result); }
    };
    img.src = rd.result;
  };
  rd.readAsDataURL(file);
}

/* =====================================================================
   ABAS — cada aba guarda uma ficha inteira (o estado do personagem).
   O DOM é único: ao trocar de aba, o estado da aba atual é fotografado,
   o novo estado é aplicado na tela e cada aba persiste no autosave dela.
   ===================================================================== */
const tabs = [];
let activeTabId = null;
let idSeq = 0;

// [FN:newId]
function newId() {
  return 't' + Date.now().toString(36) + '-' + (++idSeq) + Math.random().toString(36).slice(2, 5);
}
// [FN:currentTab]
function currentTab() {
  return tabs.find((t) => t.id === activeTabId) || tabs[0] || null;
}
// [FN:tabName]
function tabName(state) {
  const n = ((state && state.name) || '').trim();
  return n || 'Sem nome';
}
/* Aba sem nada escrito? Serve para reaproveitar em vez de abrir outra */
// [FN:isEmptyState]
function isEmptyState(state) {
  if (!state) return true;
  if ([state.name, state.description, state.extras, state.notes]
      .some((v) => (v || '').trim())) return false;
  if (typeof state.stunts === 'string' && state.stunts.trim()) return false;
  if (Array.isArray(state.stunts) && state.stunts.some((s) =>
      s && ((typeof s === 'string' && s.trim()) || (s.label || '').trim() || (s.text || '').trim()))) return false;
  if (Array.isArray(state.skills) && state.skills.some((r) =>
      Array.isArray(r) && r.some((v) => (v || '').trim()))) return false;
  if (Array.isArray(state.aspects) && state.aspects.some((a) => a && (a.text || '').trim())) return false;
  if (invStateHasItems(state.inventory)) return false;
  if (state.photo && state.photo.data) return false;
  return true;
}
/* Fotografia o que está na tela agora (o "character" do JSON) */
// [FN:snapshot]
function snapshot() { return collectState().character; }

// [FN:saveMeta]
function saveMeta() {
  try {
    localStorage.setItem(LS_META, JSON.stringify({
      activeId: activeTabId,
      tabs: tabs.map((t) => ({ id: t.id, name: t.name }))
    }));
  } catch (e) { /* cota cheia: ignora */ }
}
/* Sessão da aba do navegador (sessionStorage): recarregar a página reabre a
   ficha em que estava. Fecha a aba, some. */
const SS_RESUME = 'mp.resume';
// [FN:saveResume]
function saveResume() {
  if (!session || !session.id) return;
  try {
    const r = {
      id: session.id, kind: session.kind, master: !!session.master,
      role: session.role || '', name: session.name || '', pane: sheetPane || 'ficha', view: roomView || 'sheet', mode: mode || 'edit'
    };
    if (!session.master && session.kind === 'pj') r.password = session.password || '';
    sessionStorage.setItem(SS_RESUME, JSON.stringify(r));
  } catch (e) {}
}
// [FN:clearResume]
function clearResume() {
  try { sessionStorage.removeItem(SS_RESUME); } catch (e) {}
}

/* Grava a aba ativa na nuvem (criptografada). O localStorage só guarda uma
   cópia local leve, sem senha, como reserva se a rede cair no meio da edição. */
// [FN:persistNow]
function persistNow() {
  if (!session || loadingSheet) return;
  const t = currentTab(); if (!t) return;
  let sheet;
  try { sheet = collectState(); } catch (e) { console.error(e); return; }
  t.state = sheet.character;
  t.name = tabName(t.state);
  saveMeta();
  setTabLabel(t);
  clearTimeout(saveTimer);
  saveTimer = null;
  if (session.dirty || !session.lastKey || session.editSeq) {
    cloudSave(sheet, session, session.editSeq || 0);
  }
}
/* Aviso fixo: este navegador/endereço não está guardando a memória local */
let storageWarnedOnce = false;
// [FN:storageWarn]
function storageWarn(msg) {
  const el = $('#storageWarn'); if (!el) return;
  el.hidden = false;
  el.innerHTML = '<b>O navegador não está guardando o rascunho.</b> ' + (msg ||
    'Ao fechar ou recarregar, as abas somem. Salve a ficha antes de sair.');
  if (!storageWarnedOnce) {
    storageWarnedOnce = true;
    toast('Sem memória local neste navegador — salve a ficha antes de sair.', 'warn');
  }
}
/* Teste rápido de escrita/leitura do localStorage */
// [FN:storageOK]
function storageOK() {
  try {
    localStorage.setItem('__fateTest', '1');
    const ok = localStorage.getItem('__fateTest') === '1';
    localStorage.removeItem('__fateTest');
    return ok;
  } catch (e) { return false; }
}
// [FN:setTabLabel]
function setTabLabel(t) {
  const node = $('#tabList [data-tab-id="' + t.id + '"] .tname');
  if (node) node.textContent = t.name;
  const btn = $('#tabList [data-tab-id="' + t.id + '"]');
  if (btn) btn.title = t.name;
  if (t.id === activeTabId) document.title = t.name + ' — Multipunk';
}
// [FN:renderTabs]
function renderTabs() {
  const list = $('#tabList');
  list.innerHTML = '';
  tabs.forEach((t) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'tab' + (t.id === activeTabId ? ' active' : '');
    b.dataset.tabId = t.id;
    b.setAttribute('role', 'tab');
    b.setAttribute('aria-selected', String(t.id === activeTabId));
    b.title = t.name;
    const name = document.createElement('span');
    name.className = 'tname';
    name.textContent = t.name;
    b.appendChild(name);
    if (tabs.length > 1 || (t.session && t.session.master)) {
      const x = document.createElement('span');
      x.className = 'tab-x';
      x.dataset.close = '1';
      x.setAttribute('role', 'button');
      x.setAttribute('aria-label', 'Fechar a aba ' + t.name);
      x.textContent = '×';
      b.appendChild(x);
    }
    list.appendChild(b);
  });
  const cur = currentTab();
  if (cur) document.title = cur.name + ' — Multipunk';
  requestAnimationFrame(() => revealActiveTab(false));
}
// [FN:revealActiveTab]
function revealActiveTab(smooth) {
  const list = $('#tabList');
  if (!list) return;
  const btn = list.querySelector('.tab.active');
  if (!btn) return;
  const lr = list.getBoundingClientRect();
  const br = btn.getBoundingClientRect();
  if (br.left < lr.left) {
    list.scrollTo({ left: list.scrollLeft - (lr.left - br.left) - 8, behavior: smooth ? 'smooth' : 'auto' });
  } else if (br.right > lr.right) {
    list.scrollTo({ left: list.scrollLeft + (br.right - lr.right) + 8, behavior: smooth ? 'smooth' : 'auto' });
  }
}
// [FN:parseSavedAt]
function parseSavedAt(key) {
  if (!key) return null;
  const ts = parseInt(String(key).slice(0, 13), 10);
  return (isFinite(ts) && ts > 1000000000000) ? ts : null;
}
// [FN:openTab]
function openTab(state) { return null; }
// [FN:activateTab]
function activateTab(t) {
  clearInterval(pollTimer);
  session = t.session || null;
  loadingSheet = true;
  try { applyState(t.state || {}); } finally { loadingSheet = false; }
  document.body.classList.remove('gated');
  $('#gate').hidden = true;
  $('#gateBody').innerHTML = '';
  document.body.classList.toggle('is-master', !!(session && session.master));
  const rcBtn = $('#btnRollColor'); if (rcBtn) rcBtn.hidden = !(session && session.kind === 'pj');
  if (session) {
    $('#whoami').textContent = session.master ? ('Mestre · ' + session.name) : session.name;
    document.title = t.name + ' — Multipunk';
    lastSavedAt = parseSavedAt(session.lastKey);
    setSyncStatus(lastSavedAt ? ('salvo ' + hhmm(new Date(lastSavedAt))) : 'novo');
    startPolling();
  } else {
    $('#whoami').textContent = '';
    setSyncStatus('');
  }
  renderTabs();
  setMode('edit');
  showPane(t.pane || 'ficha');
  renderPD(); growAll(); computeLocks();
  window.scrollTo(0, 0);
  if (session) setTimeout(() => { if (session === t.session) pollRemote(); }, 400);
}
// [FN:switchTab]
function switchTab(id) {
  if (id === activeTabId) return;
  const target = tabs.find((t) => t.id === id);
  if (!target) return;
  if (session) {
    const cur = currentTab();
    if (cur) cur.pane = sheetPane;
    persistNow();
  }
  activeTabId = id;
  activateTab(target);
  saveMeta();
}
// [FN:closeTab]
function closeTab(id) {
  const i = tabs.findIndex((t) => t.id === id);
  if (i < 0) return;
  const t = tabs[i];
  const isMaster = !!(t.session && t.session.master) || MP.master;
  if (!isMaster && tabs.length <= 1) { toast('Deixe pelo menos uma aba aberta.', 'warn'); return; }
  const wasActive = id === activeTabId;
  if (wasActive) {
    clearTimeout(saveTimer);
    if (t.session) persistNow();
  }
  tabs.splice(i, 1);
  try { localStorage.removeItem(LS_TAB + id); } catch (e) {}
  if (!tabs.length) {
    clearInterval(pollTimer);
    session = null;
    activeTabId = null;
    clearResume();
    renderTabs(); saveMeta();
    refreshMeta().then(() => { if (MP.master) showMasterGate(); else showPlayerGate(); }).catch(showServerOffline);
    return;
  }
  if (wasActive) {
    const next = tabs[Math.min(i, tabs.length - 1)];
    activeTabId = next.id;
    activateTab(next);
  } else {
    renderTabs();
  }
  saveMeta();
}
// [FN:openSheetPicker]
function openSheetPicker() {
  const body = $('#sheetPickerBody');
  if (!body) return;
  body.innerHTML = '';
  const pjs = Object.entries(MP.metaPlayers || {}).sort((a, b) => {
    const oa = (MP.publicPlayers[a[0]] || {}).order, ob = (MP.publicPlayers[b[0]] || {}).order;
    return (oa === undefined ? 50 : oa) - (ob === undefined ? 50 : ob);
  });
  const npcs = Object.entries(MP.npcs || {}).filter(([id, n]) => n && !n.deletedAt)
    .sort((a, b) => String(a[1].name || '').localeCompare(String(b[1].name || ''), 'pt-BR'));
  const section = (title, rows, kind) => {
    const sec = document.createElement('div');
    sec.className = 'picker-sec'; sec.textContent = title;
    body.appendChild(sec);
    if (!rows.length) {
      const p = document.createElement('p'); p.className = 'gate-sub'; p.textContent = '—';
      body.appendChild(p); return;
    }
    rows.forEach(([id, m]) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'picker-item';
      const isOpen = tabs.some((t) => t.session && t.session.id === id && t.session.kind === kind);
      b.innerHTML = '<span>' + esc(m.name || id) + '</span>' + (isOpen ? '<small>aberta</small>' : '');
      b.addEventListener('click', () => { closeModals(); openForMaster(id, kind); });
      body.appendChild(b);
    });
  };
  section('Players', pjs, 'pj');
  section('NPCs', npcs, 'npc');
  openModal($('#sheetPickerModal'));
}
// [FN:wireTabs]
function wireTabs() {
  $('#tabList').addEventListener('click', (e) => {
    const close = e.target.closest && e.target.closest('.tab-x');
    const tab = e.target.closest && e.target.closest('.tab');
    if (!tab) return;
    if (close) { e.preventDefault(); e.stopPropagation(); closeTab(tab.dataset.tabId); return; }
    switchTab(tab.dataset.tabId);
  });
  /* Ao mudar largura/orientação, mantém a aba ativa visível na faixa */
  window.addEventListener('resize', () => { requestAnimationFrame(() => revealActiveTab(false)); });
  window.addEventListener('orientationchange', () => { setTimeout(() => revealActiveTab(false), 80); });
  /* Roda do mouse rola a faixa de abas na horizontal */
  $('#tabbar').addEventListener('wheel', (e) => {
    const list = $('#tabList');
    if (!list || list.scrollWidth <= list.clientWidth + 1) return;
    const d = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
    if (!d) return;
    list.scrollLeft += d;
    e.preventDefault();
  }, { passive: false });
  $('#btnNewTab').addEventListener('click', () => {
    if (MP.master) { openSheetPicker(); return; }
  });
  const spc = $('#sheetPickerClose');
  if (spc) spc.addEventListener('click', closeModals);
  const spm = $('#sheetPickerModal');
  if (spm) spm.addEventListener('click', (e) => { if (e.target === e.currentTarget) closeModals(); });
  window.addEventListener('beforeunload', () => {
    clearTimeout(saveTimer);
    persistNow();
  });
  /* No Android o beforeunload quase nunca dispara: pagehide/visibilitychange
     são os eventos em que dá para gravar antes de sair do app. */
  window.addEventListener('pagehide', () => { clearTimeout(saveTimer); persistNow(); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { clearTimeout(saveTimer); persistNow(); }
    else if (session && sheetPane === 'dice') { try { fetchRollPool(true); } catch (e) {} }
    else if (session && roomView === 'map') { try { Mapa.refresh(); } catch (e) {} }
  });
}

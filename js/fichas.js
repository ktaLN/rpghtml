'use strict';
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
function skillCapacity(pjLevel) {
  const lvl = Math.max(1, Math.min(20, parseInt(pjLevel, 10) || 1));
  return Math.min(25, 9 + lvl);
}
/* Escada obrigatória do nível 1 (colunas 1-based): +1×4, +2×3, +3×2, +4×1 */
function isLadder(l, c1) { return c1 <= 5 - l; }

/* Helpers da grade: linhas de inputs, posição de um bloco e cascatas */
function skillBoxes() {
  const rows = {};
  for (let l = 1; l <= 5; l++) rows[l] = $$('.skill-row[data-level="' + l + '"] .skill-box');
  return rows;
}
function skillPos(inp) {
  const row = inp.closest('.skill-row');
  return {
    l: parseInt(row.dataset.level, 10),
    c: Array.prototype.indexOf.call(row.querySelector('.blocks').children, inp)
  };
}
/* Nº de blocos preenchidos acima, na mesma coluna (apoio em cadeia) */
function countDependents(l, c) {
  const rows = skillBoxes(); let k = 0;
  for (let x = l + 1; x <= 5; x++) { if (rows[x][c].value.trim() === '') break; k++; }
  return k;
}
function clearStack(l, c) {
  const rows = skillBoxes();
  for (let x = l + 1; x <= 5; x++) { if (rows[x][c].value.trim() === '') break; rows[x][c].value = ''; }
}
/* Remove perícias sem apoio (p. ex., de um JSON importado) — de baixo p/ cima */
function pruneSkills() {
  const rows = skillBoxes(); let n = 0;
  for (let l = 2; l <= 5; l++) {
    rows[l].forEach((inp, c) => {
      if (inp.value.trim() !== '' && rows[l - 1][c].value.trim() === '') { inp.value = ''; n++; }
    });
  }
  return n;
}

/* ---------------- Utilitários ---------------- */
function toast(msg, kind) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.toggle('warn', kind === 'warn');
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), 2800);
}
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
function backupName() {
  const n = ($('#fName').value || '').trim().replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ');
  const d = new Date();
  const p = (v) => String(v).padStart(2, '0');
  const stamp = d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) +
                ' ' + p(d.getHours()) + 'h' + p(d.getMinutes());
  return ((n ? n + ' ' : '') + 'Ficha RPG ' + stamp) + '.json';
}
function clampMult(v) {
  v = parseFloat(String(v).replace(',', '.'));
  if (isNaN(v)) v = 1;
  return Math.min(2.5, Math.max(1, v));
}
/* Encolhe a foto (máx. 640px, JPEG) antes de guardar — cabe folgado
   na memória do navegador e não derruba o autosave das outras abas. */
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

function newId() {
  return 't' + Date.now().toString(36) + '-' + (++idSeq) + Math.random().toString(36).slice(2, 5);
}
function currentTab() {
  return tabs.find((t) => t.id === activeTabId) || tabs[0] || null;
}
function tabName(state) {
  const n = ((state && state.name) || '').trim();
  return n || 'Sem nome';
}
/* Aba sem nada escrito? Serve para reaproveitar em vez de abrir outra */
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
function snapshot() { return collectState().character; }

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
function clearResume() {
  try { sessionStorage.removeItem(SS_RESUME); } catch (e) {}
}

/* Grava a aba ativa na nuvem (criptografada). O localStorage só guarda uma
   cópia local leve, sem senha, como reserva se a rede cair no meio da edição. */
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
function storageOK() {
  try {
    localStorage.setItem('__fateTest', '1');
    const ok = localStorage.getItem('__fateTest') === '1';
    localStorage.removeItem('__fateTest');
    return ok;
  } catch (e) { return false; }
}
function setTabLabel(t) {
  const node = $('#tabList [data-tab-id="' + t.id + '"] .tname');
  if (node) node.textContent = t.name;
  const btn = $('#tabList [data-tab-id="' + t.id + '"]');
  if (btn) btn.title = t.name;
  if (t.id === activeTabId) document.title = t.name + ' — Multipunk';
}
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
function parseSavedAt(key) {
  if (!key) return null;
  const ts = parseInt(String(key).slice(0, 13), 10);
  return (isFinite(ts) && ts > 1000000000000) ? ts : null;
}
function openTab(state) { return null; }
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

/* ---------------- Textareas que crescem sozinhos ---------------- */
function autoGrow(el) {
  if (!el || el.tagName !== 'TEXTAREA') return;
  const maxH = parseInt(el.dataset.maxH, 10) || 0; // ex.: aspectos limitados a ~2,5 linhas
  el.style.height = 'auto';
  let h = el.scrollHeight;
  if (maxH && h > maxH) { h = maxH; el.classList.add('scrolling'); }
  else { el.classList.remove('scrolling'); }
  el.style.height = h + 'px';
}
function growAll() { $$('#sheet textarea').forEach((el) => { if (el.id !== 'fNotes') autoGrow(el); }); }

/* ---------------- Impressão: caixas com a altura certa no papel ----------------
   A altura inline da tela vale mais que a fonte do papel e ficaria gorda. Antes de
   imprimir o JS conta as linhas do texto (métricas da tela, que sempre encaixam mais
   que as do papel) e escreve no atributo rows — o CSS de impressão usa height:auto e
   a caixa nasce do tamanho do conteúdo, sem atravessar borda. Depois devolve tudo. */
let _printRows = null;
window.addEventListener('beforeprint', () => {
  if (_printRows) return; // já imprimindo: não sobrescreve o snapshot original
  _printRows = $$('#sheet textarea').map((t) => t.getAttribute('rows') || '');
  $$('#sheet textarea').forEach((t) => {
    const lh = parseFloat(getComputedStyle(t).lineHeight) || 20;
    t.rows = Math.max(1, Math.ceil(t.scrollHeight / lh));
  });
});
window.addEventListener('afterprint', () => {
  if (!_printRows) return;
  $$('#sheet textarea').forEach((t, i) => {
    if (_printRows[i]) t.setAttribute('rows', _printRows[i]);
    else t.removeAttribute('rows');
  });
  _printRows = null;
});

/* ---------------- Grade de perícias 5×5 ---------------- */
function buildSkills() {
  const pyr = $('#pyramid');
  SKILL_LEVELS.forEach(({ lv, name }) => {
    const row = document.createElement('div');
    row.className = 'skill-row';
    row.dataset.level = lv;

    const tag = document.createElement('div');
    tag.className = 'lvl-tag';
    tag.innerHTML = '<b>+' + lv + '</b><i>' + name + '</i>';

    const blocks = document.createElement('div');
    blocks.className = 'blocks';
    for (let i = 0; i < 5; i++) {
      const inp = document.createElement('input');
      inp.type = 'text';
      inp.className = 'skill-box';
      inp.autocomplete = 'off';
      inp.setAttribute('aria-label', 'Perícia +' + lv + ' — coluna ' + (i + 1));
      blocks.appendChild(inp);
    }
    row.append(tag, blocks);
    pyr.appendChild(row);
  });

  /* Guarda o valor anterior para restaurar se o usuário cancelar a remoção */
  $('#pyramid').addEventListener('focusin', (e) => {
    if (e.target.classList && e.target.classList.contains('skill-box')) e.target.dataset.prev = e.target.value;
  });
  /* Digitar recalcula suportes; apagar com dependentes acima pede confirmação */
  $('#pyramid').addEventListener('input', (e) => {
    const t = e.target;
    if (!t.classList || !t.classList.contains('skill-box') || mode === 'view') return;
    if (t.value.trim() === '' && (t.dataset.prev || '') !== '') {
      const pos = skillPos(t);
      const dep = countDependents(pos.l, pos.c);
      if (dep > 0) {
        const ok = window.confirm('Remover esta perícia também limpará ' + dep + ' bloco(s) acima que usavam ela como apoio. Continuar?');
        if (!ok) { t.value = t.dataset.prev; computeLocks(); t.focus(); return; }
        clearStack(pos.l, pos.c);
        toast(dep + ' bloco(s) acima perderam o apoio e foram limpos.');
      }
    }
    computeLocks(); scheduleSave();
  });
  /* Clicar em bloco indisponível explica o porquê (só no modo edição) */
  $('#pyramid').addEventListener('click', (e) => {
    const t = e.target;
    if (!t.classList || !t.classList.contains('skill-box') || mode === 'view') return;
    if (t.classList.contains('filled')) return;
    if (t.classList.contains('nosupport')) {
      toast('Bloco sem apoio — preencha primeiro o bloco diretamente abaixo deste.', 'warn');
    } else if (t.classList.contains('locked')) {
      const lvl = Math.max(1, Math.min(20, parseInt($('#fLevel').value, 10) || 1));
      toast(lvl === 1
        ? 'Bloqueado — no nível 1 só a escada de 10 pode ser escrita. A partir do nível 2 as vagas ficam livres.'
        : 'Bloqueado — sem vagas: o nível ' + lvl + ' permite ' + skillCapacity(lvl) + ' perícias. Suba de nível para liberar +1 vaga.');
    }
  });
}

/* Regras da pirâmide:
   1) Nível 1: só a escada de 10 blocos (+4×1, +3×2, +2×3, +1×4) pode ser
      escrita. Do nível 2 em diante o nível dá VAGAS LIVRES (10 + 1 por
      nível): enquanto houver vaga, qualquer bloco com apoio aceita texto,
      sem posição fixa — acabando as vagas, os vazios mostram "bloqueado".
      Blocos já preenchidos nunca travam (protege fichas antigas/importadas).
   2) Lógica de edifício: a base (+1) escreve sempre; acima, só se o bloco
      da MESMA coluna, na linha de baixo, estiver preenchido — tentar
      escrever sem apoio dispara o aviso vermelho "Bloco sem apoio". */
function computeLocks() {
  const rows = skillBoxes();

  const lvl = Math.max(1, Math.min(20, parseInt($('#fLevel').value, 10) || 1));
  const cap = skillCapacity(lvl);
  let filled = 0;
  for (let l = 1; l <= 5; l++) rows[l].forEach((inp) => { if (inp.value.trim() !== '') filled++; });
  const temVaga = filled < cap;

  for (let l = 1; l <= 5; l++) {
    rows[l].forEach((inp, c) => {
      const hasText = inp.value.trim() !== '';
      const support = l === 1 || rows[l - 1][c].value.trim() !== '';
      /* Liberado = escada do nível 1 (sempre) ou vaga livre (nv. 2+, qualquer bloco) */
      const unlocked = hasText || isLadder(l, c + 1) || (lvl >= 2 && temVaga);
      const canWrite = hasText || (unlocked && support);

      inp.classList.toggle('filled', hasText);
      inp.classList.toggle('locked', !hasText && !unlocked);
      inp.classList.toggle('nosupport', !hasText && unlocked && !support);
      inp.readOnly = mode === 'view' || !canWrite;

      if (canWrite) inp.removeAttribute('tabindex');
      else inp.tabIndex = -1;

      if (mode === 'view') { inp.placeholder = ''; inp.title = ''; return; }
      if (!hasText && !unlocked) {
        inp.placeholder = 'bloqueado';
        inp.title = lvl === 1
          ? 'Bloqueado — no nível 1 só a escada de 10 pode ser escrita; a partir do nível 2 as vagas ficam livres.'
          : 'Bloqueado — sem vagas: o nível ' + lvl + ' permite ' + cap + ' perícias e você já usou ' + filled + '.';
      } else if (!hasText && !support) {
        /* fica em branco: o aviso "Bloco sem apoio" só aparece ao tentar usar */
        inp.placeholder = '';
        inp.title = 'Bloco sem apoio — preencha primeiro o bloco diretamente abaixo.';
      } else {
        inp.placeholder = l === 1 ? 'Perícia…' : '';
        inp.title = '';
      }
    });
  }

  /* Contador de vagas (Perícias em uso: X/N) */
  const capBox = $('#skillCapBox'), capNum = $('#skillCap');
  if (capNum) {
    capNum.textContent = filled + '/' + cap;
    capBox.classList.toggle('over', filled > cap);
    capBox.title = filled > cap ? 'Há mais perícias do que o nível permite — suba de nível ou remova algumas.' : '';
  }
  const randBtn = $('#btnRandSkills');
  if (randBtn) randBtn.hidden = !(filled === 0 && mode === 'edit' && session && session.kind === 'npc');
}

/* ---------------- Modo Edição / Visualização (botão único) ---------------- */
function setMode(m) {
  mode = m;
  const inEdit = m === 'edit';
  document.body.classList.toggle('view-mode', m === 'view');
  $('#modeLabel').textContent = inEdit ? 'Modo Edição' : 'Modo Visualização';
  /* o ícone mostra a ação: lápis (entrar em edição) no modo visualização; página (ver) no modo edição */
  $('#icoEdit').toggleAttribute('hidden', inEdit);
  $('#icoView').toggleAttribute('hidden', !inEdit);
  const mt = $('#modeToggle');
  mt.setAttribute('aria-pressed', String(inEdit));
  mt.setAttribute('aria-label', inEdit ? 'Modo visualização' : 'Modo edição');
  mt.title = inEdit ? 'Ir para o modo de visualização' : 'Ir para o modo de edição';
  $('#viewBanner').hidden = m !== 'view';
  refreshEditable(); computeLocks();
  $$('#invEditor select').forEach((sel) => { sel.disabled = m === 'view'; });
  if (m === 'view') invBoxEdit = null;
  const aht = $('#aspectHelpText');
  if (aht) aht.readOnly = m === 'view';
  renderInventory();
  if (typeof session !== 'undefined' && session) { try { saveResume(); } catch (e) {} }
}
/* Em visualização, apenas campos com data-keep continuam editáveis
   (HP, PD, dano/cura, consequências e extras). */
function refreshEditable() {
  $$('#sheet input, #sheet textarea').forEach((el) => {
    if (el.dataset.keep !== undefined) { el.readOnly = false; return; }
    if (el.classList.contains('skill-box')) return; // resolvido em computeLocks()
    el.readOnly = (mode === 'view');
  });
}

/* ---------------- Pontos de Destino (máximo fixo 3) ---------------- */
function renderPD() {
  $('#pdCur').textContent = pd.cur;
  $('#pdTotal').textContent = pd.total;
  $('#pdMinus').disabled = pd.cur <= 0;
  $('#pdPlus').disabled = pd.cur >= pd.total;
}

/* ---------------- HP: dano e cura ---------------- */
function hpVals() {
  return {
    cur: Math.max(0, parseInt($('#hpCur').value, 10) || 0),
    tot: Math.max(0, parseInt($('#hpTot').value, 10) || 0)
  };
}
function clampHP() {
  const { cur, tot } = hpVals();
  $('#hpTot').value = tot;
  $('#hpCur').value = Math.min(cur, tot);
}
function flash(el) {
  el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump');
}
function flashBtn(el, cls) {
  el.classList.remove('flash-red', 'flash-green'); void el.offsetWidth; el.classList.add(cls);
}
/* Multiplicador do dano: soma ADITIVA dos extras das consequências MARCADAS.
   Cada × conta só o que passa de 1 (2,0 → +1,0; 1,5 → +0,5):
   total = 1 + (×₁−1) + (×₂−1)… O total pode passar de 2,5; o × individual não. */
function computeDmgMult() {
  let total = 1; const parts = [];
  $$('#conseqList .conseq').forEach((row) => {
    const cb = $('.c-apply input', row);
    if (!cb || !cb.checked) return;
    if (!$('textarea', row).value.trim()) return;
    const m = clampMult($('.mult input', row).value);
    if (m <= 1) return;
    parts.push(m - 1);
    total += m - 1;
  });
  total = Math.round(total * 10) / 10; /* mata poeira de ponto flutuante */
  return { total: total, parts: parts };
}
function fmtMult(v) { return v.toFixed(1).replace('.', ','); }
function fmtNum(v) { return Number.isInteger(v) ? String(v) : fmtMult(v); }
/* Lembrete fixo enquanto o dano está digitado: "5 × (1 + 1,0 + 0,5) = 12,5 → 13" */
function updateDmgPreview() {
  const pv = $('#dmgPreview'); if (!pv) return;
  const n = Math.max(0, parseInt($('#dmgIn').value, 10) || 0);
  if (n <= 0) { pv.hidden = true; return; }
  const { total, parts } = computeDmgMult();
  pv.hidden = false;
  if (total > 1) {
    const exact = n * total;
    const aplicado = Math.max(1, Math.round(exact));
    const conta = '<b>' + n + '</b> × (1 + ' + parts.map(fmtMult).join(' + ') + ')';
    pv.classList.add('warn');
    /* seta só quando o arredondamento muda o número (12,5 → 13; 10 fica 10) */
    pv.innerHTML = exact === aplicado
      ? conta + ' = <b>' + aplicado + '</b> de dano'
      : conta + ' = ' + fmtNum(exact) + ' → <b>' + aplicado + '</b> de dano';
  } else {
    pv.classList.remove('warn');
    pv.textContent = n + ' de dano direto no HP';
  }
}
function applyDamage() {
  const n = Math.max(0, parseInt($('#dmgIn').value, 10) || 0);
  if (n <= 0) { toast('Informe quantos pontos de dano foram recebidos.'); return; }
  const { total } = computeDmgMult();
  const aplicado = Math.max(1, Math.round(n * total));
  clampHP();
  const { tot } = hpVals();
  const novo = Math.max(0, (parseInt($('#hpCur').value, 10) || 0) - aplicado);
  $('#hpCur').value = novo;
  $('#dmgIn').value = '';
  updateDmgPreview();
  flash($('#hpCur')); flashBtn($('#btnDmg'), 'flash-red'); scheduleSave();
  toast(total > 1
    ? 'Dano aplicado: ' + n + ' × ' + fmtMult(total) + ' = −' + aplicado + ' HP (' + novo + '/' + tot + ').'
    : 'Dano aplicado: −' + aplicado + ' HP (' + novo + '/' + tot + ').');
}
function applyHeal() {
  const n = Math.max(0, parseInt($('#healIn').value, 10) || 0);
  if (n <= 0) { toast('Informe quantos pontos serão curados.'); return; }
  clampHP();
  const { tot } = hpVals();
  const novo = Math.min(tot, (parseInt($('#hpCur').value, 10) || 0) + n);
  $('#hpCur').value = novo;
  $('#healIn').value = '';
  flash($('#hpCur')); flashBtn($('#btnHeal'), 'flash-green'); scheduleSave();
  toast('Cura aplicada: +' + n + ' HP (' + novo + '/' + tot + ').');
}

/* ---------------- Consequências dinâmicas (multiplicador ×1.0–×2.5) ---------------- */
const ICON_TRASH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"></path><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"></path><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path><path d="M10 11v6"></path><path d="M14 11v6"></path></svg>';
const ICON_CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.2 4.2L19 7"></path></svg>';
const ICON_X = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"></path></svg>';
function conseqRow(n, c) {
  c = c || {};
  const div = document.createElement('div');
  div.className = 'conseq';
  div.innerHTML =
    '<span class="tag">Linha ' + n + '</span>' +
    '<label class="c-apply" title="Marque para o × desta consequência entrar na conta do próximo dano">' +
      '<input type="checkbox" data-keep aria-label="Aplicar a linha ' + n + ' ao dano">' +
      '<span>dano</span>' +
    '</label>' +
    '<textarea class="field" rows="1" data-keep data-max-h="52" placeholder="Condição ou dano persistente…"></textarea>' +
    '<span class="mult" title="Multiplicador de dano (×1.0 a ×2.5)">' +
      '<i aria-hidden="true">×</i>' +
      '<input type="number" min="1" max="2.5" step="0.1" placeholder="1.0" data-keep aria-label="Multiplicador de dano da linha ' + n + '">' +
    '</span>' +
    '<button class="conseq-del edit-only" type="button" title="Excluir esta consequência" aria-label="Excluir a linha ' + n + '">' + ICON_TRASH + '</button>';
  $('textarea', div).value = c.text || '';
  $('.mult input', div).value = clampMult(c.mult).toFixed(1);
  if (c.applied) { $('.c-apply input', div).checked = true; div.classList.add('on'); }
  return div;
}
function renderConsequences(list) {
  const box = $('#conseqList');
  box.innerHTML = '';
  /* Lista vazia ([]) é preservada — o padrão de 4 linhas só vale quando não há lista */
  const src = Array.isArray(list)
    ? list
    : [{ mult: 1, text: '' }, { mult: 1, text: '' }, { mult: 1, text: '' }, { mult: 1, text: '' }];
  src.forEach((c, i) => box.appendChild(conseqRow(i + 1, c)));
  updateDmgPreview();
}
function renumberConseqs() {
  $$('#conseqList .conseq').forEach((row, i) => { $('.tag', row).textContent = 'Linha ' + (i + 1); });
}
/* ---------------- Façanhas (Stunts) em quadros dinâmicos ---------------- */
function stuntCoolOf(row) {
  return Math.max(0, Math.min(99, parseInt(row && row.dataset.cool, 10) || 0));
}
function stuntCdOf(row) {
  const cool = stuntCoolOf(row);
  return Math.max(0, Math.min(cool, parseInt(row && row.dataset.cd, 10) || 0));
}
function updateStuntCoolUI(row) {
  if (!row) return;
  const cool = stuntCoolOf(row), cd = stuntCdOf(row);
  const btn = $('.stunt-cd', row);
  if (btn) {
    if (cool > 0) {
      btn.hidden = false;
      btn.textContent = String(cd > 0 ? cd : cool);
      btn.classList.toggle('on', cd > 0);
      btn.title = cd > 0 ? ('Recarga: faltam ' + cd + ' turno(s)') : ('Recarga: ' + cool + ' turno(s)');
      btn.setAttribute('aria-label', cd > 0
        ? ('Recarga ativa, faltam ' + cd + ' turno(s). Toque para diminuir.')
        : ('Recarga de ' + cool + ' turno(s). Toque para usar e iniciar a contagem.'));
    } else {
      btn.hidden = true;
      btn.textContent = '';
      btn.classList.remove('on');
      btn.removeAttribute('title');
      btn.setAttribute('aria-label', 'Contador de recarga');
    }
  }
  row.classList.toggle('cooling', cool > 0 && cd > 0);
}
function stuntRow(n, st) {
  const div = document.createElement('div');
  div.className = 'stunt';
  const cool = Math.max(0, Math.min(99, parseInt(st && st.cool, 10) || 0));
  const cd = Math.max(0, Math.min(cool, parseInt(st && st.cd, 10) || 0));
  div.dataset.cool = String(cool);
  div.dataset.cd = String(cd);
  const rawLabel = String((st && st.label) || '');
  const rawText = String((st && st.text) || '');
  div.dataset.label = rawLabel;
  div.innerHTML =
    '<div class="aspect-head">' +
      '<span class="num">' + String(n).padStart(2, '0') + '</span>' +
      '<div class="aspect-label stunt-title" role="button" tabindex="0"></div>' +
      '<button class="ib aspect-ib stunt-del edit-only" type="button" title="Excluir esta façanha" aria-label="Excluir esta façanha ' + n + '">' + ICON_TRASH + '</button>' +
    '</div>' +
    '<div class="stunt-body">' +
      '<button class="stunt-cd" type="button" aria-label="Contador de recarga" hidden></button>' +
      '<div class="aspect-text stunt-text"></div>' +
    '</div>';
  const title = $('.stunt-title', div);
  title.textContent = rawLabel || 'Nome da façanha';
  title.classList.toggle('is-empty', !rawLabel);
  $('.stunt-text', div).textContent = rawText;
  updateStuntCoolUI(div);
  return div;
}
/* Rótulos que pertencem à descrição da façanha anterior (Recarga: 1 turno., Custo: ...)
   e não devem virar um quadro separado. */
const STUNT_SUBLABELS = {
  'recarga': 1, 'custo': 1, 'duração': 1, 'duracao': 1, 'efeito': 1, 'limite': 1,
  'gatilho': 1, 'requisito': 1, 'pré-requisito': 1, 'pre-requisito': 1,
  'observação': 1, 'observacao': 1, 'obs': 1, 'nota': 1, 'bônus': 1, 'bonus': 1
};
function isStuntSubLabel(label) {
  return !!STUNT_SUBLABELS[String(label || '').trim().toLowerCase().replace(/\s+/g, ' ')];
}
function looksLikeStuntLabel(label) {
  const l = String(label || '').trim();
  if (isStuntSubLabel(l)) return false;
  if (l.length < 2 || l.length > 80) return false;
  if (!/^[A-ZÁÉÍÓÚÂÊÔÃÕÇ]/.test(l)) return false;
  if (/[.!?;:]/.test(l)) return false;
  const words = l.split(/\s+/);
  if (words.length > 12) return false;
  const connectors = { de: 1, da: 1, do: 1, das: 1, dos: 1, e: 1, a: 1, o: 1, em: 1, com: 1, para: 1, por: 1, no: 1, na: 1, nas: 1, nos: 1, ao: 1, aos: 1, 'à': 1, 'às': 1 };
  for (const w of words) {
    const first = Array.from(w)[0] || '';
    if (/^[A-ZÁÉÍÓÚÂÊÔÃÕÇ]/.test(first)) continue;
    if (connectors[w.toLowerCase()]) continue;
    return false;
  }
  return true;
}
/* Separa um texto antigo de façanhas ("Nome: descrição. Outro Nome: ...")
   em quadros individuais sem perder nada do que estava escrito. */
function splitStuntsText(raw) {
  const s = String(raw == null ? '' : raw);
  if (!s.trim()) return [];
  const len = s.length;
  const splits = [];
  for (let i = 0; i < len; i++) {
    if (s[i] !== ':') continue;
    if (i + 1 < len && !/\s/.test(s[i + 1])) continue;
    let start = i;
    while (start > 0 && !/[\n.!?]/.test(s[start - 1])) start--;
    let a = start; while (a < i && /\s/.test(s[a])) a++;
    let b = i; while (b > a && /\s/.test(s[b - 1])) b--;
    const cand = s.slice(a, b);
    if (!looksLikeStuntLabel(cand)) continue;
    splits.push({ labelStart: a, labelEnd: b });
  }
  if (!splits.length) return [{ label: '', text: s.trim() }];
  const cards = [];
  const prefix = s.slice(0, splits[0].labelStart).trim();
  if (prefix) cards.push({ label: '', text: prefix });
  for (let i = 0; i < splits.length; i++) {
    const sp = splits[i];
    const end = i + 1 < splits.length ? splits[i + 1].labelStart : len;
    const label = s.slice(sp.labelStart, sp.labelEnd).trim();
    let text = s.slice(sp.labelEnd + 1, end).replace(/^[ \t]*\n?/, '').replace(/^[ \t]+/, '').trim();
    cards.push({ label: label, text: text });
  }
  return cards;
}
/* Começo de cada frase com maiúscula (início do texto, depois de . ! ? … e após quebra de linha) */
function capSentences(str) {
  return String(str == null ? '' : str).replace(/(^|[.!?…]\s+|\n\s*)([a-záéíóúâêôãõç])/g,
    function (m, pre, ch) { return pre + ch.toUpperCase(); });
}
function detectStuntCool(text) {
  const m = /recarga\s*:\s*(\d{1,2})\s*(?:turnos?|rodadas?)/i.exec(String(text || ''));
  if (!m) return 0;
  return Math.max(0, Math.min(99, parseInt(m[1], 10) || 0));
}
function normalizeStunts(raw) {
  let list, legacy = false;
  if (Array.isArray(raw)) {
    list = raw.map((s) => typeof s === 'string'
      ? { label: '', text: s }
      : { label: (s && s.label) || '', text: (s && s.text) || '',
          cool: s && s.cool, cd: s && s.cd });
  } else if (typeof raw === 'string') {
    legacy = !!raw.trim();
    list = raw.trim() ? [{ label: '', text: raw }] : [];
  } else {
    return { list: [{ label: '', text: '', cool: 0, cd: 0 }], changed: false };
  }
  let changed = legacy;
  /* 1) separa textos com várias façanhas ("Nome: ... Outro Nome: ...") */
  const flat = [];
  list.forEach((item) => {
    const label = String(item.label || '').trim();
    const text = String(item.text == null ? '' : item.text);
    if (text.trim()) {
      const parts = splitStuntsText(text);
      if (parts.length > 1) {
        changed = true;
        if (!parts[0].label) {
          flat.push({ label: label, text: parts[0].text, cool: item.cool, cd: item.cd });
          parts.slice(1).forEach((p) => flat.push({ label: p.label, text: p.text }));
        } else {
          if (label) flat.push({ label: label, text: '', cool: item.cool, cd: item.cd });
          parts.forEach((p) => flat.push({ label: p.label, text: p.text }));
        }
        return;
      }
    }
    flat.push({ label: label, text: text, cool: item.cool, cd: item.cd });
  });
  /* 2) junta quadros que separaram "Recarga: ..." na descrição anterior */
  const merged = [];
  flat.forEach((item) => {
    if (item.label && isStuntSubLabel(item.label) && merged.length) {
      const prev = merged[merged.length - 1];
      const piece = item.label + (item.text.trim() ? ': ' + item.text.trim() : ':');
      prev.text = (prev.text || '').replace(/\s+$/, '');
      prev.text = prev.text ? prev.text + ' ' + piece : piece;
      changed = true;
      return;
    }
    merged.push(item);
  });
  /* 3) recarga: usa a salva; se nunca foi definida, lê "Recarga: N turnos" do texto */
  const out = merged.map((item) => {
    let text = String(item.text || '');
    const capped = capSentences(text);
    if (capped !== text) { text = capped; changed = true; }
    let cool;
    if (item.cool == null || item.cool === '') {
      cool = detectStuntCool(text);
      if (cool > 0) changed = true;
    } else {
      cool = Math.max(0, Math.min(99, parseInt(item.cool, 10) || 0));
    }
    const cd = Math.max(0, Math.min(cool, parseInt(item.cd, 10) || 0));
    return { label: item.label || '', text: text, cool: cool, cd: cd };
  });
  if (!out.length && legacy) out.push({ label: '', text: '', cool: 0, cd: 0 });
  return { list: out, changed: changed };
}
function renumberStunts() {
  $$('#stuntList .stunt').forEach((row, i) => {
    const n = i + 1;
    $('.num', row).textContent = String(n).padStart(2, '0');
    const del = $('.stunt-del', row);
    if (del) { del.title = 'Excluir esta façanha'; del.setAttribute('aria-label', 'Excluir façanha ' + n); }
    const lab = $('.stunt-title', row);
    if (lab) lab.setAttribute('aria-label', 'Editar façanha ' + n + (row.dataset.label ? ': ' + row.dataset.label : ''));
  });
}
function renderStunts(list) {
  const box = $('#stuntList');
  if (!box) return;
  box.innerHTML = '';
  (Array.isArray(list) ? list : []).forEach((s, i) => box.appendChild(stuntRow(i + 1, s)));
  renumberStunts();
  if (typeof mode !== 'undefined' && mode === 'view') refreshEditable();
}
/* ---------------- Inventário — maleta estilo RE4 (vários bolsos/mochilas) ---------------- */
function invNewId() { return 'i' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
function invIsMaster() { return !!(session && session.master); }
function invStateHasItems(raw) {
  if (!raw) return false;
  if (Array.isArray(raw)) return raw.length > 0;
  if (Array.isArray(raw.containers)) return raw.containers.some((c) => c && Array.isArray(c.items) && c.items.length);
  return false;
}
function invDefaultContainers() {
  return [{ id: invNewId(), name: 'Bolso 1', cols: INV_DEF_COLS, rows: INV_DEF_ROWS, items: [] }];
}
function invFitsIn(items, cols, rows, x, y, w, h, ignoreId) {
  if (x < 0 || y < 0 || x + w > cols || y + h > rows) return false;
  return !items.some((o) => o.id !== ignoreId && x < o.x + o.w && x + w > o.x && y < o.y + o.h && y + h > o.y);
}
function invFindSpotIn(items, cols, rows, w, h) {
  for (let y = 0; y <= rows - h; y++) {
    for (let x = 0; x <= cols - w; x++) {
      if (invFitsIn(items, cols, rows, x, y, w, h, null)) return { x: x, y: y };
    }
  }
  return null;
}
function invSanitizeItems(raw, cols, rows, seen) {
  const out = [];
  const arr = Array.isArray(raw) ? raw : [];
  arr.forEach((r) => {
    if (!r || typeof r !== 'object') return;
    const w = Math.max(1, Math.min(cols, parseInt(r.w, 10) || 1));
    const h = Math.max(1, Math.min(rows, parseInt(r.h, 10) || 1));
    let x = Math.max(0, Math.min(cols - w, parseInt(r.x, 10) || 0));
    let y = Math.max(0, Math.min(rows - h, parseInt(r.y, 10) || 0));
    let id = (typeof r.id === 'string' && r.id) ? r.id : invNewId();
    while (seen.has(id)) id = invNewId();
    seen.add(id);
    const it = {
      id: id, name: String(r.name == null ? 'Item' : r.name), x: x, y: y, w: w, h: h,
      note: String(r.note == null ? '' : r.note),
      qty: Math.max(1, Math.min(999999, parseInt(r.qty, 10) || 1)),
      stack: !!r.stack
    };
    if (!invFitsIn(out, cols, rows, x, y, w, h, null)) {
      const spot = invFindSpotIn(out, cols, rows, w, h);
      if (spot) { it.x = spot.x; it.y = spot.y; }
    }
    out.push(it);
  });
  return out;
}
function invSanitize(raw) {
  const seen = new Set();
  const mk = (r, idx) => {
    const cols = Math.max(1, Math.min(INV_MAX, parseInt(r.cols, 10) || INV_DEF_COLS));
    const rows = Math.max(1, Math.min(INV_MAX, parseInt(r.rows, 10) || INV_DEF_ROWS));
    let id = (typeof r.id === 'string' && r.id) ? r.id : invNewId();
    while (seen.has(id)) id = invNewId();
    seen.add(id);
    return {
      id: id,
      name: String(r.name == null || r.name === '' ? ('Bolso ' + (idx + 1)) : r.name),
      cols: cols, rows: rows,
      items: invSanitizeItems(r.items, cols, rows, seen)
    };
  };
  /* formato antigo: lista de itens numa grade 8×6 vira um bolso */
  if (Array.isArray(raw)) {
    return [{ id: invNewId(), name: 'Bolso 1', cols: 8, rows: 6, items: invSanitizeItems(raw, 8, 6, seen) }];
  }
  if (raw && typeof raw === 'object' && Array.isArray(raw.containers)) {
    return raw.containers.map((r, i) => (r && typeof r === 'object') ? mk(r, i) : null).filter(Boolean);
  }
  return invDefaultContainers();
}
function invContainer(cid) { return invContainers.find((c) => c.id === cid) || null; }
function invFits(c, x, y, w, h, ignoreId) { return invFitsIn(c.items, c.cols, c.rows, x, y, w, h, ignoreId); }
function invFindSpot(c, w, h) { return invFindSpotIn(c.items, c.cols, c.rows, w, h); }
function invSelected() {
  if (!invSel) return null;
  const c = invContainer(invSel.cid); if (!c) return null;
  const it = c.items.find((o) => o.id === invSel.id); if (!it) return null;
  return { c: c, it: it };
}
function invItemQty(it) { return Math.max(1, Math.min(999999, parseInt(it.qty, 10) || 1)); }
function invStackMatch(a, b) {
  if (!a || !b || !a.stack || !b.stack) return false;
  const na = String(a.name || '').trim().toLowerCase(), nb = String(b.name || '').trim().toLowerCase();
  return !!na && na === nb;
}
function invIsLongName(it) { return String(it.name || '').length > 16 && it.w * it.h <= 2; }
function invItemLabel(it) {
  const q = invItemQty(it);
  return (it.name || 'Item') + (it.stack && q > 1 ? ' ×' + q : '') + (it.note ? ' — ' + it.note : '');
}
function invNameLineH(fs) { return fs <= 9 ? 1.08 : 1.12; }
function fitInvItemName(el) {
  const inner = $('.inv-item-in', el), nm = $('.inv-item-name', el);
  if (!inner || !nm || !inner.clientHeight || !inner.clientWidth) return;
  const ics = getComputedStyle(inner);
  const contentH = inner.clientHeight - parseFloat(ics.paddingTop || 0) - parseFloat(ics.paddingBottom || 0);
  const gap = parseFloat(ics.rowGap || ics.gap || 0) || 0;
  const others = Array.prototype.filter.call(inner.children, function (c) { return c !== nm; });
  const otherH = others.reduce(function (n, c) { return n + c.offsetHeight; }, 0);
  const availH = Math.max(4, contentH - otherH - gap * others.length);
  const isS1 = el.classList.contains('s1');
  const maxFs = isS1 ? 14 : 15, minFs = isS1 ? 7 : 7.5;
  nm.style.flex = '0 0 auto';
  nm.style.display = 'block';
  nm.style.webkitLineClamp = 'unset';
  nm.style.overflow = 'visible';
  let chosen = minFs, fits = false;
  for (let fs = maxFs; fs >= minFs - 0.001; fs -= 0.5) {
    nm.style.fontSize = fs + 'px';
    nm.style.lineHeight = String(invNameLineH(fs));
    if (nm.scrollHeight <= availH + 1) { chosen = fs; fits = true; break; }
  }
  nm.style.fontSize = chosen + 'px';
  nm.style.lineHeight = String(invNameLineH(chosen));
  if (fits) {
    nm.style.display = 'block';
    nm.style.webkitLineClamp = 'unset';
    nm.style.overflow = 'visible';
  } else {
    /* nome muito longo para o quadro: usa o maior número de linhas que cabe, com reticências */
    const lines = Math.max(1, Math.floor((availH + 1) / (chosen * invNameLineH(chosen))));
    nm.style.display = '-webkit-box';
    nm.style.webkitLineClamp = String(lines);
    nm.style.overflow = 'hidden';
  }
}
function fitInvNames() {
  const box = $('#invContainers');
  if (!box || !box.clientWidth) return;
  Array.prototype.forEach.call(box.querySelectorAll('.inv-item'), fitInvItemName);
}
function refreshInvItemEl(c, it) {
  const el = document.querySelector('.inv-item[data-cid="' + c.id + '"][data-id="' + it.id + '"]');
  if (!el) return;
  const nm = $('.inv-item-name', el);
  if (nm) nm.textContent = it.name || 'Item';
  const inner = $('.inv-item-in', el);
  if (inner) {
    const q = invItemQty(it);
    let badge = $('.inv-item-qty', inner);
    if (it.stack && q > 1) {
      if (!badge) {
        badge = document.createElement('span');
        badge.className = 'inv-item-qty';
        const sz = $('.inv-item-size', inner);
        inner.insertBefore(badge, sz || null);
      }
      badge.textContent = '×' + q;
    } else if (badge) badge.remove();
  }
  el.classList.toggle('long', invIsLongName(it));
  const sz = $('.inv-item-size', el);
  if (sz) sz.textContent = it.w + '×' + it.h;
  el.title = invItemLabel(it);
  fitInvItemName(el);
}
function updateInvSelBar() {
  const bar = $('#invSelBar'); if (!bar) return;
  const sel = invSelected();
  const show = !!(sel && mode === 'edit');
  bar.hidden = !show;
  document.body.classList.toggle('inv-sel-active', show);
  if (!show) return;
  const q = invItemQty(sel.it);
  $('#invSelName').textContent = (sel.it.name || 'Item') + (sel.it.stack && q > 1 ? ' ×' + q : '');
  $('#invSelRotate').hidden = sel.it.w === sel.it.h;
}
function fillSelect(sel, max, val, suffix) {
  if (!sel) return;
  sel.innerHTML = '';
  for (let n = 1; n <= max; n++) {
    const o = document.createElement('option');
    o.value = String(n); o.textContent = n + (suffix || '');
    sel.appendChild(o);
  }
  if (val) sel.value = String(val);
}
function updateInvEditor() {
  const ed = $('#invEditor'); if (!ed) return;
  const sel = invSelected();
  if (!sel || !invEditorOpen) { ed.hidden = true; return; }
  const c = sel.c, it = sel.it;
  const ro = mode === 'view';
  ed.hidden = false;
  $('#invEdTitle').textContent = (mode === 'view' ? 'Item' : 'Editar item') + ' — ' + (c.name || 'Bolso');
  fillSelect($('#invW'), c.cols, it.w, ' quadr.');
  fillSelect($('#invH'), c.rows, it.h, ' quadr.');
  $('#invName').value = it.name || '';
  $('#invNote').value = it.note || '';
  $('#invStack').checked = !!it.stack;
  $('#invQty').value = String(invItemQty(it));
  $('#invQty').disabled = ro || !it.stack;
  const mv = $('#invMoveBox');
  if (mv) {
    mv.innerHTML = '';
    invContainers.forEach((o) => {
      const opt = document.createElement('option');
      opt.value = o.id; opt.textContent = o.name || 'Bolso';
      mv.appendChild(opt);
    });
    mv.value = c.id;
    mv.disabled = ro || invContainers.length < 2;
  }
  $('#invName').readOnly = ro;
  $('#invNote').readOnly = ro;
  $('#invW').disabled = ro;
  $('#invH').disabled = ro;
  autoGrow($('#invNote'));
}
function renderInventory() {
  const box = $('#invContainers'); if (!box) return;
  box.innerHTML = '';
  if (!invContainers.some((c) => c.id === invActive)) invActive = invContainers.length ? invContainers[0].id : null;
  const master = invIsMaster();
  let totalItems = 0, totalUsed = 0, totalCells = 0;
  invContainers.forEach((c) => {
    const used = c.items.reduce((n, it) => n + it.w * it.h, 0);
    totalItems += c.items.length; totalUsed += used; totalCells += c.cols * c.rows;
    const wrap = document.createElement('div');
    wrap.className = 'inv-box' + (c.id === invActive ? ' active' : '');
    wrap.dataset.cid = c.id;

    const head = document.createElement('div');
    head.className = 'inv-box-head';
    const title = document.createElement('div');
    title.className = 'inv-box-title';
    const b = document.createElement('b'); b.textContent = c.name || 'Bolso';
    const sz = document.createElement('span'); sz.className = 'inv-box-size'; sz.textContent = c.cols + '×' + c.rows;
    title.append(b, sz);
    head.appendChild(title);
    if (master) {
      const eb = document.createElement('button');
      eb.type = 'button';
      eb.className = 'btn tiny edit-only inv-master';
      eb.dataset.act = 'edit-box';
      eb.textContent = invBoxEdit === c.id ? 'Fechar edição' : 'Editar bolso';
      head.appendChild(eb);
    }
    wrap.appendChild(head);

    if (master && invBoxEdit === c.id && mode === 'edit') {
      const ed = document.createElement('div');
      ed.className = 'inv-box-edit edit-only inv-master';
      ed.innerHTML =
        '<div class="inv-box-edit-row">' +
          '<div><label class="lbl">Nome do bolso</label><input class="field inv-box-name" type="text" autocomplete="off" placeholder="Ex.: Bolso esquerdo, Mochila…"></div>' +
          '<div class="inv-fld-sm"><label class="lbl">Largura</label><select class="field inv-box-cols"></select></div>' +
          '<div class="inv-fld-sm"><label class="lbl">Altura</label><select class="field inv-box-rows"></select></div>' +
        '</div>' +
        '<div class="inv-ed-actions"><button class="btn tiny inv-box-del" type="button">Excluir bolso</button></div>';
      $('.inv-box-name', ed).value = c.name || '';
      fillSelect($('.inv-box-cols', ed), INV_MAX, c.cols, '');
      fillSelect($('.inv-box-rows', ed), INV_MAX, c.rows, '');
      wrap.appendChild(ed);
    }

    const grid = document.createElement('div');
    grid.className = 'inv-grid';
    grid.dataset.cid = c.id;
    grid.style.gridTemplateColumns = 'repeat(' + c.cols + ',1fr)';
    grid.style.gridTemplateRows = 'repeat(' + c.rows + ',1fr)';
    grid.style.aspectRatio = c.cols + '/' + c.rows;
    for (let y = 0; y < c.rows; y++) {
      for (let x = 0; x < c.cols; x++) {
        const cell = document.createElement('div');
        cell.className = 'inv-cell';
        cell.dataset.x = String(x); cell.dataset.y = String(y);
        if (x === c.cols - 1) cell.style.borderRight = '0';
        if (y === c.rows - 1) cell.style.borderBottom = '0';
        grid.appendChild(cell);
      }
    }
    c.items.forEach((it) => {
      const el = document.createElement('div');
      const selected = invSel && invSel.cid === c.id && invSel.id === it.id;
      el.className = 'inv-item' + (it.w === 1 && it.h === 1 ? ' s1' : '') + (invIsLongName(it) ? ' long' : '') + (selected ? ' sel' : '');
      el.dataset.id = it.id;
      el.dataset.cid = c.id;
      el.style.left = (it.x / c.cols * 100) + '%';
      el.style.top = (it.y / c.rows * 100) + '%';
      el.style.width = (it.w / c.cols * 100) + '%';
      el.style.height = (it.h / c.rows * 100) + '%';
      const inner = document.createElement('div');
      inner.className = 'inv-item-in';
      const nm = document.createElement('span');
      nm.className = 'inv-item-name';
      nm.textContent = it.name || 'Item';
      inner.appendChild(nm);
      const qtyN = invItemQty(it);
      if (it.stack && qtyN > 1) {
        const qb = document.createElement('span');
        qb.className = 'inv-item-qty';
        qb.textContent = '×' + qtyN;
        inner.appendChild(qb);
      }
      if (it.w > 1 || it.h > 1) {
        const s = document.createElement('span');
        s.className = 'inv-item-size';
        s.textContent = it.w + '×' + it.h;
        inner.appendChild(s);
      }
      el.appendChild(inner);
      el.title = invItemLabel(it);
      grid.appendChild(el);
    });
    wrap.appendChild(grid);
    box.appendChild(wrap);
  });
  if (!invContainers.length) {
    const p = document.createElement('p');
    p.className = 'inv-empty';
    p.textContent = 'Sem bolsos.';
    box.appendChild(p);
  }
  updateInvEditor();
  updateInvSelBar();
  fitInvNames();
}
function openInvEditor(cid, id, focusName) {
  invSel = { cid: cid, id: id };
  invEditorOpen = true;
  invActive = cid;
  renderInventory();
  if (focusName) {
    setTimeout(() => { try { const inp = $('#invName'); inp.focus(); inp.select(); } catch (e) {} }, 30);
  } else {
    setTimeout(() => { try { const ed = $('#invEditor'); if (ed && !ed.hidden) ed.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (e) {} }, 30);
  }
}
function closeInvEditor() {
  invSel = null;
  invEditorOpen = false;
  const ed = $('#invEditor'); if (ed) ed.hidden = true;
  $$('.inv-item.sel').forEach((el) => el.classList.remove('sel'));
  updateInvSelBar();
}
function rotateInvSelected() {
  const sel = invSelected(); if (!sel || mode === 'view') return;
  const c = sel.c, it = sel.it;
  if (it.w === it.h) return;
  const w = it.h, h = it.w;
  if (!invFits(c, it.x, it.y, w, h, it.id)) { toast('Não cabe virado aqui — mova o item antes.', 'warn'); return; }
  it.w = w; it.h = h;
  renderInventory(); scheduleSave();
}
function wireInventory() {
  const box = $('#invContainers');
  if (!box) return;
  let invSuppressClick = false;
  box.addEventListener('click', (e) => {
    const btnEdit = e.target.closest && e.target.closest('[data-act="edit-box"]');
    if (btnEdit) {
      const wrap = btnEdit.closest('.inv-box');
      const cid = wrap && wrap.dataset.cid;
      if (!cid) return;
      invBoxEdit = (invBoxEdit === cid) ? null : cid;
      invActive = cid;
      renderInventory();
      if (invBoxEdit) setTimeout(() => { try { const inp = $('.inv-box[data-cid="' + cid + '"] .inv-box-name'); if (inp) { inp.focus(); inp.select(); } } catch (err) {} }, 30);
      return;
    }
    const btnDel = e.target.closest && e.target.closest('.inv-box-del');
    if (btnDel) {
      if (!invIsMaster() || mode !== 'edit') return;
      const wrap = btnDel.closest('.inv-box');
      const cid = wrap && wrap.dataset.cid;
      const c = invContainer(cid);
      if (!c) return;
      const msg = 'Excluir o bolso "' + (c.name || 'Bolso') + '"' + (c.items.length ? ' e seus ' + c.items.length + ' item(ns)' : '') + '?';
      if (!window.confirm(msg)) return;
      invContainers = invContainers.filter((o) => o.id !== cid);
      if (invSel && invSel.cid === cid) closeInvEditor();
      if (invActive === cid) invActive = invContainers.length ? invContainers[0].id : null;
      if (invBoxEdit === cid) invBoxEdit = null;
      renderInventory(); scheduleSave();
      toast('Bolso excluído.');
      return;
    }
    const elItem = e.target.closest && e.target.closest('.inv-item');
    if (elItem) {
      if (invSuppressClick) return;
      const cid = elItem.dataset.cid, id = elItem.dataset.id;
      if (mode === 'view') { openInvEditor(cid, id, false); return; }
      if (!invSel || invSel.cid !== cid || invSel.id !== id) {
        invSel = { cid: cid, id: id };
        invEditorOpen = false;
        invActive = cid;
        renderInventory();
      }
      return;
    }
    const cell = e.target.closest && e.target.closest('.inv-cell');
    if (!cell || mode !== 'edit') return;
    const grid = cell.closest('.inv-grid');
    const cid = grid && grid.dataset.cid;
    const c = invContainer(cid);
    if (!c) return;
    const x = parseInt(cell.dataset.x, 10), y = parseInt(cell.dataset.y, 10);
    if (!invFits(c, x, y, 1, 1, null)) return;
    const it = { id: invNewId(), name: '', x: x, y: y, w: 1, h: 1, note: '', qty: 1, stack: false };
    c.items.push(it);
    invActive = c.id;
    renderInventory();
    openInvEditor(c.id, it.id, true);
    scheduleSave();
  });
  box.addEventListener('input', (e) => {
    const t = e.target;
    if (!t.classList) return;
    if (t.classList.contains('inv-box-name')) {
      if (!invIsMaster() || mode !== 'edit') return;
      const wrap = t.closest('.inv-box'); const c = wrap && invContainer(wrap.dataset.cid);
      if (!c) return;
      c.name = t.value;
      const b = wrap.querySelector('.inv-box-head .inv-box-title b');
      if (b) b.textContent = t.value || 'Bolso';
      scheduleSave();
    }
  });
  box.addEventListener('change', (e) => {
    const t = e.target;
    if (!t.classList) return;
    if (t.classList.contains('inv-box-cols') || t.classList.contains('inv-box-rows')) {
      if (!invIsMaster() || mode !== 'edit') return;
      const wrap = t.closest('.inv-box'); const c = wrap && invContainer(wrap.dataset.cid);
      if (!c) return;
      const cols = t.classList.contains('inv-box-cols') ? (parseInt(t.value, 10) || c.cols) : c.cols;
      const rows = t.classList.contains('inv-box-rows') ? (parseInt(t.value, 10) || c.rows) : c.rows;
      const fits = c.items.every((it) => it.x + it.w <= cols && it.y + it.h <= rows);
      if (!fits) {
        toast('Não cabe — remova ou mova os itens que ficam fora antes de diminuir o bolso.', 'warn');
        t.value = String(t.classList.contains('inv-box-cols') ? c.cols : c.rows);
        return;
      }
      c.cols = cols; c.rows = rows;
      renderInventory(); scheduleSave();
      toast('Bolso: ' + cols + '×' + rows + '.');
    }
  });
  box.addEventListener('pointerdown', (e) => {
    if (mode !== 'edit') return;
    const el = e.target.closest && e.target.closest('.inv-item');
    if (!el) return;
    const grid = el.closest('.inv-grid');
    const c = invContainer(grid && grid.dataset.cid);
    if (!c) return;
    const it = c.items.find((o) => o.id === el.dataset.id);
    if (!it) return;
    /* Primeiro toque só destaca o item; arrastar só depois de destacado. */
    const isSel = invSel && invSel.cid === c.id && invSel.id === it.id;
    if (!isSel) return;
    e.preventDefault();
    const rect = el.getBoundingClientRect();
    const start = { px: e.clientX, py: e.clientY };
    const grabX = ((e.clientX - rect.left) / rect.width) * it.w;
    const grabY = ((e.clientY - rect.top) / rect.height) * it.h;
    const ghost = el.cloneNode(true);
    ghost.classList.remove('sel', 'dragging', 'bad');
    ghost.classList.add('inv-ghost');
    ghost.style.width = rect.width + 'px';
    ghost.style.height = rect.height + 'px';
    ghost.style.left = rect.left + 'px';
    ghost.style.top = rect.top + 'px';
    let moved = false, lastTarget = null, hoverBox = null;
    const clearHover = () => {
      if (hoverBox) { hoverBox.classList.remove('drop-target'); hoverBox = null; }
    };
    const posGhost = (ev) => {
      ghost.style.left = (ev.clientX - (grabX / it.w) * rect.width) + 'px';
      ghost.style.top = (ev.clientY - (grabY / it.h) * rect.height) + 'px';
    };
    const computeTarget = (ev) => {
      const under = document.elementFromPoint(ev.clientX, ev.clientY);
      const g = under && under.closest && under.closest('.inv-grid');
      const b = under && under.closest && under.closest('.inv-box');
      const boxEl = g ? g.closest('.inv-box') : b;
      if (!boxEl) { clearHover(); return null; }
      const tc = invContainer(boxEl.dataset.cid);
      if (!tc) { clearHover(); return null; }
      if (hoverBox !== boxEl) { clearHover(); hoverBox = boxEl; hoverBox.classList.add('drop-target'); }
      if (g) {
        const r = g.getBoundingClientRect();
        const cw = r.width / tc.cols, ch = r.height / tc.rows;
        const nx = Math.max(0, Math.min(tc.cols - it.w, Math.round((ev.clientX - r.left) / cw - grabX)));
        const ny = Math.max(0, Math.min(tc.rows - it.h, Math.round((ev.clientY - r.top) / ch - grabY)));
        const over = tc.items.find((o) => !(tc.id === c.id && o.id === it.id) && invStackMatch(o, it) &&
          nx < o.x + o.w && nx + it.w > o.x && ny < o.y + o.h && ny + it.h > o.y);
        if (over) return { c: tc, x: over.x, y: over.y, merge: over };
        if (!invFits(tc, nx, ny, it.w, it.h, tc.id === c.id ? it.id : null)) return null;
        return { c: tc, x: nx, y: ny, merge: null };
      }
      /* Soltou no cabeçalho do bolso: encaixa no primeiro espaço livre. */
      if (tc.id === c.id) return null;
      const spot = invFindSpot(tc, it.w, it.h);
      if (!spot) return null;
      return { c: tc, x: spot.x, y: spot.y, merge: null };
    };
    try { el.setPointerCapture(e.pointerId); } catch (err) {}
    el.classList.add('dragging');
    document.body.appendChild(ghost);
    const move = (ev) => {
      if (!moved && (Math.abs(ev.clientX - start.px) > 5 || Math.abs(ev.clientY - start.py) > 5)) moved = true;
      if (!moved) return;
      posGhost(ev);
      lastTarget = computeTarget(ev);
      ghost.classList.toggle('bad', !lastTarget);
    };
    const end = (ev) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      el.classList.remove('dragging', 'bad');
      clearHover();
      ghost.remove();
      if (!moved) { lastTarget = null; return; }
      invSuppressClick = true;
      setTimeout(() => { invSuppressClick = false; }, 80);
      const cancelled = ev && ev.type === 'pointercancel';
      const drop = cancelled ? null : lastTarget;
      if (!drop) { renderInventory(); return; }
      const tc = drop.c;
      if (drop.merge) {
        const qTotal = Math.min(999999, invItemQty(drop.merge) + invItemQty(it));
        drop.merge.qty = qTotal;
        c.items = c.items.filter((o) => o.id !== it.id);
        invActive = tc.id;
        invSel = { cid: tc.id, id: drop.merge.id };
        renderInventory(); scheduleSave();
        toast('Itens empilhados (×' + qTotal + ').');
        return;
      }
      if (tc.id === c.id && drop.x === it.x && drop.y === it.y) { renderInventory(); return; }
      c.items = c.items.filter((o) => o.id !== it.id);
      it.x = drop.x; it.y = drop.y;
      tc.items.push(it);
      invActive = tc.id;
      invSel = { cid: tc.id, id: it.id };
      renderInventory(); scheduleSave();
      if (tc.id !== c.id) toast('Item movido para ' + (tc.name || 'Bolso') + '.');
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  });
  $('#invEdClose').addEventListener('click', closeInvEditor);
  $('#invDone').addEventListener('click', closeInvEditor);
  const selEdit = $('#invSelEdit'), selRotate = $('#invSelRotate'), selClose = $('#invSelClose');
  if (selEdit) selEdit.addEventListener('click', () => {
    const sel = invSelected(); if (!sel) return;
    openInvEditor(sel.c.id, sel.it.id, false);
  });
  if (selRotate) selRotate.addEventListener('click', rotateInvSelected);
  if (selClose) selClose.addEventListener('click', closeInvEditor);
  const stackCb = $('#invStack'), qtyInp = $('#invQty'), moveSel = $('#invMoveBox');
  if (stackCb) stackCb.addEventListener('change', () => {
    const sel = invSelected(); if (!sel || mode === 'view') return;
    sel.it.stack = !!stackCb.checked;
    if (!sel.it.stack) sel.it.qty = 1;
    qtyInp.disabled = !sel.it.stack;
    qtyInp.value = String(invItemQty(sel.it));
    renderInventory(); scheduleSave();
  });
  if (qtyInp) {
    qtyInp.addEventListener('input', () => {
      const sel = invSelected(); if (!sel || mode === 'view') return;
      const n = parseInt(qtyInp.value, 10);
      sel.it.qty = (isFinite(n) && n > 0) ? Math.min(999999, n) : 1;
      refreshInvItemEl(sel.c, sel.it);
      scheduleSave();
    });
    qtyInp.addEventListener('change', () => {
      const sel = invSelected(); if (!sel) return;
      qtyInp.value = String(invItemQty(sel.it));
    });
  }
  if (moveSel) moveSel.addEventListener('change', () => {
    const sel = invSelected(); if (!sel || mode === 'view') return;
    const from = sel.c, it = sel.it, to = invContainer(moveSel.value);
    if (!to || to.id === from.id) return;
    const spot = invFindSpot(to, it.w, it.h);
    if (!spot) {
      toast('Não cabe ' + it.w + '×' + it.h + ' em ' + (to.name || 'Bolso') + '.', 'warn');
      moveSel.value = from.id;
      return;
    }
    from.items = from.items.filter((o) => o.id !== it.id);
    it.x = spot.x; it.y = spot.y;
    to.items.push(it);
    invActive = to.id;
    invSel = { cid: to.id, id: it.id };
    renderInventory(); scheduleSave();
    toast('Item movido para ' + (to.name || 'Bolso') + '.');
  });
  $('#btnInvAdd').addEventListener('click', () => {
    if (mode !== 'edit') return;
    const c = invContainer(invActive) || invContainers[0];
    if (!c) { toast(invIsMaster() ? 'Crie um bolso primeiro em “+ Bolso / mochila”.' : 'Nenhum bolso no inventário.', 'warn'); return; }
    const spot = invFindSpot(c, 1, 1);
    if (!spot) { toast('Não cabe outro item 1×1 em ' + (c.name || 'Bolso') + '.', 'warn'); return; }
    const it = { id: invNewId(), name: '', x: spot.x, y: spot.y, w: 1, h: 1, note: '', qty: 1, stack: false };
    c.items.push(it);
    invActive = c.id;
    renderInventory();
    openInvEditor(c.id, it.id, true);
    scheduleSave();
  });
  $('#btnInvAddBox').addEventListener('click', () => {
    if (!invIsMaster() || mode !== 'edit') return;
    const c = { id: invNewId(), name: 'Bolso ' + (invContainers.length + 1), cols: INV_DEF_COLS, rows: INV_DEF_ROWS, items: [] };
    invContainers.push(c);
    invActive = c.id;
    invBoxEdit = c.id;
    renderInventory(); scheduleSave();
    toast('Bolso adicionado — ajuste nome e tamanho.');
    setTimeout(() => { try { const inp = $('.inv-box[data-cid="' + c.id + '"] .inv-box-name'); if (inp) { inp.focus(); inp.select(); } } catch (err) {} }, 40);
  });
  $('#invName').addEventListener('input', () => {
    const sel = invSelected(); if (!sel || mode === 'view') return;
    sel.it.name = $('#invName').value;
    refreshInvItemEl(sel.c, sel.it);
    scheduleSave();
  });
  $('#invNote').addEventListener('input', () => {
    const sel = invSelected(); if (!sel || mode === 'view') return;
    sel.it.note = $('#invNote').value;
    refreshInvItemEl(sel.c, sel.it);
    scheduleSave();
  });
  const applySize = () => {
    const sel = invSelected(); if (!sel || mode === 'view') return;
    const c = sel.c, it = sel.it;
    const w = parseInt($('#invW').value, 10) || it.w;
    const h = parseInt($('#invH').value, 10) || it.h;
    if (!invFits(c, it.x, it.y, w, h, it.id)) {
      toast('Não cabe nesse tamanho na posição atual — mova o item ou diminua.', 'warn');
      $('#invW').value = String(it.w); $('#invH').value = String(it.h);
      return;
    }
    it.w = w; it.h = h;
    renderInventory(); scheduleSave();
  };
  $('#invW').addEventListener('change', applySize);
  $('#invH').addEventListener('change', applySize);
  $('#invRotate').addEventListener('click', rotateInvSelected);
  $('#invDelete').addEventListener('click', () => {
    const sel = invSelected(); if (!sel || mode === 'view') return;
    const c = sel.c, it = sel.it;
    if (!window.confirm('Remover "' + (it.name || 'Item') + '" do bolso?')) return;
    c.items = c.items.filter((o) => o.id !== it.id);
    closeInvEditor();
    renderInventory(); scheduleSave();
    toast('Item removido.');
  });
  let invFitRaf = 0;
  const queueInvFit = () => {
    if (invFitRaf) return;
    invFitRaf = requestAnimationFrame(() => { invFitRaf = 0; fitInvNames(); });
  };
  window.addEventListener('resize', queueInvFit);
  window.addEventListener('orientationchange', queueInvFit);
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => { try { fitInvNames(); } catch (e) {} }).catch(() => {});
  }
}

/* ---------------- Ficha (abas) x Mapa (tela própria) ---------------- */
function updateViewSwitch() {
  const sw = $('#viewSwitch');
  if (!sw) return;
  $$('.view-btn', sw).forEach((b) => {
    const on = b.dataset.view === roomView;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  const tabsBar = $('#sheetTabs');
  if (tabsBar) tabsBar.hidden = roomView === 'map';
}
function setRoomView(view, save) {
  roomView = view === 'map' ? 'map' : 'sheet';
  updateViewSwitch();
  const paneMap = $('#paneMap');
  if (roomView === 'map') {
    document.body.classList.remove('notes-open');
    ['paneFicha', 'paneNotes', 'paneInv', 'paneDice'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.hidden = true;
    });
    if (paneMap) paneMap.hidden = false;
    try { stopRollPolling(); } catch (e) {}
    try { Mapa.enter(); } catch (e) {}
  } else {
    if (paneMap) paneMap.hidden = true;
    try { Mapa.leave(); } catch (e) {}
    showPane(sheetPane || 'ficha', false);
  }
  if (save) { try { window.scrollTo(0, 0); } catch (e) {} }
  if (session) saveResume();
}
function wireViewSwitch() {
  const sw = $('#viewSwitch');
  if (!sw) return;
  sw.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('.view-btn');
    if (b) setRoomView(b.dataset.view, true);
  });
}
function wireSheetTabs() {
  const tabs = $('#sheetTabs');
  if (!tabs) return;
  tabs.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('.sheet-tab');
    if (b) showPane(b.dataset.pane, true);
  });
}
/* abas internas da ficha: Ficha / Anotações / Inventário / Dados */
function showPane(pane, save) {
  if (pane === 'map') { setRoomView('map', save); return; }
  const map = { ficha: 'paneFicha', notes: 'paneNotes', inv: 'paneInv', dice: 'paneDice' };
  if (!map[pane]) pane = 'ficha';
  sheetPane = pane;
  const inMap = roomView === 'map';
  document.body.classList.toggle('notes-open', !inMap && pane === 'notes');
  const paneMap = $('#paneMap');
  if (paneMap && !inMap) paneMap.hidden = true;
  Object.keys(map).forEach((k) => {
    const el = document.getElementById(map[k]);
    if (el) el.hidden = inMap || k !== pane;
  });
  $$('#sheetTabs .sheet-tab').forEach((b) => {
    const on = b.dataset.pane === pane;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  /* mantém a aba ativa visível quando a barra de abas rola na horizontal */
  const tabBar = $('#sheetTabs'), tabOn = tabBar && tabBar.querySelector('.sheet-tab.active');
  if (tabBar && tabOn) {
    const br = tabOn.getBoundingClientRect(), wr = tabBar.getBoundingClientRect();
    if (br.left < wr.left) tabBar.scrollLeft -= (wr.left - br.left) + 4;
    else if (br.right > wr.right) tabBar.scrollLeft += (br.right - wr.right) + 4;
  }
  if (inMap) {
    try { stopRollPolling(); } catch (e) {}
  } else {
    if (pane === 'inv') renderInventory();
    if (pane === 'ficha') { try { growAll(); } catch (e) {} }
    if (pane === 'dice') { try { fitDiceHist(); startRollPolling(); } catch (e) {} }
    else { try { stopRollPolling(); } catch (e) {} }
    if (pane === 'notes') requestAnimationFrame(fitNotes);
  }
  if (save) { try { localStorage.setItem('fateModSheet.pane', pane); } catch (e) {} }
  if (session) saveResume();
}
/* Anotações ocupam a tela toda, com margem pequena embaixo (como o mapa) */
function fitNotes() {
  const ta = $('#fNotes');
  if (!ta) return;
  if (roomView !== 'sheet' || sheetPane !== 'notes') return;
  const pane = $('#paneNotes');
  if (!pane || pane.hidden) return;
  const H0 = 300;
  ta.style.height = H0 + 'px';
  const wrap = ta.closest('.wrap');
  const r = ta.getBoundingClientRect();
  const topDoc = r.top + window.scrollY;
  let contentBottom;
  if (wrap) contentBottom = wrap.getBoundingClientRect().bottom + window.scrollY;
  else { const pr = $('#page2').getBoundingClientRect(); contentBottom = pr.bottom + window.scrollY; }
  const below = Math.max(0, contentBottom - (topDoc + H0));
  const h = Math.max(180, Math.floor(window.innerHeight - topDoc - below - 10));
  ta.style.height = h + 'px';
}

/* ---------------- Aleatorizar perícias (lista base) ---------------- */
function randomizeSkills(count) {
  if (!session || session.kind !== 'npc') return;
  count = count || 10;
  const total = Math.max(1, Math.min(BASE_SKILLS.length, count));
  const heights = [4, 3, 2, 1, 0];
  let sum = 10;
  const pick = (n) => rollDie(n) - 1;
  while (sum > total) {
    const cols = [0, 1, 2, 3].filter((c) => heights[c] > 0);
    heights[cols[pick(cols.length)]]--; sum--;
  }
  while (sum < total) {
    const cols = [0, 1, 2, 3, 4].filter((c) => heights[c] < 5);
    heights[cols[pick(cols.length)]]++; sum++;
  }
  const names = BASE_SKILLS.slice();
  for (let i = names.length - 1; i > 0; i--) {
    const j = pick(i + 1);
    const tmp = names[i]; names[i] = names[j]; names[j] = tmp;
  }
  const rows = skillBoxes();
  for (let l = 1; l <= 5; l++) rows[l].forEach((inp) => { inp.value = ''; });
  let k = 0;
  for (let c = 0; c < 5; c++) {
    for (let l = 1; l <= heights[c]; l++) {
      if (rows[l] && rows[l][c]) rows[l][c].value = names[k++] || '';
    }
  }
  computeLocks();
  scheduleSave();
  toast('Perícias aleatorizadas.');
}
function wireSkillRandom() {
  const btn = $('#btnRandSkills');
  if (!btn) return;
  btn.addEventListener('click', () => {
    if (mode !== 'edit') return;
    if (!session || session.kind !== 'npc') return;
    randomizeSkills(10);
  });
}

/* ---------------- Popups: informação (i) e dados ---------------- */
const INFO = {
  ident: {
    title: 'Identidade',
    sections: [
      ['Nome', 'Só identifica a ficha e dá nome à aba. Não tem efeito mecânico.'],
      ['Nível', 'Define quantas perícias cabem: <b>9 + nível</b> (máximo 25 no nível 16). No nível 1 valem os 10 blocos em escada; do nível 2 em diante cada nível libera <b>+1 vaga livre</b> em qualquer bloco com apoio.'],
      ['PD — Pontos de Destino', 'Pool de 3, recarregado no começo de cada sessão. <b>Invocar</b> um aspecto custa 1 PD. <b>Forçar</b> um aspecto rende 1 PD se você aceitar a complicação, ou custa 1 PD se recusar.'],
      ['Descrição', 'Aparência, história, personalidade, sotaque — texto livre. Não entra em rolagem; serve para lembrar quem é o personagem.'],
      ['Foto', 'Opcional. Clique no quadro para enviar uma imagem ou em Remover foto para tirar. A foto fica guardada na nuvem junto com a ficha.']
    ]
  },
  aspects: {
    title: 'Aspectos',
    sections: [
      ['O que são', 'Frases que definem o personagem — conceito, problema, vínculos, posses marcantes. Quando um aspecto combina com a cena, pode dar <b>+2</b>, <b>rerrolagem</b> ou <b>permissão narrativa</b>.'],
      ['Invocar e forçar', 'Invocar um aspecto custa 1 PD. Forçar rende 1 PD se você aceitar a complicação, ou custa 1 PD se recusar.'],
      ['Rótulos', 'São 5 espaços; os rótulos (Conceito Alto, Problema, Aspecto 3…) são editáveis. Use-os para lembrar o papel de cada aspecto.']
    ]
  },
  skills: {
    title: 'Perícias — Pirâmide 5×5',
    sections: [
      ['Como rola', 'Some a perícia no <b>d20</b> contra a dificuldade definida pela mesa. Perícias customizadas valem se combinadas com o mestre.'],
      ['Pirâmide', 'No nível 1 a pirâmide é obrigatória: 1 perícia em +4, 2 em +3, 3 em +2 e 4 em +1 — os 10 blocos em escada.'],
      ['Vagas por nível', 'Cada nível acima do 1 dá <b>+1 vaga livre</b> para qualquer bloco com apoio. Vagas = <b>9 + nível</b> (máximo 25 no nível 16).'],
      ['Apoio', 'Só preencha um bloco se o bloco diretamente abaixo, na mesma coluna, estiver preenchido. Apagar um bloco apaga quem dependia dele.']
    ]
  },
  extras: {
    title: 'Extras',
    sections: [
      ['O que vai aqui', 'Equipamento, magias, veículos, contatos e poderes — tudo que não é perícia nem façanha.'],
      ['Regras', 'Poder pago com PD (como a hipnose) entra aqui e não conta como façanha. Equipamento com efeito mecânico relevante é tratado como façanha.'],
      ['Itens', 'Itens com espaço e quantidade vão na aba <b>Inventário</b>.']
    ]
  },
  stunts: {
    title: 'Façanhas (Stunts)',
    sections: [
      ['O que são', 'Habilidades especiais do personagem. Façanhas passivas valem.'],
      ['Limite', 'A mesa usa <b>3 façanhas ativas por ficha</b>; ao subir de nível dá para criar uma nova ou ativar uma guardada.'],
      ['Adicionar e excluir', 'Cada façanha fica no seu próprio quadro, com nome e descrição. Use <b>+ Adicionar façanha</b> para criar mais e a lixeira do quadro para excluir.'],
      ['Formato', 'Padrão: <b>nome, efeito, duração e recarga</b>. Tempo sempre em turnos: “Dura 3 turnos.”, “Recarga: 2 turnos.” ou “Recarga: 1 cena.”.']
    ]
  },
  vitals: {
    title: 'HP & Consequências',
    sections: [
      ['HP', 'Total e atual. Dano e cura alteram o HP atual. Zerar o HP não é morte automática: o mestre decide narrativamente.'],
      ['Receber dano', 'Digite o dano do golpe. Se houver consequências marcadas com ×, o total é multiplicado e arredondado, e sai direto do HP atual.'],
      ['Receber cura', 'Soma ao HP atual sem passar do total.'],
      ['Consequências', 'Cada linha é um aspecto com multiplicador de dano <b>×1,0 a ×2,5</b>. Marque <b>dano</b> nas que valem para o próximo golpe. Consequência <b>local</b> só multiplica dano naquele local; <b>geral</b> multiplica qualquer dano. Dura até ser tratada.'],
      ['Multiplicador', 'Os multiplicadores somam de forma aditiva: ×1,4 + ×1,2 = ×1,6. O total pode passar de 2,5; o × individual não.']
    ]
  },
  notes: {
    title: 'Anotações',
    sections: [
      ['Anotações', 'Espaço livre para resumo da sessão, pistas, NPCs conhecidos, combinações fechadas, planos, tesouros, dívidas e ideias. Não tem efeito mecânico.']
    ]
  },
  sync: {
    title: 'Salvamento automático',
    sections: []
  },
  map: {
    title: 'Mapa da mesa',
    sections: [
      ['Só o mestre pode desenhar', 'Só o mestre pode desenhar, usar linha reta, retângulo, texto, borracha e NPCs, e mover os tokens de todos.'],
      ['Jogadores', 'Cada jogador pode mover apenas o próprio token, usar a régua, arrastar o mapa e dar zoom. O botão de mirar centraliza na origem.'],
      ['Grade e navegação', 'O mapa é compartilhado por todos e tem grade infinita só como referência visual: cada quadrado vale <b>1 metro</b>. Arraste com <b>Mover</b> para andar e use a roda do mouse ou pinça para o zoom.']
    ]
  },





  inv: {
    title: 'Inventário',
    sections: [
      ['Bolsos e mochilas', 'O inventário é uma maleta estilo RE4 dividida em bolsos/mochilas. Cada bolso tem seu próprio tamanho (largura × altura em quadradinhos). O mestre pode criar, redimensionar, renomear e excluir bolsos.'],
      ['Itens', 'Clique num quadradinho vazio ou em <b>+ Item</b> para adicionar. Toque num item para destacá-lo; com ele destacado dá para arrastar (inclusive para outro bolso), girar e usar o lápis para editar nome, tamanho, quantidade e anotação.'],
      ['Empilhar', 'Marque <b>Empilhável</b> e informe a quantidade para vários itens iguais ocuparem um só espaço (ex.: dinheiro, facas). Arrastar um item empilhável em cima de outro de mesmo nome junta as quantidades.'],
      ['Tamanho', 'Cada item ocupa um retângulo de quadradinhos (ex.: 1×1, 2×3). Itens não podem se sobrepor nem sair do bolso.'],
      ['Mestre', 'Só o mestre vê os controles <b>Editar bolso</b> e <b>+ Bolso / mochila</b>. Jogadores continuam podendo adicionar, mover e editar itens nos bolsos que existem.']
    ]
  }
};
function openModal(el) {
  if (!el) return;
  $$('.modal').forEach((m) => { if (m !== el) m.hidden = true; });
  el.hidden = false;
}
function closeModals() { $$('.modal').forEach((m) => { m.hidden = true; }); }
function openInfo(key) {
  const data = INFO[key];
  if (!data) return;
  $('#infoModalTitle').textContent = data.title;
  const body = $('#infoModalBody');
  body.innerHTML = '';
  let sections = data.sections;
  if (key === 'sync') {
    const when = lastSavedAt
      ? (new Date(lastSavedAt).toLocaleDateString('pt-BR') + ' ' + hhmm(new Date(lastSavedAt)))
      : '—';
    sections = [
      ['Salvamento automático', 'A ficha salva sozinha na nuvem alguns segundos depois de cada edição.'],
      ['Último salvamento', when]
    ];
  }
  if (key === 'inv') {
    let totalItems = 0, totalUsed = 0, totalCells = 0;
    invContainers.forEach((c) => {
      const used = c.items.reduce((n, it) => n + it.w * it.h, 0);
      totalItems += c.items.length; totalUsed += used; totalCells += c.cols * c.rows;
    });
    let html = invContainers.length + (invContainers.length === 1 ? ' bolso' : ' bolsos') +
      ' · ' + totalItems + (totalItems === 1 ? ' item' : ' itens') +
      ' · ' + totalUsed + '/' + totalCells + ' quadrinhos';
    if (invContainers.length) {
      html += '<br>' + invContainers.map((c) => {
        const used = c.items.reduce((n, it) => n + it.w * it.h, 0);
        return '<b>' + esc(c.name || 'Bolso') + '</b> (' + c.cols + '×' + c.rows + '): ' +
          c.items.length + (c.items.length === 1 ? ' item' : ' itens') + ' · ' + used + '/' + (c.cols * c.rows);
      }).join('<br>');
    }
    sections = [['Contagem', html]].concat(sections);
  }
  sections.forEach(([h, t]) => {
    const sec = document.createElement('div');
    sec.className = 'info-sec';
    const hh = document.createElement('h3'); hh.textContent = h;
    const pp = document.createElement('p'); pp.innerHTML = t;
    sec.append(hh, pp);
    body.appendChild(sec);
  });
  openModal($('#infoModal'));
  setTimeout(() => { try { $('#infoModalClose').focus(); } catch (e) {} }, 30);
}
/* ---------------- Aspectos: "quando usar" (migra das anotações antigas) ---------------- */
function splitAspectNotes(notes, aspects) {
  const helps = aspects.map(() => '');
  if (!notes) return { notes: notes || '', helps: helps };
  const m = /(^|\n)---\s*Aspectos:\s*quando usar\s*---\s*\n([\s\S]*?)(?=\n---\s|\n===|$)/i.exec(notes);
  if (!m) return { notes: notes, helps: helps };
  const norm = (v) => String(v || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ').trim();
  m[2].split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean).forEach((block) => {
    const lines = block.split('\n');
    const head = lines[0].replace(/\s*\([^)]*\)\s*$/, '').trim();
    const body = lines.slice(1).join('\n').trim();
    const idx = aspects.findIndex((a) =>
      (norm(a.text) && norm(a.text) === norm(head)) ||
      (norm(a.label) && norm(a.label) === norm(head)));
    if (idx >= 0 && !helps[idx]) helps[idx] = body;
  });
  const before = notes.slice(0, m.index);
  const after = notes.slice(m.index + m[0].length);
  const cleaned = (before + '\n' + after).replace(/\n{3,}/g, '\n\n').trim();
  return { notes: cleaned, helps: helps };
}
function openAspectHelp(idx) {
  const a = $$('.aspect')[idx];
  if (!a) return;
  aspectHelpIdx = idx;
  const label = ($('.aspect-label', a).value || '').trim();
  $('#aspectModalTitle').textContent = 'Aspecto 0' + (idx + 1) + (label ? ' — ' + label : '');
  const ta = $('#aspectHelpText');
  ta.value = aspectHelp[idx] || '';
  ta.readOnly = mode === 'view';
  openModal($('#aspectModal'));
  if (mode === 'edit') setTimeout(() => { try { ta.focus(); } catch (e) {} }, 30);
}
function wireAspectHelp() {
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('.aspect-ib');
    if (!b) return;
    openAspectHelp(parseInt(b.dataset.aspect, 10) || 0);
  });
  $('#aspectModalClose').addEventListener('click', closeModals);
  $('#aspectModal').addEventListener('click', (e) => { if (e.target === e.currentTarget) closeModals(); });
  $('#aspectHelpText').addEventListener('input', () => {
    if (aspectHelpIdx < 0 || mode === 'view') return;
    aspectHelp[aspectHelpIdx] = $('#aspectHelpText').value;
    scheduleSave();
  });
}

function wireInfo() {
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('.ib[data-info]');
    if (!b) return;
    openInfo(b.dataset.info);
  });
  const sb = $('#syncInfoBtn');
  if (sb) sb.addEventListener('click', () => openInfo('sync'));
  $('#infoModalClose').addEventListener('click', closeModals);
  $('#infoModal').addEventListener('click', (e) => { if (e.target === e.currentTarget) closeModals(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModals(); });
}
function rollDie(sides) {
  const max = Math.floor(4294967296 / sides) * sides;
  const a = new Uint32Array(1);
  let v;
  do { crypto.getRandomValues(a); v = a[0]; } while (v >= max);
  return (v % sides) + 1;
}
/* Ajuste discreto de sequência nos d20 de ficha de PJ (não aparece na tela).
   Cada resultado abaixo de 12 soma +2% à chance de cair acima de 15;
   ao cair acima de 15, o contador zera. Fichas de NPC não usam isso. */
const PITY_PREFIX = 'mp.rollAux.';
function pityOn() { return !!(session && session.kind === 'pj'); }
function pityKey() { return PITY_PREFIX + ((session && session.id) || 'pj'); }
function pityGet() {
  try { return Math.max(0, Math.min(15, parseInt(localStorage.getItem(pityKey()), 10) || 0)); } catch (e) { return 0; }
}
function pitySet(n) {
  try {
    if (n > 0) localStorage.setItem(pityKey(), String(n));
    else localStorage.removeItem(pityKey());
  } catch (e) {}
}
function rollD20Pity() {
  if (!pityOn()) return rollDie(20);
  const streak = pityGet();
  const goodP = Math.min(1, 0.25 + 0.02 * streak);
  const u = (rollDie(1000) - 1) / 1000;
  if (u < goodP) {
    pitySet(0);
    return 16 + rollDie(5) - 1;
  }
  const v = rollDie(15);
  if (v < 12) pitySet(Math.min(15, streak + 1));
  return v;
}
/* ---------------- Pool de rolagens compartilhada (/rolls) ----------------
   Ficam só as 20 últimas. Rolagem feita pelo mestre estando numa ficha de
   NPC não é gravada (e entradas marcadas como NPC são filtradas na leitura).
   A cor do nome de cada PJ fica em /public/rollColors/{id}. */
const ROLL_LIMIT = 20;
const ROLL_TTL_MS = 15 * 60 * 1000; // rolagens antigas somem do chat de dados a cada 15 min
const ROLL_POLL_MS = 2500;
const rollDeleting = {}; // chaves de /rolls já em exclusão (evita repetir)
const ROLL_DEFAULT_COLOR = '#111111';
const ROLL_PRESETS = ['#111111', '#37474f', '#c62828', '#ad1457', '#6a1b9a', '#283593', '#1565c0', '#00838f', '#2e7d32', '#ef6c00', '#f9a825', '#8d6e63', '#f48fb1', '#b39ddb', '#90caf9', '#a5d6a7', '#ffe082', '#ffab91'];
let rollPool = [];        // entradas normalizadas, mais novas primeiro
let rollColors = {};      // id do PJ -> { color, at }
let rollPollTimer = null, rollPolling = false;
let rollListSig = null, rollColorSig = null;

function rollHex(v) { v = String(v || '').trim(); return /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : ''; }
function rollContrast(hex) {
  const h = rollHex(hex) || ROLL_DEFAULT_COLOR;
  const c = [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]
    .map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); });
  const lum = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  return lum > 0.42 ? '#111111' : '#ffffff';
}
function rollColorOf(id, fallback) {
  const own = rollColors[id] && rollColors[id].color;
  return rollHex(own) || rollHex(fallback) || ROLL_DEFAULT_COLOR;
}
async function saveRollColor(id, color) {
  const c = rollHex(color) || ROLL_DEFAULT_COLOR;
  const at = Date.now();
  await dbPut('/public/rollColors/' + encodeURIComponent(id), { color: c, at: at });
  rollColors[id] = { color: c, at: at };
  rollColorSig = JSON.stringify(rollColors);
  renderRollPool(false);
  return c;
}
function rollEntryOk(r) {
  if (!r || typeof r !== 'object') return false;
  if (r.kind === 'npc' || r.hidden === true || r.npc === true) return false; // NPC do mestre nunca aparece
  if (typeof r.at !== 'number' || !isFinite(r.at) || r.at <= 0) return false;
  if (typeof r.total !== 'number' || !isFinite(r.total)) return false;
  if (typeof r.id !== 'string' || !r.id) return false;
  if (typeof r.name !== 'string' || !r.name) return false;
  if (typeof r.expr !== 'string' || !r.expr) return false;
  return true;
}
function rollListFrom(map, now) {
  const cutoff = (now || Date.now()) - ROLL_TTL_MS;
  return Object.keys(map || {}).map((k) => ({ key: k, r: map[k] }))
    .filter((x) => rollEntryOk(x.r) && x.r.at >= cutoff)
    .sort((a, b) => (b.r.at - a.r.at) || (a.key < b.key ? 1 : a.key > b.key ? -1 : 0))
    .slice(0, ROLL_LIMIT).map((x) => x.r);
}
/* apaga do /rolls o que passou de 15 min (roda junto com a leitura do chat) */
function pruneExpiredRolls(raw, now) {
  const cutoff = now - ROLL_TTL_MS;
  Object.keys(raw || {}).forEach((k) => {
    const r = raw[k];
    if (!r || typeof r !== 'object' || typeof r.at !== 'number' || !isFinite(r.at)) return;
    if (r.at >= cutoff || rollDeleting[k]) return;
    rollDeleting[k] = true;
    dbDelete('/rolls/' + encodeURIComponent(k)).catch(() => {}).then(() => { delete rollDeleting[k]; });
  });
}
function renderRollPool(resetScroll) {
  const hist = $('#diceHist'); if (!hist) return;
  const keep = hist.scrollTop;
  hist.innerHTML = '';
  rollPool.forEach((r) => {
    const row = document.createElement('div'); row.className = 'dice-hist-item roll-entry';
    const t = document.createElement('span'); t.className = 'roll-time';
    t.textContent = hhmm(new Date(r.at));
    t.title = new Date(r.at).toLocaleString('pt-BR');
    const who = document.createElement('span'); who.className = 'roll-who';
    who.textContent = r.name;
    const bg = rollColorOf(r.id, r.color);
    who.style.background = bg;
    who.style.color = rollContrast(bg);
    const res = document.createElement('span'); res.className = 'roll-res';
    res.textContent = r.expr + ' = ' + r.total;
    row.append(t, who);
    if (r.by === 'master') {
      const mb = document.createElement('span'); mb.className = 'roll-by'; mb.textContent = 'mestre';
      row.append(mb);
    }
    row.append(res);
    hist.appendChild(row);
  });
  hist.scrollTop = resetScroll ? 0 : keep;
  fitDiceHist();
}
async function fetchRollPool(force) {
  if (rollPolling && !force) return;
  rollPolling = true;
  try {
    const [rr, cc] = await Promise.allSettled([dbGet('/rolls'), dbGet('/public/rollColors')]);
    let listChanged = false, colorChanged = false;
    if (rr.status === 'fulfilled') {
      const raw = rr.value && typeof rr.value === 'object' ? rr.value : {};
      const now = Date.now();
      try { pruneExpiredRolls(raw, now); } catch (e) {}
      const list = rollListFrom(raw, now);
      const sig = list.map((r) => [r.at, r.id, r.name, r.expr, r.total, r.by || ''].join('|')).join('~');
      if (sig !== rollListSig) { rollListSig = sig; rollPool = list; listChanged = true; }
    }
    if (cc.status === 'fulfilled') {
      const map = {};
      const src = cc.value && typeof cc.value === 'object' ? cc.value : {};
      Object.keys(src).forEach((id) => {
        const col = rollHex(src[id] && src[id].color);
        if (col) map[id] = { color: col, at: (src[id] && src[id].at) || 0 };
      });
      const sig = JSON.stringify(map);
      if (sig !== rollColorSig) { rollColorSig = sig; rollColors = map; colorChanged = true; }
    }
    if (listChanged || colorChanged) renderRollPool(listChanged);
  } catch (e) { /* rede oscilou: tenta no próximo ciclo */ }
  finally { rollPolling = false; }
}
function stopRollPolling() {
  if (rollPollTimer) { clearInterval(rollPollTimer); rollPollTimer = null; }
}
function startRollPolling() {
  stopRollPolling();
  fetchRollPool(true);
  rollPollTimer = setInterval(() => { if (document.visibilityState !== 'hidden') fetchRollPool(); }, ROLL_POLL_MS);
}
async function pruneRollPool() {
  const all = await dbGet('/rolls');
  if (!all || typeof all !== 'object') return;
  const keys = Object.keys(all).sort();
  if (keys.length <= ROLL_LIMIT) return;
  const old = keys.slice(0, keys.length - ROLL_LIMIT);
  await Promise.all(old.map((k) => dbDelete('/rolls/' + encodeURIComponent(k)).catch(() => {})));
}
async function publishRoll(entry) {
  await dbPost('/rolls', entry);
  try { await pruneRollPool(); } catch (e) {}
  await fetchRollPool(true);
}
function currentRollEntry(results, mod, total, expr) {
  if (!session || session.kind !== 'pj') return null;
  const groups = [];
  const by = {};
  results.forEach((r) => {
    if (!by[r.sides]) { by[r.sides] = { sides: r.sides, vals: [] }; groups.push(by[r.sides]); }
    by[r.sides].vals.push(r.value);
  });
  return {
    at: Date.now(), id: session.id, name: session.name || 'PJ',
    by: session.master ? 'master' : 'player',
    expr: expr, mod: mod, total: total, groups: groups
  };
}
function fitDiceHist() {
  const hist = $('#diceHist'); if (!hist) return;
  const pane = $('#paneDice');
  if (!pane || pane.hidden) return;
  if (!hist.children.length) { hist.style.maxHeight = ''; return; }
  const top = hist.getBoundingClientRect().top;
  const avail = Math.max(96, Math.floor(window.innerHeight - top - 25));
  hist.style.maxHeight = avail + 'px';
}
function wireDice() {
  if (!$('#diceStage')) return;
  const SIDES = [4, 6, 8, 10, 12, 20, 100];
  const pool = {};
  SIDES.forEach((s) => { pool[s] = 0; });
  let roller = null, logical = [], rolling = false;
  const stage = $('#diceStage');

  function initRoller() {
    if (roller) return;
    if (!(window.DiceRoller && window.DiceRoller.DiceRoller)) return;
    roller = new window.DiceRoller.DiceRoller(stage, 66);
    roller.updateSettings({
      theme: 'theme-solid',
      baseColor: '#ffffff',
      secondaryColor: '#101010',
      textColor: '#101010',
      animation: 'standard',
      randomizeAnimation: true,
      speed: 1.4,
      layoutMode: 'grid',
      dragEnabled: false,
      textScale: 1.35
    });
  }
  /* Gira o dado já com a face final fixada: o resultado é sorteado antes,
     o cubo/poliedro gira em volta e assenta direto na face sorteada. */
  function spinDie(die, sides) {
    const result = sides === 20 ? rollD20Pity() : rollDie(sides);
    die.resultElement.style.transition = 'none';
    die.setResult(result);
    const r = (n) => Math.floor(Math.random() * n);
    const sign = () => (r(2) ? 1 : -1);
    const sx = (2 + r(4)) * 360 * sign();
    const sy = (2 + r(4)) * 360 * sign();
    const sz = (1 + r(3)) * 360 * sign();
    const amp = 5 + r(9);
    const kf = [
      { transform: 'translate(0px, 0px) rotateX(0deg) rotateY(0deg) rotateZ(0deg)' },
      { transform: 'translate(' + (sign() * amp) + 'px,' + (sign() * amp) + 'px) rotateX(' + Math.round(sx * 0.35) + 'deg) rotateY(' + Math.round(sy * 0.45) + 'deg) rotateZ(' + Math.round(sz * 0.4) + 'deg)', offset: 0.28 },
      { transform: 'translate(' + (sign() * amp) + 'px,' + (sign() * amp) + 'px) rotateX(' + Math.round(sx * 0.7) + 'deg) rotateY(' + Math.round(sy * 0.75) + 'deg) rotateZ(' + Math.round(sz * 0.7) + 'deg)', offset: 0.6 },
      { transform: 'translate(0px, 0px) rotateX(' + sx + 'deg) rotateY(' + sy + 'deg) rotateZ(' + sz + 'deg)' }
    ];
    const anim = die.tumbleElement.animate(kf, {
      duration: 1150 + r(350),
      easing: 'cubic-bezier(.18,.7,.2,1)'
    });
    return anim.finished.catch(() => {}).then(() => result);
  }
  function totalCount() { return SIDES.reduce((n, s) => n + pool[s], 0); }
  function renderPool() {
    const box = $('#dicePool');
    box.innerHTML = '';
    SIDES.forEach((s) => {
      if (!pool[s]) return;
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'dice-chip';
      chip.dataset.die = String(s);
      chip.title = 'Tirar um d' + s;
      chip.innerHTML = '<b>' + pool[s] + 'd' + s + '</b><span>×</span>';
      box.appendChild(chip);
    });
    if (totalCount() > 0) {
      const cl = document.createElement('button');
      cl.type = 'button'; cl.className = 'dice-clear'; cl.id = 'diceClear'; cl.textContent = 'limpar';
      box.appendChild(cl);
    }
    $$('#diceBtns button[data-die]').forEach((b) => {
      b.classList.toggle('on', pool[parseInt(b.dataset.die, 10)] > 0);
    });
  }
  function rebuild() {
    initRoller();
    if (!roller) { renderPool(); return; }
    roller.clear();
    logical = [];
    SIDES.forEach((s) => {
      const n = pool[s];
      if (!n) return;
      if (s === 100) {
        for (let i = 0; i < n; i++) {
          const dice = roller.addDie('d10', 2);
          logical.push({ sides: 100, dice: dice });
        }
      } else {
        roller.addDie('d' + s, n).forEach((d) => logical.push({ sides: s, dice: [d] }));
      }
    });
    renderPool();
    fitDiceHist();
  }

  renderPool();

  $('#diceBtns').addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('button[data-die]');
    if (!b || rolling) return;
    const s = parseInt(b.dataset.die, 10);
    if (totalCount() >= 20) { toast('Máximo de 20 dados.', 'warn'); return; }
    pool[s] = (pool[s] || 0) + 1;
    rebuild();
  });
  $('#dicePool').addEventListener('click', (e) => {
    if (rolling) return;
    if (e.target.closest && e.target.closest('#diceClear')) {
      SIDES.forEach((s) => { pool[s] = 0; });
      rebuild();
      $('#diceResult').textContent = '—';
      $('#diceDetail').textContent = '';
      return;
    }
    const chip = e.target.closest && e.target.closest('.dice-chip');
    if (!chip) return;
    const s = parseInt(chip.dataset.die, 10);
    if (pool[s] > 0) pool[s]--;
    rebuild();
  });

  $('#diceRoll').addEventListener('click', async () => {
    if (rolling) return;
    if (totalCount() === 0) { toast('Escolha pelo menos um dado.'); return; }
    initRoller();
    if (!roller || !logical.length) return;
    rolling = true;
    const btn = $('#diceRoll'); btn.disabled = true;
    $('#diceResult').textContent = '…';
    $('#diceDetail').textContent = '';
    let results;
    if (window.DiceRoller && window.DiceRoller.DiceRoller) {
      results = await Promise.all(logical.map(async (entry) => {
        const dieSides = entry.sides === 100 ? 10 : entry.sides;
        const vals = await Promise.all(entry.dice.map((d) => spinDie(d, dieSides)));
        if (entry.sides === 100) {
          let v = ((vals[0] % 10) * 10) + (vals[1] % 10);
          if (v === 0) v = 100;
          return { sides: 100, value: v };
        }
        return { sides: entry.sides, value: vals[0] };
      }));
    } else {
      results = logical.map((entry) => {
        if (entry.sides === 100) {
          let v = (rollDie(10) % 10) * 10 + (rollDie(10) % 10);
          if (v === 0) v = 100;
          return { sides: 100, value: v };
        }
        return { sides: entry.sides, value: entry.sides === 20 ? rollD20Pity() : rollDie(entry.sides) };
      });
    }
    const mod = parseInt($('#diceMod').value, 10) || 0;
    const sum = results.reduce((n, r) => n + r.value, 0);
    const total = sum + mod;
    const groups = {};
    results.forEach((r) => { (groups[r.sides] = groups[r.sides] || []).push(r.value); });
    const parts = SIDES.filter((s) => groups[s]).map((s) => {
      const vals = groups[s];
      return vals.length + 'd' + s + ' [' + vals.join(', ') + ']';
    });
    const modTxt = mod > 0 ? ' + ' + mod : mod < 0 ? ' − ' + Math.abs(mod) : '';
    const expr = parts.join(' + ') + modTxt;
    $('#diceResult').textContent = String(total);
    $('#diceDetail').textContent = expr + ' = ' + total;
    const totalDice = results.length;
    const poolExpr = SIDES.filter((ss) => groups[ss]).map((ss) => {
      const vals = groups[ss];
      const label = (vals.length > 1 ? vals.length : '') + 'D' + ss;
      return label + ((totalDice > 1 || mod !== 0) ? ' [' + vals.join(', ') + ']' : '');
    }).join(' + ') + modTxt;
    const entry = currentRollEntry(results, mod, total, poolExpr);
    if (entry) {
      publishRoll(entry).catch((e) => {
        console.error(e);
        toast('Não consegui publicar a rolagem no histórico.', 'warn');
      });
    }
    fitDiceHist();
    rolling = false; btn.disabled = false;
  });
  let histRaf = 0;
  const queueFit = () => {
    if (histRaf) return;
    histRaf = requestAnimationFrame(() => { histRaf = 0; fitDiceHist(); });
  };
  window.addEventListener('resize', queueFit);
  window.addEventListener('orientationchange', queueFit);
  window.addEventListener('scroll', queueFit, { passive: true });
  if (window.visualViewport) window.visualViewport.addEventListener('resize', queueFit);
}

/* ---------------- Coletar / aplicar estado completo ---------------- */
function collectState() {
  return {
    type: APP_TYPE,
    version: APP_VERSION,
    savedAt: new Date().toISOString(),
    skillsOrder: 'grade 5x5 — linhas de +5 (topo) a +1 (base); colunas da esquerda para a direita; 10 blocos obrigatorios no nivel 1 (+4x1, +3x2, +2x3, +1x4); do nivel 2 em diante o nivel da vagas livres (10 + 1 por nivel) para usar em qualquer bloco com apoio',
    character: {
      name: $('#fName').value,
      level: parseInt($('#fLevel').value, 10) || 1,
      description: $('#fDesc').value,
      photo: { visible: photo.visible, data: photo.data },
      fatePoints: { current: pd.cur, total: pd.total },
      hp: {
        current: parseInt($('#hpCur').value, 10) || 0,
        total: parseInt($('#hpTot').value, 10) || 0
      },
      aspects: $$('.aspect').map((a, i) => ({
        label: $('.aspect-label', a).value,
        text: $('.aspect-text', a).value,
        help: aspectHelp[i] || ''
      })),
      skills: SKILL_LEVELS.map(({ lv }) =>
        $$('.skill-row[data-level="' + lv + '"] .skill-box').map((i) => i.value)),
      extras: $('#fExtras').value,
      stunts: $$('#stuntList .stunt').map((el) => ({
        label: el.dataset.label || '',
        text: $('.stunt-text', el).textContent || '',
        cool: stuntCoolOf(el),
        cd: stuntCdOf(el)
      })),
      notes: $('#fNotes').value,
      consequences: $$('.conseq').map((row) => {
        const cb = $('.c-apply input', row);
        return {
          mult: clampMult($('.mult input', row).value),
          text: $('textarea', row).value,
          applied: !!(cb && cb.checked)
        };
      }),
      inventory: {
        containers: invContainers.map((c) => ({
          id: c.id, name: c.name, cols: c.cols, rows: c.rows,
          items: c.items.map((it) => ({
            id: it.id, name: it.name, x: it.x, y: it.y, w: it.w, h: it.h, note: it.note,
            qty: invItemQty(it), stack: !!it.stack
          }))
        }))
      }
    }
  };
}

function applyState(ch) {
  ch = ch && typeof ch === 'object' ? ch : {};

  $('#fName').value = ch.name || '';
  $('#fLevel').value = ch.level || 1;
  $('#fDesc').value = ch.description || '';

  const ph = ch.photo || {};
  photo.data = (typeof ph.data === 'string' && ph.data) ? ph.data : null;
  photo.visible = ph.visible !== false;

  const fp = ch.fatePoints || {};
  pd.total = PD_MAX;
  pd.cur = parseInt(fp.current, 10);
  if (isNaN(pd.cur)) pd.cur = 3;
  pd.cur = Math.max(0, Math.min(PD_MAX, pd.cur));

  const hp = ch.hp || {};
  $('#hpTot').value = parseInt(hp.total, 10) || 10;
  $('#hpCur').value = parseInt(hp.current, 10) || 10;
  clampHP();

  const aspects = $$('.aspect');
  const aspectData = DEFAULT_ASPECT_LABELS.map((def, i) => {
    const src = (ch.aspects && ch.aspects[i]) || {};
    return { label: src.label || def, text: src.text || '', help: (typeof src.help === 'string') ? src.help : '' };
  });
  const mig = splitAspectNotes(ch.notes || '', aspectData);
  aspectData.forEach((src, i) => {
    const a = aspects[i]; if (!a) return;
    $('.aspect-label', a).value = src.label;
    $('.aspect-text', a).value = src.text;
    aspectHelp[i] = src.help || mig.helps[i] || '';
  });

  const sk = Array.isArray(ch.skills) ? ch.skills : [];
  SKILL_LEVELS.forEach(({ lv }, idx) => {
    const vals = sk[idx] || [];
    $$('.skill-row[data-level="' + lv + '"] .skill-box').forEach((inp, i) => {
      inp.value = vals[i] || '';
    });
  });

  $('#fExtras').value = ch.extras || '';
  const stNorm = normalizeStunts(ch.stunts);
  renderStunts(stNorm.list);
  if (stNorm.changed) {
    /* reescreve as façanhas antigas em quadros separados e salva sozinho */
    stuntsNeedsSave = true;
    setTimeout(() => {
      if (stuntsNeedsSave && !loadingSheet && session) { stuntsNeedsSave = false; try { scheduleSave(); } catch (e) {} }
    }, 400);
  }
  $('#fNotes').value = mig.notes;

  /* Consequências: aceita {mult,text,applied}, formato antigo (string) e lista vazia */
  const cs = Array.isArray(ch.consequences)
    ? ch.consequences.map((c) =>
        typeof c === 'string'
          ? { mult: 1, text: c, applied: false }
          : { mult: clampMult(c && c.mult), text: (c && c.text) || '', applied: !!(c && c.applied) })
    : null;
  renderConsequences(cs);

  /* Perícias sem apoio (JSON editado à mão) são removidas */
  const pruned = pruneSkills();

  /* Inventário: aceita ausente (fichas antigas), lista antiga (vira um bolso 8×6) ou { containers: [...] } */
  invContainers = invSanitize(ch.inventory);
  invActive = invContainers.length ? invContainers[0].id : null;
  invSel = null;
  invBoxEdit = null;

  renderInventory(); renderPhoto(); renderPD(); growAll(); computeLocks(); refreshEditable(); scheduleSave();
  return pruned;
}

/* ---------------- Foto (upload e remover) ---------------- */
function renderPhoto() {
  const hasImg = photo.visible && !!photo.data;
  $('#photoImg').hidden = !hasImg;
  if (photo.data) $('#photoImg').src = photo.data;
  $('#photoPh').hidden = !(photo.visible && !photo.data);
  $('#photoCol').hidden = !photo.visible;
  $('#headGrid').classList.toggle('no-photo', !photo.visible);
  $('#btnAddPhoto').hidden = photo.visible;
  $('#btnRemovePhoto').hidden = !photo.visible;
}

/* ---------------- Salvamento automático (nuvem) ---------------- */
function scheduleSave() {
  if (!session || loadingSheet) return;
  session.dirty = true;
  session.editSeq = (session.editSeq || 0) + 1;
  setSyncStatus('editando…');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(persistNow, 900);
}

/* ---------------- Exportações / Importações (JSON) ---------------- */
function backupJSON() {
  persistNow();
  const name = backupName();
  download(name, new Blob([JSON.stringify(collectState(), null, 2)], { type: 'application/json' }));
  toast('Backup baixado: ' + name);
}
/* Importar ficha: só o mestre, e vira um NPC novo (PJ quem cria é pelo painel). */
async function importCharacter(ch) {
  if (!(session && session.master) && !MP.master) { toast('Só o mestre importa fichas.', 'warn'); return; }
  if (!ch || typeof ch !== 'object') return;
  const name = String(ch.name || 'NPC').trim() || 'NPC';
  const id = 'npc-' + slugify(name) + '-' + randToken(4);
  try {
    await dbPut('/meta/npcs/' + id, { id: id, name: name });
    MP.npcs[id] = { id: id, name: name };
    loadingSheet = true;
    applyState(ch);
    loadingSheet = false;
    await openSession({ id: id, kind: 'npc', role: 'master', master: true, name: name, playerAes: null, lastKey: null }, snapshot());
    persistNow();
    toast('NPC importado: ' + name);
  } catch (e) {
    loadingSheet = false;
    console.error(e);
    toast('Não consegui importar: ' + e.message, 'warn');
  }
}
function importJSONFile(file) {
  const rd = new FileReader();
  rd.onload = () => {
    try {
      const data = JSON.parse(rd.result);
      const ch = data && typeof data === 'object' ? (data.character || data) : null;
      if (!ch || typeof ch !== 'object' || Array.isArray(ch)) throw new Error('formato');
      importCharacter(ch);
    } catch (e) { toast('Arquivo JSON inválido ou incompatível.', 'warn'); }
  };
  rd.readAsText(file);
}

/* ---------------- Sessão completa (todas as abas num arquivo) ----------------
   Mantida no arquivo, sem botão na barra: "Salvar sessão" baixaria todas as abas
   e "Abrir sessão" devolveria todas de uma vez, se a barra voltar a ter o botão. */
const SESSION_TYPE = 'fate-sheets-session';
function sessionFileName() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return 'Sessao Fichas ' + d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) +
         ' ' + p(d.getHours()) + 'h' + p(d.getMinutes()) + '.json';
}
function exportSession() {
  persistNow();
  const data = {
    type: SESSION_TYPE,
    version: 1,
    savedAt: new Date().toISOString(),
    tabs: tabs.map((t) => ({ name: t.name, character: t.state || {} }))
  };
  const name = sessionFileName();
  download(name, new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  toast('Sessão salva: ' + tabs.length + ' ficha(s) em ' + name);
}
function importSessionFile(file) {
  const rd = new FileReader();
  rd.onload = () => {
    let data = null;
    try { data = JSON.parse(rd.result); } catch (e) { data = null; }
    const list = data && Array.isArray(data.tabs) ? data.tabs : null;
    if (!list) { /* não é sessão: tenta como ficha única */
      const ch = data && typeof data === 'object' ? (data.character || data) : null;
      if (!ch || Array.isArray(ch)) { toast('Arquivo de sessão inválido.', 'warn'); return; }
      importCharacter(ch);
      return;
    }
    persistNow();
    let n = 0, usedBlank = false;
    list.forEach((item) => {
      const ch = item && (item.character || item.state || item);
      if (!ch || typeof ch !== 'object' || Array.isArray(ch)) return;
      const cur = currentTab();
      if (!usedBlank && cur && isEmptyState(cur.state)) {
        applyState(ch);
        cur.state = snapshot();
        cur.name = tabName(cur.state);
        usedBlank = true;
      } else {
        openTab(ch);
      }
      n++;
    });
    renderTabs(); persistNow();
    toast('Sessão restaurada: ' + n + ' ficha(s).');
  };
  rd.readAsText(file);
}

/* ---------------- Ligação de eventos ---------------- */
function wire() {
  /* Botão único de modo */
  $('#modeToggle').addEventListener('click', () => {
    const next = mode === 'edit' ? 'view' : 'edit';
    setMode(next);
    toast(next === 'edit' ? 'Modo edição' : 'Modo visualização');
  });

  /* Painel de arquivos */
  $('#btnBackup').addEventListener('click', backupJSON);
  $('#btnSwitch').addEventListener('click', switchButton);
  /* Vários arquivos de uma vez: cada um abre em sua própria aba */
  $('#fileJson').addEventListener('change', (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length) return;
    files.forEach((f) => importJSONFile(f));
  });
  /* Sessão completa (função mantida no arquivo, sem botão na barra) */
  $('#fileSession').addEventListener('change', (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (f) importSessionFile(f);
  });

  /* O nome do personagem vira o nome da aba, ao vivo */
  $('#fName').addEventListener('input', () => {
    const t = currentTab(); if (!t) return;
    t.name = tabName({ name: $('#fName').value });
    setTabLabel(t);
    scheduleSave();
  });

  /* Foto */
  $('#photoFrame').addEventListener('click', (e) => {
    if (e.target.closest && e.target.closest('#btnRemovePhoto')) return; // segurança extra
    if (mode !== 'edit') { toast('Volte ao modo Edição para alterar a foto.'); return; }
    $('#filePhoto').click();
  });
  $('#photoFrame').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('#photoFrame').click(); }
  });
  $('#filePhoto').addEventListener('change', (e) => {
    const f = e.target.files[0]; if (!f) return;
    e.target.value = '';
    if (!/^image\//.test(f.type)) { toast('Escolha um arquivo de imagem.'); return; }
    /* Reduz a foto antes de guardar: foto de celular inteira estoura a cota
       de 5 MB do navegador e derrubava o autosave de todas as abas. */
    shrinkImage(f, 640, (dataUrl) => {
      if (!dataUrl) { toast('Não consegui ler esta imagem.', 'warn'); return; }
      photo.data = dataUrl;
      photo.visible = true;
      renderPhoto(); scheduleSave();
      toast('Foto atualizada.');
    });
  });
  $('#btnRemovePhoto').addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!window.confirm('Remover a foto do personagem? Dá para adicionar de novo depois.')) return;
    photo.data = null; photo.visible = false;
    renderPhoto(); scheduleSave();
    toast('Foto removida — o layout se reorganizou.');
  });
  $('#btnAddPhoto').addEventListener('click', () => {
    photo.visible = true; renderPhoto(); scheduleSave();
    if (!photo.data) $('#photoFrame').scrollIntoView({ behavior: 'smooth', block: 'center' });
  });

  /* Pontos de Destino */
  $('#pdMinus').addEventListener('click', () => {
    if (pd.cur > 0) { pd.cur--; renderPD(); scheduleSave(); }
  });
  $('#pdPlus').addEventListener('click', () => {
    if (pd.cur < pd.total) { pd.cur++; renderPD(); scheduleSave(); }
  });

  /* HP */
  $('#btnDmg').addEventListener('click', applyDamage);
  $('#btnHeal').addEventListener('click', applyHeal);
  $('#dmgIn').addEventListener('input', updateDmgPreview);
  $('#dmgIn').addEventListener('keydown', (e) => { if (e.key === 'Enter') applyDamage(); });
  $('#healIn').addEventListener('keydown', (e) => { if (e.key === 'Enter') applyHeal(); });
  $('#hpCur').addEventListener('change', clampHP);
  $('#hpTot').addEventListener('change', () => { clampHP(); scheduleSave(); });

  /* Nível: além de limitar 1–20, libera blocos na grade de perícias */
  $('#fLevel').addEventListener('change', () => {
    const oldV = parseInt($('#fLevel').value, 10) || 1;
    let v = parseInt($('#fLevel').value, 10) || 1;
    v = Math.max(1, Math.min(20, v));
    $('#fLevel').value = v;
    computeLocks(); scheduleSave();
    const d = skillCapacity(v) - skillCapacity(oldV);
    if (d > 0) toast('Nível ' + v + ': +' + d + ' vaga(s) livre(s) — ' + skillCapacity(v) + ' perícias no total. Use em qualquer bloco com apoio.');
    else if (d < 0) toast('Nível ' + v + ': blocos além do limite voltam a ficar bloqueados (perícias escritas permanecem).');
  });

  /* Façanhas: popup de edição (abre pelo nome), adicionar, excluir e contador */
  let stuntEditRow = null;
  function openStuntEdit(row) {
    if (mode === 'view') return;
    stuntEditRow = row || null;
    $('#stuntModalTitle').textContent = row ? 'Editar façanha' : 'Nova façanha';
    $('#stuntSave').textContent = row ? 'Salvar' : 'Adicionar';
    $('#stuntNameIn').value = row ? (row.dataset.label || '') : '';
    $('#stuntTextIn').value = row ? ($('.stunt-text', row).textContent || '') : '';
    const cool = row ? stuntCoolOf(row) : 0;
    $('#stuntCoolIn').value = cool > 0 ? String(cool) : '';
    openModal($('#stuntModal'));
    setTimeout(() => { try { $('#stuntNameIn').focus(); } catch (e) {} }, 30);
  }
  function closeStuntEdit() {
    $('#stuntModal').hidden = true;
    stuntEditRow = null;
  }
  function saveStuntEdit() {
    if (mode === 'view') { closeStuntEdit(); return; }
    const label = $('#stuntNameIn').value.trim();
    const text = capSentences($('#stuntTextIn').value);
    let cool = parseInt($('#stuntCoolIn').value, 10);
    if (isNaN(cool) || cool < 0) cool = 0;
    if (cool > 99) cool = 99;
    let row = stuntEditRow;
    const isNew = !row;
    if (isNew && !label && !text.trim()) { closeStuntEdit(); return; }
    if (!row) {
      const box = $('#stuntList');
      row = stuntRow(box.children.length + 1, { label: '', text: '', cool: 0, cd: 0 });
      box.appendChild(row);
    }
    row.dataset.label = label;
    const title = $('.stunt-title', row);
    title.textContent = label || 'Nome da façanha';
    title.classList.toggle('is-empty', !label);
    $('.stunt-text', row).textContent = text;
    const prevCool = stuntCoolOf(row);
    let cd = stuntCdOf(row);
    row.dataset.cool = String(cool);
    if (cool === 0) cd = 0;
    else if (prevCool !== cool) cd = Math.min(cd, cool);
    row.dataset.cd = String(cd);
    updateStuntCoolUI(row);
    renumberStunts();
    scheduleSave();
    closeStuntEdit();
    toast(isNew ? 'Façanha adicionada.' : 'Façanha atualizada.');
  }
  $('#btnAddStunt').addEventListener('click', () => {
    if (mode === 'view') return;
    openStuntEdit(null);
  });
  $('#stuntModalClose').addEventListener('click', closeStuntEdit);
  $('#stuntCancel').addEventListener('click', closeStuntEdit);
  $('#stuntSave').addEventListener('click', saveStuntEdit);
  $('#stuntModal').addEventListener('click', (e) => { if (e.target === e.currentTarget) closeStuntEdit(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('#stuntModal').hidden) closeStuntEdit();
    if (e.key === 'Enter' && e.target && e.target.id === 'stuntNameIn' && !$('#stuntModal').hidden) { e.preventDefault(); saveStuntEdit(); }
  });
  $('#stuntList').addEventListener('click', (e) => {
    const cdBtn = e.target.closest && e.target.closest('.stunt-cd');
    if (cdBtn) {
      const row = cdBtn.closest('.stunt');
      const cool = stuntCoolOf(row);
      if (!cool) return;
      let cd = stuntCdOf(row);
      if (cd === 0) cd = cool;      /* 1º toque: liga a recarga (preto) */
      else cd -= 1;                 /* seguintes: diminui 1 por turno */
      if (cd <= 0) cd = 0;          /* de 1 para 0: reseta (branco) */
      row.dataset.cd = String(cd);
      updateStuntCoolUI(row);
      scheduleSave();
      return;
    }
    const titleBtn = e.target.closest && e.target.closest('.stunt-title');
    if (titleBtn) {
      if (mode === 'view') return;
      openStuntEdit(titleBtn.closest('.stunt'));
      return;
    }
    const btn = e.target.closest && e.target.closest('.stunt-del');
    if (!btn || mode === 'view') return;
    if (!window.confirm('Excluir esta façanha?')) return;
    btn.closest('.stunt').remove();
    renumberStunts();
    scheduleSave();
    toast('Façanha removida.');
  });
  $('#stuntList').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const t = e.target.closest && e.target.closest('.stunt-title');
    if (!t || mode === 'view') return;
    e.preventDefault();
    openStuntEdit(t.closest('.stunt'));
  });

  /* Consequências: adicionar, excluir e normalizar multiplicadores */
  $('#btnAddConseq').addEventListener('click', () => {
    const box = $('#conseqList');
    const row = conseqRow(box.children.length + 1, { mult: 1, text: '' });
    box.appendChild(row);
    renumberConseqs();
    autoGrow($('textarea', row));
    scheduleSave();
    $('textarea', row).focus();
    toast('Linha ' + box.children.length + ' adicionada.');
  });
  $('#conseqList').addEventListener('click', (e) => {
    const btn = e.target.closest && e.target.closest('.conseq-del');
    if (!btn) return;
    if (!window.confirm('Excluir esta consequência?')) return;
    btn.closest('.conseq').remove();
    renumberConseqs();
    scheduleSave();
    toast('Consequência removida.');
  });
  $('#conseqList').addEventListener('change', (e) => {
    if (e.target.matches && e.target.matches('.c-apply input')) {
      /* Caixinha "dano": muda o visual da linha e refaz a conta do preview */
      e.target.closest('.conseq').classList.toggle('on', e.target.checked);
      updateDmgPreview();
      scheduleSave();
      return;
    }
    if (e.target.matches && e.target.matches('.mult input')) {
      e.target.value = clampMult(e.target.value).toFixed(1);
      updateDmgPreview();
      scheduleSave();
    }
  });
  /* Digitar numa consequência atualiza o preview do dano */
  $('#conseqList').addEventListener('input', () => { updateDmgPreview(); });

  /* Auto-grow + autosave globais */
  document.addEventListener('input', (e) => {
    if (e.target.tagName === 'TEXTAREA' && e.target.id !== 'fNotes') autoGrow(e.target);
    if (e.target.closest && e.target.closest('#sheet')) scheduleSave();
  });
  let rz = null;
  window.addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => { growAll(); fitNotes(); }, 180); });
}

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
function b64u(buf) {
  let s = '';
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function unb64u(s) {
  s = String(s).replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const bin = atob(s);
  const b = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
  return b;
}
function esc(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function randBytes(n) { const b = new Uint8Array(n); crypto.getRandomValues(b); return b; }
function randToken(n) { return b64u(randBytes(n)); }
function slugify(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'npc';
}
async function aesImportRaw(bytes) {
  return crypto.subtle.importKey('raw', bytes, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}
async function derivePlayerKey(password, saltB64) {
  const base = await crypto.subtle.importKey('raw', te.encode(String(password)), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: unb64u(saltB64), iterations: PBKDF2_ITER, hash: 'SHA-256' },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function encStr(str, key) {
  const iv = randBytes(12);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, te.encode(String(str)));
  return b64u(iv) + '.' + b64u(ct);
}
async function decStr(str, key) {
  try {
    const parts = String(str).split('.');
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64u(parts[0]) }, key, unb64u(parts[1]));
    return td.decode(pt);
  } catch (e) { return null; }
}
async function encJson(obj, key) { return encStr(JSON.stringify(obj), key); }
async function decJson(str, key) {
  const s = await decStr(str, key);
  if (s == null) return null;
  try { return JSON.parse(s); } catch (e) { return null; }
}

async function dbGet(path) {
  const r = await fetch(DB_URL + path + '.json', { cache: 'no-store' });
  if (!r.ok) throw new Error('GET ' + path + ' ' + r.status);
  return r.json();
}
async function dbPut(path, val) {
  const r = await fetch(DB_URL + path + '.json', {
    method: 'PUT', headers: { 'Content-Type': 'text/plain;charset=UTF-8' }, body: JSON.stringify(val)
  });
  if (!r.ok) throw new Error((await r.text()) || ('PUT ' + r.status));
}
async function dbPost(path, val) {
  const r = await fetch(DB_URL + path + '.json', {
    method: 'POST', headers: { 'Content-Type': 'text/plain;charset=UTF-8' }, body: JSON.stringify(val)
  });
  if (!r.ok) throw new Error((await r.text()) || ('POST ' + r.status));
  const j = await r.json();
  return j && j.name;
}
async function dbDelete(path) {
  const r = await fetch(DB_URL + path + '.json', { method: 'DELETE' });
  if (!r.ok) throw new Error((await r.text()) || ('DELETE ' + r.status));
}
async function listRevs(id) {
  const r = await fetch(DB_URL + '/revs/' + encodeURIComponent(id) + '.json?shallow=true', { cache: 'no-store' });
  if (!r.ok) throw new Error('list ' + r.status);
  const txt = await r.text();
  if (!txt || txt === 'null') return [];
  let j = null;
  try { j = JSON.parse(txt); } catch (e) { return []; }
  return j ? Object.keys(j).sort().reverse() : [];
}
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
async function restoreNpc(id) {
  const n = MP.npcs[id];
  if (!n) return;
  const upd = { id: id, name: n.name || id };
  await dbPut('/meta/npcs/' + encodeURIComponent(id), upd);
  MP.npcs[id] = upd;
  toast('NPC restaurado.');
}
async function deleteNpcForever(id) {
  const n = MP.npcs[id];
  if (!n) return;
  await dbDelete('/meta/npcs/' + encodeURIComponent(id));
  delete MP.npcs[id];
  toast('NPC excluído.');
}

async function refreshMeta() {
  const [mp, mn, pub, mm] = await Promise.all([
    dbGet('/meta/players'), dbGet('/meta/npcs'), dbGet('/public/players'), dbGet('/meta/master')
  ]);
  MP.metaPlayers = mp || {};
  MP.npcs = mn || {};
  MP.publicPlayers = pub || {};
  MP.masterMeta = mm || null;
}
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

function hhmm(d) {
  const p = (v) => String(v).padStart(2, '0');
  return p(d.getHours()) + ':' + p(d.getMinutes());
}
function setSyncStatus(txt) { const el = $('#syncStatus'); if (el) el.textContent = txt || ''; }

/* ---------- Salvar na nuvem ---------- */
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

/* ---------- Abrir ficha / sessão ---------- */
function emptyCharacter() { return {}; }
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

/* ---------- Sincronização ao vivo (consulta a cada 6 s) ---------- */
function startPolling() {
  clearInterval(pollTimer);
  pollTimer = setInterval(pollRemote, 6000);
}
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

/* ---------- Portão: lista de Players / mestre / config ---------- */
function showGate() {
  clearInterval(pollTimer);
  try { stopRollPolling(); } catch (e) {}
  roomView = 'sheet';
  document.body.classList.remove('notes-open');
  try { updateViewSwitch(); } catch (e) {}
  const pmGate = $('#paneMap'); if (pmGate) pmGate.hidden = true;
  try { Mapa.leave(); } catch (e) {}
  document.body.classList.add('gated');
  $('#gate').hidden = false;
  $('#gateHead').className = 'gate-head';
  $('#gateHead').innerHTML = '';
  $('#gateBody').innerHTML = '';
}
function showServerOffline() {
  showGate();
  $('#gateHead').innerHTML = '<h1>Sem conexão</h1>';
  const p = document.createElement('p'); p.className = 'gate-sub';
  p.textContent = 'Não consegui falar com o servidor. Verifique a internet e recarregue a página.';
  $('#gateBody').appendChild(p);
}
function pjLastOpen() { try { return localStorage.getItem('mp.lastPj') || ''; } catch (e) { return ''; } }
function pjSetLastOpen(id) { try { if (id) localStorage.setItem('mp.lastPj', id); else localStorage.removeItem('mp.lastPj'); } catch (e) {} }

function showPlayerGate() {
  MP.master = false;
  document.body.classList.remove('is-master');
  showGate();
  $('#gateHead').innerHTML = '<h1>Players</h1><button type="button" class="gate-corner" id="gateMasterBtn">mestre</button>';
  $('#gateMasterBtn').addEventListener('click', showMasterLogin);
  const list = Object.entries(MP.publicPlayers || {})
    .sort((a, b) => (a[1].order || 0) - (b[1].order || 0));
  const body = $('#gateBody');
  if (!list.length) {
    const p = document.createElement('p'); p.className = 'gate-sub'; p.textContent = 'Nenhum personagem cadastrado ainda.';
    body.appendChild(p);
    return;
  }
  const box = document.createElement('div'); box.className = 'gate-list';
  const items = {};
  const openItem = (id, focus) => {
    Object.keys(items).forEach((k) => {
      const it = items[k];
      const on = k === id;
      it.el.classList.toggle('open', on);
      it.form.hidden = !on;
      it.row.setAttribute('aria-expanded', on ? 'true' : 'false');
      if (!on) { it.msg.textContent = ''; it.inp.value = ''; }
    });
    if (id) {
      pjSetLastOpen(id);
      if (focus) setTimeout(() => { try { items[id].inp.focus(); } catch (e) {} }, 30);
    }
  };
  list.forEach(([id, p]) => {
    const nm = p.name || id;
    const el = document.createElement('div'); el.className = 'gate-pj'; el.dataset.id = id;
    el.innerHTML =
      '<button type="button" class="gate-pj-row" aria-expanded="false"><b>' + esc(nm) + '</b><span class="arrow" aria-hidden="true">›</span></button>' +
      '<div class="gate-pj-form" hidden><form autocomplete="on" novalidate>' +
      '<input type="text" name="username" value="' + esc(nm) + '" autocomplete="username" hidden>' +
      '<input type="password" name="password" autocomplete="current-password" autocapitalize="off" spellcheck="false" placeholder="Senha" aria-label="Senha de ' + esc(nm) + '">' +
      '<button class="gate-btn primary" type="submit">Entrar</button>' +
      '<p class="gate-msg" role="alert"></p>' +
      '</form></div>';
    const rowEl = el.querySelector('.gate-pj-row');
    const formEl = el.querySelector('form');
    const inp = el.querySelector('input[type="password"]');
    const msg = el.querySelector('.gate-msg');
    items[id] = { el: el, row: rowEl, form: el.querySelector('.gate-pj-form'), inp: inp, msg: msg };
    rowEl.addEventListener('click', () => {
      if (el.classList.contains('open')) { openItem(null); pjSetLastOpen(''); }
      else openItem(id, true);
    });
    formEl.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const pass = inp.value;
      if (!pass) { msg.textContent = 'Digite a senha.'; inp.focus(); return; }
      const btn = formEl.querySelector('button[type="submit"]');
      btn.disabled = true; msg.textContent = 'Abrindo…';
      try {
        const meta = MP.metaPlayers[id];
        if (!meta) throw new Error('Personagem não encontrado.');
        const key = await derivePlayerKey(pass, meta.salt);
        const r = await findLatestDecrypt(id, key, 'enc');
        await openSession({ id: id, kind: 'pj', role: 'player', master: false, name: meta.name || nm, playerAes: key, salt: meta.salt, password: pass, lastKey: r.key }, r.sheet);
        startPolling();
      } catch (e) {
        const m = (e && e.message) ? e.message : '';
        msg.textContent = (!m || /não consegui abrir|senha errada/i.test(m)) ? 'Senha incorreta.' : m;
        btn.disabled = false;
        try { inp.select(); } catch (_) {}
      }
    });
    box.appendChild(el);
  });
  body.appendChild(box);
  const last = pjLastOpen();
  if (last && items[last]) {
    items[last].el.classList.add('open');
    items[last].row.setAttribute('aria-expanded', 'true');
    items[last].form.hidden = false;
  }
}

function showMasterLogin() {
  showGate();
  $('#gateHead').innerHTML = '<h1>Mestre</h1>';
  const body = $('#gateBody');
  const wrap = document.createElement('div'); wrap.className = 'gate-pass';
  wrap.innerHTML =
    '<form id="masterLoginForm" autocomplete="on" novalidate>' +
    '<label class="lbl" for="gateMasterPass">Senha do mestre</label>' +
    '<input id="gateMasterPass" type="password" autocomplete="current-password" autocapitalize="off" spellcheck="false" placeholder="Senha">' +
    '<label class="gate-keep"><input id="gateMasterKeep" type="checkbox" checked> manter conectado</label>' +
    '<div class="gate-row"><button class="gate-btn primary" id="gateMasterEnter" type="submit">Entrar</button>' +
    '<button class="gate-btn" id="gateMasterBack" type="button">Voltar</button></div>' +
    '<p class="gate-msg" id="gateMasterMsg" role="alert"></p>' +
    '</form>';
  body.appendChild(wrap);
  const inp = $('#gateMasterPass');
  setTimeout(() => { try { inp.focus(); } catch (e) {} }, 50);
  $('#gateMasterBack').addEventListener('click', showPlayerGate);
  $('#masterLoginForm').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const p = inp.value;
    const msg = $('#gateMasterMsg');
    if (!p) { msg.textContent = 'Digite a senha.'; inp.focus(); return; }
    const btn = $('#gateMasterEnter');
    btn.disabled = true; msg.textContent = 'Abrindo…';
    try {
      const mk = await tryMasterLogin(p);
      saveMasterSession(mk, $('#gateMasterKeep').checked);
      showMasterGate();
    } catch (e) {
      msg.textContent = (e && e.message) ? e.message : 'Senha incorreta.';
      btn.disabled = false;
      try { inp.select(); } catch (_) {}
    }
  });
}
async function tryMasterLogin(password) {
  try { await refreshMeta(); } catch (e) { /* usa o que já tem */ }
  const mm = MP.masterMeta;
  if (!mm || !mm.salt || !mm.key) throw new Error('Senha do mestre não configurada.');
  const k = await derivePlayerKey(password, mm.salt);
  const mk = await decStr(mm.key, k);
  if (!mk) throw new Error('Senha incorreta.');
  const aes = await aesImportRaw(unb64u(mk));
  MP.masterKey = mk; MP.masterAes = aes; MP.master = true;
  return mk;
}
function saveMasterSession(mk, keep) {
  try { localStorage.removeItem('mp.master'); sessionStorage.removeItem('mp.master'); } catch (e) {}
  try { (keep ? localStorage : sessionStorage).setItem('mp.master', mk); } catch (e) {}
}
function clearMasterSession() {
  try { localStorage.removeItem('mp.master'); sessionStorage.removeItem('mp.master'); } catch (e) {}
  MP.master = false; MP.masterKey = null; MP.masterAes = null;
}
function showMasterGate(kind) {
  showGate();
  kind = kind || 'pj';
  $('#gateHead').innerHTML = '<h1>Mestre</h1><button type="button" class="gate-corner gate-gear" id="gateGear" title="Configurações" aria-label="Configurações">⚙</button>';
  $('#gateGear').addEventListener('click', showConfigPanel);
  const body = $('#gateBody');
  const tabsEl = document.createElement('div'); tabsEl.className = 'gate-tabs'; tabsEl.setAttribute('role', 'tablist');
  const tPj = document.createElement('button'); tPj.type = 'button'; tPj.className = 'gate-tab'; tPj.textContent = 'Players';
  const tNpc = document.createElement('button'); tNpc.type = 'button'; tNpc.className = 'gate-tab'; tNpc.textContent = 'NPCs';
  tabsEl.append(tPj, tNpc); body.appendChild(tabsEl);
  const listBox = document.createElement('div'); listBox.className = 'gate-list'; body.appendChild(listBox);
  const pjs = Object.entries(MP.metaPlayers || {}).sort((a, b) => {
    const oa = (MP.publicPlayers[a[0]] || {}).order, ob = (MP.publicPlayers[b[0]] || {}).order;
    return (oa === undefined ? 50 : oa) - (ob === undefined ? 50 : ob);
  });
  const npcs = Object.entries(MP.npcs || {}).filter(([id, n]) => n && !n.deletedAt)
    .sort((a, b) => String(a[1].name || '').localeCompare(String(b[1].name || ''), 'pt-BR'));
  const draw = (k) => {
    tPj.classList.toggle('active', k === 'pj');
    tNpc.classList.toggle('active', k === 'npc');
    listBox.innerHTML = '';
    const rows = k === 'pj' ? pjs : npcs;
    if (!rows.length) {
      const p = document.createElement('p'); p.className = 'gate-sub';
      p.textContent = k === 'pj' ? 'Nenhum player ainda.' : 'Nenhum NPC ainda.';
      listBox.appendChild(p); return;
    }
    rows.forEach(([id, m]) => {
      if (k === 'npc') {
        const wrap = document.createElement('div'); wrap.className = 'gate-npc';
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'gate-item';
        b.innerHTML = '<b>' + esc(m.name || id) + '</b><span class="arrow" aria-hidden="true">›</span>';
        b.addEventListener('click', () => openForMaster(id, 'npc'));
        const del = document.createElement('button');
        del.type = 'button'; del.className = 'gate-trash';
        del.title = 'Mover para a lixeira'; del.setAttribute('aria-label', 'Excluir ' + (m.name || id));
        del.innerHTML = ICON_TRASH;
        del.addEventListener('click', async (ev) => {
          ev.stopPropagation();
          if (!window.confirm('Mover "' + (m.name || id) + '" para a lixeira? Some em 30 dias.')) return;
          try { await trashNpc(id); showMasterGate('npc'); }
          catch (e) { toast('Não consegui excluir: ' + e.message, 'warn'); }
        });
        wrap.append(b, del); listBox.appendChild(wrap);
      } else {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'gate-item';
        b.innerHTML = '<b>' + esc(m.name || id) + '</b><span class="arrow" aria-hidden="true">›</span>';
        b.addEventListener('click', () => openForMaster(id, 'pj'));
        listBox.appendChild(b);
      }
    });
  };
  tPj.addEventListener('click', () => draw('pj'));
  tNpc.addEventListener('click', () => draw('npc'));
  draw(kind);
  purgeExpiredNpcs().then((n) => {
    if (n && !$('#gate').hidden && $('#gateHead') && $('#gateHead').textContent.includes('Mestre')) showMasterGate(kind);
  }).catch(() => {});
}
const cfgCollapsed = {};
function showConfigPanel() {
  showGate();
  $('#gateHead').innerHTML = '<h1>Config</h1><button type="button" class="gate-corner" id="gateBack" title="Voltar" aria-label="Voltar">← Voltar</button>';
  $('#gateBack').addEventListener('click', showMasterGate);
  const root = document.createElement('div'); root.className = 'gate-config';
  $('#gateBody').appendChild(root);
  const card = (key, title) => {
    const sec = document.createElement('section'); sec.className = 'cfg-card'; sec.dataset.cfg = key;
    const head = document.createElement('button'); head.type = 'button'; head.className = 'cfg-head';
    const h = document.createElement('h2'); h.textContent = title;
    const extras = document.createElement('span'); extras.className = 'cfg-head-x';
    const chev = document.createElement('span'); chev.className = 'cfg-chev'; chev.setAttribute('aria-hidden', 'true');
    chev.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 9l7 7 7-7"></path></svg>';
    head.append(h, extras, chev);
    const box = document.createElement('div'); box.className = 'cfg-body';
    sec.append(head, box);
    const apply = () => {
      const col = !!cfgCollapsed[key];
      sec.classList.toggle('collapsed', col);
      head.setAttribute('aria-expanded', col ? 'false' : 'true');
      box.hidden = col;
    };
    head.addEventListener('click', () => { cfgCollapsed[key] = !cfgCollapsed[key]; apply(); });
    apply();
    return { sec: sec, head: head, extras: extras, box: box };
  };
  const pjs = Object.entries(MP.metaPlayers || {}).sort((a, b) => {
    const oa = (MP.publicPlayers[a[0]] || {}).order, ob = (MP.publicPlayers[b[0]] || {}).order;
    return (oa === undefined ? 50 : oa) - (ob === undefined ? 50 : ob);
  });

  /* ---- 1. Senhas ---- */
  const cPass = card('senhas', 'Senhas');
  root.appendChild(cPass.sec);

  const mBlock = document.createElement('div'); mBlock.className = 'cfg-block';
  const mSub = document.createElement('h3'); mSub.className = 'cfg-sub'; mSub.textContent = 'Mestre';
  const mRow = document.createElement('div'); mRow.className = 'gate-config-input';
  mRow.innerHTML = '<input id="masterNewPass" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="nova senha do mestre" aria-label="Nova senha do mestre">' +
    '<button class="gate-btn" id="masterChangeBtn" type="button">Trocar</button>';
  const mMsg = document.createElement('p'); mMsg.className = 'gate-msg';
  mBlock.append(mSub, mRow, mMsg);
  cPass.box.appendChild(mBlock);
  mRow.querySelector('#masterChangeBtn').addEventListener('click', async () => {
    const inp = mRow.querySelector('#masterNewPass');
    const np = inp.value.trim();
    if (np.length < 4) { mMsg.textContent = 'Senha curta demais (mínimo 4).'; return; }
    const btn = mRow.querySelector('#masterChangeBtn'); btn.disabled = true;
    try {
      await changeMasterPassword(np);
      inp.value = ''; mMsg.textContent = '';
      toast('Senha do mestre trocada.');
    } catch (e) { console.error(e); mMsg.textContent = 'Não consegui trocar: ' + e.message; }
    btn.disabled = false;
  });

  const pBlock = document.createElement('div'); pBlock.className = 'cfg-block';
  const pSub = document.createElement('h3'); pSub.className = 'cfg-sub'; pSub.textContent = 'Players';
  pBlock.appendChild(pSub);
  cPass.box.appendChild(pBlock);
  if (!pjs.length) {
    const empty = document.createElement('p'); empty.className = 'gate-sub'; empty.textContent = '—';
    pBlock.appendChild(empty);
  }
  pjs.forEach(([id, m]) => {
    const row = document.createElement('div'); row.className = 'pw-row';
    row.innerHTML = '<span class="pw-name" title="' + esc(m.name || id) + '">' + esc(m.name || id) + '</span>' +
      '<input type="text" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="Senha de ' + esc(m.name || id) + '">' +
      '<button class="pw-act pw-ok" type="button" title="Confirmar" aria-label="Confirmar nova senha">' + ICON_CHECK + '</button>' +
      '<button class="pw-act pw-cancel" type="button" title="Manter a senha atual" aria-label="Manter senha atual">' + ICON_X + '</button>';
    pBlock.appendChild(row);
    const inp = row.querySelector('input'), ok = row.querySelector('.pw-ok'), cancel = row.querySelector('.pw-cancel');
    const nm = m.name || id;
    let current = '', edited = false;
    inp.addEventListener('input', () => { edited = true; });
    decStr(m.pass, MP.masterAes).then((p) => {
      current = p || '';
      if (!edited) inp.value = current;
    }).catch(() => {});
    ok.addEventListener('click', async () => {
      const np = inp.value.trim();
      if (np.length < 2) { toast('Senha curta demais.', 'warn'); return; }
      if (np === current) { toast('A senha de ' + nm + ' não mudou.'); return; }
      ok.disabled = true; cancel.disabled = true;
      try {
        await changePlayerPassword(id, np);
        current = np; edited = false; inp.value = np;
        toast('Senha de ' + nm + ' alterada.');
      } catch (e) {
        console.error(e);
        toast('Não consegui trocar: ' + e.message, 'warn');
      }
      ok.disabled = false; cancel.disabled = false;
    });
    cancel.addEventListener('click', () => {
      inp.value = current; edited = false;
      toast('Senha de ' + nm + ' mantida.');
    });
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); ok.click(); }
    });
  });

  /* ---- 2. Lixeira (só aparece quando há NPC excluído) ---- */
  const trashed = Object.entries(MP.npcs || {}).filter(([id, n]) => n && n.deletedAt)
    .sort((a, b) => String(a[1].name || '').localeCompare(String(b[1].name || ''), 'pt-BR'));
  if (trashed.length) {
    const cTrash = card('lixeira', 'Lixeira');
    const cnt = document.createElement('span'); cnt.className = 'cfg-count'; cnt.textContent = trashed.length;
    cTrash.extras.appendChild(cnt);
    root.appendChild(cTrash.sec);
    trashed.forEach(([id, n]) => {
      const left = Math.max(0, Math.ceil((n.deletedAt + NPC_TRASH_MS - Date.now()) / 86400000));
      const rowT = document.createElement('div'); rowT.className = 'trash-row';
      rowT.innerHTML = '<span class="pw-name">' + esc(n.name || id) + '</span>' +
        '<small class="trash-days">' + left + (left === 1 ? ' dia' : ' dias') + '</small>' +
        '<button class="gate-btn" type="button">Restaurar</button>' +
        '<button class="gate-btn danger" type="button">Excluir</button>';
      cTrash.box.appendChild(rowT);
      const btns = rowT.querySelectorAll('button');
      btns[0].addEventListener('click', async () => {
        try { await restoreNpc(id); showConfigPanel(); }
        catch (e) { toast('Não consegui restaurar: ' + e.message, 'warn'); }
      });
      btns[1].addEventListener('click', async () => {
        if (!window.confirm('Excluir "' + (n.name || id) + '" de vez?')) return;
        try { await deleteNpcForever(id); showConfigPanel(); }
        catch (e) { toast('Não consegui excluir: ' + e.message, 'warn'); }
      });
    });
  }

  /* ---- 3. Fichas: criar/importar NPC ---- */
  const cSheets = card('fichas', 'Fichas');
  root.appendChild(cSheets.sec);
  const actions = document.createElement('div'); actions.className = 'cfg-actions';
  const bNew = document.createElement('button'); bNew.className = 'gate-btn primary'; bNew.type = 'button'; bNew.textContent = '+ Novo NPC';
  bNew.addEventListener('click', newNpc);
  const bImp = document.createElement('button'); bImp.className = 'gate-btn'; bImp.type = 'button'; bImp.textContent = 'Importar NPC (JSON)';
  bImp.addEventListener('click', () => $('#fileJson').click());
  actions.append(bNew, bImp);
  cSheets.box.appendChild(actions);

  /* ---- 4. Cores dos players (o mestre pode mudar a cor de cada um) ---- */
  const cColors = card('cores', 'Cores dos players');
  root.appendChild(cColors.sec);
  const colorRows = {};
  const dirtyColors = {};
  if (!pjs.length) {
    const empty = document.createElement('p'); empty.className = 'gate-sub'; empty.textContent = '—';
    cColors.box.appendChild(empty);
  }
  pjs.forEach(([id, m]) => {
    const nm = m.name || id;
    const rowC = document.createElement('div'); rowC.className = 'cfg-color-row'; rowC.dataset.id = id;
    const prevWrap = document.createElement('div'); prevWrap.className = 'cfg-color-prev';
    const prev = document.createElement('span'); prev.className = 'roll-who'; prev.textContent = nm; prev.title = nm;
    prevWrap.appendChild(prev);
    const inp = document.createElement('input'); inp.type = 'color'; inp.className = 'cfg-color-input';
    inp.setAttribute('aria-label', 'Cor de ' + nm); inp.title = 'Cor de ' + nm;
    const save = document.createElement('button'); save.type = 'button'; save.className = 'gate-btn cfg-color-save'; save.textContent = 'Salvar';
    let current = rollColorOf(id);
    const paintC = () => {
      const c = rollHex(inp.value) || ROLL_DEFAULT_COLOR;
      prev.style.background = c;
      prev.style.color = rollContrast(c);
    };
    const setColor = (c) => { current = c; inp.value = c; paintC(); };
    setColor(current);
    inp.addEventListener('input', paintC);
    save.addEventListener('click', async () => {
      const color = rollHex(inp.value) || ROLL_DEFAULT_COLOR;
      if (color === current) { toast('A cor de ' + nm + ' não mudou.'); return; }
      save.disabled = true;
      try {
        await saveRollColor(id, color);
        dirtyColors[id] = true;
        current = color; inp.value = color; paintC();
        toast('Cor de ' + nm + ' salva.');
      } catch (e) {
        console.error(e);
        toast('Não consegui salvar a cor: ' + e.message, 'warn');
      }
      save.disabled = false;
    });
    rowC.append(prevWrap, inp, save);
    cColors.box.appendChild(rowC);
    colorRows[id] = { inp: inp, save: save, set: setColor };
  });
  /* busca as cores atuais no servidor para o mestre ver o que está valendo */
  if (pjs.length) {
    dbGet('/public/rollColors').then((src) => {
      const map = src && typeof src === 'object' ? src : {};
      Object.keys(colorRows).forEach((id) => {
        if (dirtyColors[id]) return;
        const col = rollHex(map[id] && map[id].color) || ROLL_DEFAULT_COLOR;
        rollColors[id] = { color: col, at: (map[id] && map[id].at) || 0 };
        colorRows[id].set(col);
      });
      rollColorSig = JSON.stringify(rollColors);
    }).catch(() => {});
  }

  /* ---- Rodapé: voltar / sair do mestre ---- */
  const foot = document.createElement('div'); foot.className = 'cfg-footer';
  const back = document.createElement('button'); back.type = 'button'; back.className = 'gate-btn'; back.textContent = 'Voltar';
  back.addEventListener('click', showMasterGate);
  const bOut = document.createElement('button'); bOut.className = 'gate-btn danger'; bOut.type = 'button'; bOut.textContent = 'Sair do mestre';
  bOut.addEventListener('click', () => { clearResume(); clearMasterSession(); refreshMeta().then(showPlayerGate).catch(showServerOffline); });
  foot.append(back, bOut); root.appendChild(foot);

  purgeExpiredNpcs().then((n) => {
    if (n && !$('#gate').hidden && $('#gateHead') && $('#gateHead').textContent.includes('Config')) showConfigPanel();
  }).catch(() => {});
}
async function changeMasterPassword(newPass) {
  const salt = b64u(randBytes(16));
  const k = await derivePlayerKey(newPass, salt);
  const upd = { salt: salt, key: await encStr(MP.masterKey, k) };
  await dbPut('/meta/master', upd);
  MP.masterMeta = upd;
}
async function openForMaster(id, kind) {
  try {
    if (kind === 'pj') {
      const m = MP.metaPlayers[id];
      if (!m) throw new Error('não encontrado');
      const pass = await decStr(m.pass, MP.masterAes);
      if (pass == null) throw new Error('chave-mestre não decifra esta ficha');
      const key = await derivePlayerKey(pass, m.salt);
      const r = await findLatestDecrypt(id, key, 'enc');
      await openSession({ id: id, kind: 'pj', role: 'master', master: true, name: m.name || id, playerAes: key, salt: m.salt, password: pass, lastKey: r.key }, r.sheet);
    } else {
      const r = await findLatestDecrypt(id, MP.masterAes, 'menc');
      const nm = (MP.npcs[id] && MP.npcs[id].name) || id;
      await openSession({ id: id, kind: 'npc', role: 'master', master: true, name: nm, playerAes: null, lastKey: r.key }, r.sheet);
    }
    startPolling();
  } catch (e) {
    console.error(e);
    const sub = $('#gateSub');
    if (sub) sub.textContent = 'Não consegui abrir: ' + e.message;
    toast('Não consegui abrir: ' + e.message, 'warn');
  }
}
async function newNpc() {
  const name = (window.prompt('Nome do NPC:') || '').trim();
  if (!name) return;
  const id = 'npc-' + slugify(name) + '-' + randToken(4);
  try {
    await dbPut('/meta/npcs/' + encodeURIComponent(id), { id: id, name: name });
    MP.npcs[id] = { id: id, name: name };
    loadingSheet = true;
    applyState({ name: name });
    loadingSheet = false;
    await openSession({ id: id, kind: 'npc', role: 'master', master: true, name: name, playerAes: null, lastKey: null }, snapshot());
    startPolling();
    persistNow();
  } catch (e) {
    loadingSheet = false;
    console.error(e);
    toast('Não consegui criar o NPC: ' + e.message, 'warn');
  }
}
async function changePlayerPassword(id, newPass) {
  const m = MP.metaPlayers[id];
  if (!m) throw new Error('personagem não encontrado');
  const oldPass = await decStr(m.pass, MP.masterAes);
  const oldKey = await derivePlayerKey(oldPass, m.salt);
  const r = await findLatestDecrypt(id, oldKey, 'enc');
  const newSalt = b64u(randBytes(16));
  const newKey = await derivePlayerKey(newPass, newSalt);
  const at = Date.now();
  const revKey = String(at).padStart(13, '0') + '-' + b64u(randBytes(3));
  const rev = { v: 1, at: at, by: 'master', enc: await encJson(r.sheet, newKey) };
  await dbPut('/revs/' + encodeURIComponent(id) + '/' + revKey, rev);
  const upd = { id: id, name: m.name, salt: newSalt, pass: await encStr(newPass, MP.masterAes) };
  await dbPut('/meta/players/' + encodeURIComponent(id), upd);
  MP.metaPlayers[id] = upd;
  if (session && session.id === id && session.kind === 'pj') {
    session.playerAes = newKey; session.salt = newSalt; session.password = newPass;
    session.lastKey = revKey; session.dirty = false;
  }
}

/* ---------- Trocar de ficha ---------- */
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

/* ---------- Inicialização ---------- */
/* Com o servidor local (http://localhost), o service worker guarda a página
   no cache: depois da primeira abertura ela abre mesmo com o servidor desligado. */
function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  if (!/^https?:$/.test(location.protocol)) return; // file:// não registra SW
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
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
function init() {
  try { Mapa.init(); } catch (e) { console.error(e); }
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

'use strict';
/* [SEC:VIEW] Alternador Ficha/Mapa, abas internas da ficha, anotações e tela cheia
   Arquivo: js/view.js (dividido de js/fichas.js; ordem de carregamento importa) */
// [SEC:VIEW]
/* ---------------- Ficha (abas) x Mapa (tela própria) ---------------- */
// [FN:updateViewSwitch]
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
// [FN:setRoomView]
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
// [FN:wireViewSwitch]
function wireViewSwitch() {
  const sw = $('#viewSwitch');
  if (!sw) return;
  sw.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('.view-btn');
    if (b) setRoomView(b.dataset.view, true);
  });
}
// [FN:wireSheetTabs]
function wireSheetTabs() {
  const tabs = $('#sheetTabs');
  if (!tabs) return;
  tabs.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('.sheet-tab');
    if (b) showPane(b.dataset.pane, true);
  });
}
/* abas internas da ficha: Ficha / Anotações / Inventário / Dados */
// [FN:showPane]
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
// [FN:fitNotes]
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

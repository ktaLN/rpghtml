'use strict';
/* [SEC:INVENTORY] Inventário — maleta estilo RE4: bolsos, itens, arrastar, empilhar e editor
   Arquivo: js/inventory.js (dividido de js/fichas.js; ordem de carregamento importa) */
// [SEC:INVENTORY]
/* ---------------- Inventário — maleta estilo RE4 (vários bolsos/mochilas) ---------------- */
// [FN:invNewId]
function invNewId() { return 'i' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
// [FN:invIsMaster]
function invIsMaster() { return !!(session && session.master); }
// [FN:invStateHasItems]
function invStateHasItems(raw) {
  if (!raw) return false;
  if (Array.isArray(raw)) return raw.length > 0;
  if (Array.isArray(raw.containers)) return raw.containers.some((c) => c && Array.isArray(c.items) && c.items.length);
  return false;
}
// [FN:invDefaultContainers]
function invDefaultContainers() {
  return [{ id: invNewId(), name: 'Bolso 1', cols: INV_DEF_COLS, rows: INV_DEF_ROWS, items: [] }];
}
// [FN:invFitsIn]
function invFitsIn(items, cols, rows, x, y, w, h, ignoreId) {
  if (x < 0 || y < 0 || x + w > cols || y + h > rows) return false;
  return !items.some((o) => o.id !== ignoreId && x < o.x + o.w && x + w > o.x && y < o.y + o.h && y + h > o.y);
}
// [FN:invFindSpotIn]
function invFindSpotIn(items, cols, rows, w, h) {
  for (let y = 0; y <= rows - h; y++) {
    for (let x = 0; x <= cols - w; x++) {
      if (invFitsIn(items, cols, rows, x, y, w, h, null)) return { x: x, y: y };
    }
  }
  return null;
}
// [FN:invSanitizeItems]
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
// [FN:invSanitize]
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
// [FN:invContainer]
function invContainer(cid) { return invContainers.find((c) => c.id === cid) || null; }
// [FN:invFits]
function invFits(c, x, y, w, h, ignoreId) { return invFitsIn(c.items, c.cols, c.rows, x, y, w, h, ignoreId); }
// [FN:invFindSpot]
function invFindSpot(c, w, h) { return invFindSpotIn(c.items, c.cols, c.rows, w, h); }
// [FN:invSelected]
function invSelected() {
  if (!invSel) return null;
  const c = invContainer(invSel.cid); if (!c) return null;
  const it = c.items.find((o) => o.id === invSel.id); if (!it) return null;
  return { c: c, it: it };
}
// [FN:invItemQty]
function invItemQty(it) { return Math.max(1, Math.min(999999, parseInt(it.qty, 10) || 1)); }
// [FN:invStackMatch]
function invStackMatch(a, b) {
  if (!a || !b || !a.stack || !b.stack) return false;
  const na = String(a.name || '').trim().toLowerCase(), nb = String(b.name || '').trim().toLowerCase();
  return !!na && na === nb;
}
// [FN:invIsLongName]
function invIsLongName(it) { return String(it.name || '').length > 16 && it.w * it.h <= 2; }
// [FN:invItemLabel]
function invItemLabel(it) {
  const q = invItemQty(it);
  return (it.name || 'Item') + (it.stack && q > 1 ? ' ×' + q : '') + (it.note ? ' — ' + it.note : '');
}
// [FN:invNameLineH]
function invNameLineH(fs) { return fs <= 9 ? 1.08 : 1.12; }
// [FN:fitInvItemName]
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
// [FN:fitInvNames]
function fitInvNames() {
  const box = $('#invContainers');
  if (!box || !box.clientWidth) return;
  Array.prototype.forEach.call(box.querySelectorAll('.inv-item'), fitInvItemName);
}
// [FN:refreshInvItemEl]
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
// [FN:updateInvSelBar]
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
// [FN:fillSelect]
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
// [FN:updateInvEditor]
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
// [FN:renderInventory]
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
// [FN:openInvEditor]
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
// [FN:closeInvEditor]
function closeInvEditor() {
  invSel = null;
  invEditorOpen = false;
  const ed = $('#invEditor'); if (ed) ed.hidden = true;
  $$('.inv-item.sel').forEach((el) => el.classList.remove('sel'));
  updateInvSelBar();
}
// [FN:rotateInvSelected]
function rotateInvSelected() {
  const sel = invSelected(); if (!sel || mode === 'view') return;
  const c = sel.c, it = sel.it;
  if (it.w === it.h) return;
  const w = it.h, h = it.w;
  if (!invFits(c, it.x, it.y, w, h, it.id)) { toast('Não cabe virado aqui — mova o item antes.', 'warn'); return; }
  it.w = w; it.h = h;
  renderInventory(); scheduleSave();
}
// [FN:wireInventory]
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

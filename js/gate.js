'use strict';
/* [SEC:GATE] Portão (jogador/mestre), config do mestre, senhas e abrir ficha
   Arquivo: js/gate.js (dividido de js/fichas.js; ordem de carregamento importa) */
// [SEC:GATE]
/* ---------- Portão: lista de Players / mestre / config ---------- */
// [FN:showGate]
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
// [FN:showServerOffline]
function showServerOffline() {
  showGate();
  $('#gateHead').innerHTML = '<h1>Sem conexão</h1>';
  const p = document.createElement('p'); p.className = 'gate-sub';
  p.textContent = 'Não consegui falar com o servidor. Verifique a internet e recarregue a página.';
  $('#gateBody').appendChild(p);
}
// [FN:pjLastOpen]
function pjLastOpen() { try { return localStorage.getItem('mp.lastPj') || ''; } catch (e) { return ''; } }
// [FN:pjSetLastOpen]
function pjSetLastOpen(id) { try { if (id) localStorage.setItem('mp.lastPj', id); else localStorage.removeItem('mp.lastPj'); } catch (e) {} }

// [FN:showPlayerGate]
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

// [FN:showMasterLogin]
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
// [FN:tryMasterLogin]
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
// [FN:saveMasterSession]
function saveMasterSession(mk, keep) {
  try { localStorage.removeItem('mp.master'); sessionStorage.removeItem('mp.master'); } catch (e) {}
  try { (keep ? localStorage : sessionStorage).setItem('mp.master', mk); } catch (e) {}
}
// [FN:clearMasterSession]
function clearMasterSession() {
  try { localStorage.removeItem('mp.master'); sessionStorage.removeItem('mp.master'); } catch (e) {}
  MP.master = false; MP.masterKey = null; MP.masterAes = null;
}
// [FN:showMasterGate]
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
// [FN:showConfigPanel]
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
// [FN:changeMasterPassword]
async function changeMasterPassword(newPass) {
  const salt = b64u(randBytes(16));
  const k = await derivePlayerKey(newPass, salt);
  const upd = { salt: salt, key: await encStr(MP.masterKey, k) };
  await dbPut('/meta/master', upd);
  MP.masterMeta = upd;
}
// [FN:openForMaster]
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
// [FN:newNpc]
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
// [FN:changePlayerPassword]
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

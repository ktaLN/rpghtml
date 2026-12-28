'use strict';
/* [SEC:SHEET] Ficha: textareas, impressão, perícias, modo edição/visualização, PD, HP, dano e consequências
   Arquivo: js/sheet.js (dividido de js/fichas.js; ordem de carregamento importa) */
// [SEC:TEXTAREA]
/* ---------------- Textareas que crescem sozinhos ---------------- */
// [FN:autoGrow]
function autoGrow(el) {
  if (!el || el.tagName !== 'TEXTAREA') return;
  const maxH = parseInt(el.dataset.maxH, 10) || 0; // ex.: aspectos limitados a ~2,5 linhas
  el.style.height = 'auto';
  let h = el.scrollHeight;
  if (maxH && h > maxH) { h = maxH; el.classList.add('scrolling'); }
  else { el.classList.remove('scrolling'); }
  el.style.height = h + 'px';
}
// [FN:growAll]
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

// [SEC:SKILLS-GRID]
/* ---------------- Grade de perícias 5×5 ---------------- */
// [FN:buildSkills]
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
// [FN:computeLocks]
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

// [SEC:MODE]
/* ---------------- Modo Edição / Visualização (botão único) ---------------- */
// [FN:setMode]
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
// [FN:refreshEditable]
function refreshEditable() {
  $$('#sheet input, #sheet textarea').forEach((el) => {
    if (el.dataset.keep !== undefined) { el.readOnly = false; return; }
    if (el.classList.contains('skill-box')) return; // resolvido em computeLocks()
    el.readOnly = (mode === 'view');
  });
}

// [SEC:PD]
/* ---------------- Pontos de Destino (máximo fixo 3) ---------------- */
// [FN:renderPD]
function renderPD() {
  $('#pdCur').textContent = pd.cur;
  $('#pdTotal').textContent = pd.total;
  $('#pdMinus').disabled = pd.cur <= 0;
  $('#pdPlus').disabled = pd.cur >= pd.total;
}

// [SEC:HP]
/* ---------------- HP: dano e cura ---------------- */
// [FN:hpVals]
function hpVals() {
  return {
    cur: Math.max(0, parseInt($('#hpCur').value, 10) || 0),
    tot: Math.max(0, parseInt($('#hpTot').value, 10) || 0)
  };
}
// [FN:clampHP]
function clampHP() {
  const { cur, tot } = hpVals();
  $('#hpTot').value = tot;
  $('#hpCur').value = Math.min(cur, tot);
}
// [FN:flash]
function flash(el) {
  el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump');
}
// [FN:flashBtn]
function flashBtn(el, cls) {
  el.classList.remove('flash-red', 'flash-green'); void el.offsetWidth; el.classList.add(cls);
}
/* Multiplicador do dano: soma ADITIVA dos extras das consequências MARCADAS.
   Cada × conta só o que passa de 1 (2,0 → +1,0; 1,5 → +0,5):
   total = 1 + (×₁−1) + (×₂−1)… O total pode passar de 2,5; o × individual não. */
// [FN:computeDmgMult]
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
// [FN:fmtMult]
function fmtMult(v) { return v.toFixed(1).replace('.', ','); }
// [FN:fmtNum]
function fmtNum(v) { return Number.isInteger(v) ? String(v) : fmtMult(v); }
/* Lembrete fixo enquanto o dano está digitado: "5 × (1 + 1,0 + 0,5) = 12,5 → 13" */
// [FN:updateDmgPreview]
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
// [FN:applyDamage]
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
// [FN:applyHeal]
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

// [SEC:CONSEQ]
/* ---------------- Consequências dinâmicas (multiplicador ×1.0–×2.5) ---------------- */
const ICON_TRASH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"></path><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"></path><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path><path d="M10 11v6"></path><path d="M14 11v6"></path></svg>';
const ICON_CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.2 4.2L19 7"></path></svg>';
const ICON_X = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"></path></svg>';
// [FN:conseqRow]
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
// [FN:renderConsequences]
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
// [FN:renumberConseqs]
function renumberConseqs() {
  $$('#conseqList .conseq').forEach((row, i) => { $('.tag', row).textContent = 'Linha ' + (i + 1); });
}

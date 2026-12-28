'use strict';
/* [SEC:WIRE] Ligação de eventos da interface (wire)
   Arquivo: js/wire.js (dividido de js/fichas.js; ordem de carregamento importa) */
// [SEC:WIRE]
/* ---------------- Ligação de eventos ---------------- */
// [FN:wire]
function wire() {
  // [WIRE:MODE]
  /* Botão único de modo */
  $('#modeToggle').addEventListener('click', () => {
    const next = mode === 'edit' ? 'view' : 'edit';
    setMode(next);
    toast(next === 'edit' ? 'Modo edição' : 'Modo visualização');
  });

  // [WIRE:PAINEL-DE-ARQUIVOS]
  /* Painel de arquivos */
  $('#btnBackup').addEventListener('click', backupJSON);
  $('#btnSwitch').addEventListener('click', switchButton);
  // [WIRE:FILES]
  /* Vários arquivos de uma vez: cada um abre em sua própria aba */
  $('#fileJson').addEventListener('change', (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length) return;
    files.forEach((f) => importJSONFile(f));
  });
  // [WIRE:SESSION]
  /* Sessão completa (função mantida no arquivo, sem botão na barra) */
  $('#fileSession').addEventListener('change', (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (f) importSessionFile(f);
  });

  // [WIRE:TAB-NAME]
  /* O nome do personagem vira o nome da aba, ao vivo */
  $('#fName').addEventListener('input', () => {
    const t = currentTab(); if (!t) return;
    t.name = tabName({ name: $('#fName').value });
    setTabLabel(t);
    scheduleSave();
  });

  // [WIRE:PHOTO]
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

  // [WIRE:PD]
  /* Pontos de Destino */
  $('#pdMinus').addEventListener('click', () => {
    if (pd.cur > 0) { pd.cur--; renderPD(); scheduleSave(); }
  });
  $('#pdPlus').addEventListener('click', () => {
    if (pd.cur < pd.total) { pd.cur++; renderPD(); scheduleSave(); }
  });

  // [WIRE:HP]
  /* HP */
  $('#btnDmg').addEventListener('click', applyDamage);
  $('#btnHeal').addEventListener('click', applyHeal);
  $('#dmgIn').addEventListener('input', updateDmgPreview);
  $('#dmgIn').addEventListener('keydown', (e) => { if (e.key === 'Enter') applyDamage(); });
  $('#healIn').addEventListener('keydown', (e) => { if (e.key === 'Enter') applyHeal(); });
  $('#hpCur').addEventListener('change', clampHP);
  $('#hpTot').addEventListener('change', () => { clampHP(); scheduleSave(); });

  // [WIRE:LEVEL]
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

  // [WIRE:STUNTS]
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

  // [WIRE:CONSEQ]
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
  // [WIRE:DIGITAR-NUMA-CONSEQU-NCI]
  /* Digitar numa consequência atualiza o preview do dano */
  $('#conseqList').addEventListener('input', () => { updateDmgPreview(); });

  // [WIRE:AUTOSAVE]
  /* Auto-grow + autosave globais */
  document.addEventListener('input', (e) => {
    if (e.target.tagName === 'TEXTAREA' && e.target.id !== 'fNotes') autoGrow(e.target);
    if (e.target.closest && e.target.closest('#sheet')) scheduleSave();
  });
  let rz = null;
  window.addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => { growAll(); fitNotes(); }, 180); });
}

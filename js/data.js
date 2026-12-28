'use strict';
/* [SEC:DATA] Coletar/aplicar estado, foto, salvamento automático, JSON e sessão completa
   Arquivo: js/data.js (dividido de js/fichas.js; ordem de carregamento importa) */
// [SEC:STATE-IO]
/* ---------------- Coletar / aplicar estado completo ---------------- */
// [FN:collectState]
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

// [FN:applyState]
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

// [SEC:PHOTO]
/* ---------------- Foto (upload e remover) ---------------- */
// [FN:renderPhoto]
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

// [SEC:AUTOSAVE]
/* ---------------- Salvamento automático (nuvem) ---------------- */
// [FN:scheduleSave]
function scheduleSave() {
  if (!session || loadingSheet) return;
  session.dirty = true;
  session.editSeq = (session.editSeq || 0) + 1;
  setSyncStatus('editando…');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(persistNow, 900);
}

// [SEC:JSON-IO]
/* ---------------- Exportações / Importações (JSON) ---------------- */
// [FN:backupJSON]
function backupJSON() {
  persistNow();
  const name = backupName();
  download(name, new Blob([JSON.stringify(collectState(), null, 2)], { type: 'application/json' }));
  toast('Backup baixado: ' + name);
}
/* Importar ficha: só o mestre, e vira um NPC novo (PJ quem cria é pelo painel). */
// [FN:importCharacter]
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
// [FN:importJSONFile]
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
// [FN:sessionFileName]
function sessionFileName() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return 'Sessao Fichas ' + d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) +
         ' ' + p(d.getHours()) + 'h' + p(d.getMinutes()) + '.json';
}
// [FN:exportSession]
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
// [FN:importSessionFile]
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

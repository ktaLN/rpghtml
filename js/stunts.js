'use strict';
/* [SEC:STUNTS] Façanhas (stunts): quadros, separação de texto, recarga e contador
   Arquivo: js/stunts.js (dividido de js/fichas.js; ordem de carregamento importa) */
// [SEC:STUNTS]
/* ---------------- Façanhas (Stunts) em quadros dinâmicos ---------------- */
// [FN:stuntCoolOf]
function stuntCoolOf(row) {
  return Math.max(0, Math.min(99, parseInt(row && row.dataset.cool, 10) || 0));
}
// [FN:stuntCdOf]
function stuntCdOf(row) {
  const cool = stuntCoolOf(row);
  return Math.max(0, Math.min(cool, parseInt(row && row.dataset.cd, 10) || 0));
}
// [FN:updateStuntCoolUI]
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
// [FN:stuntRow]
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
// [FN:isStuntSubLabel]
function isStuntSubLabel(label) {
  return !!STUNT_SUBLABELS[String(label || '').trim().toLowerCase().replace(/\s+/g, ' ')];
}
// [FN:looksLikeStuntLabel]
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
// [FN:splitStuntsText]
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
// [FN:capSentences]
function capSentences(str) {
  return String(str == null ? '' : str).replace(/(^|[.!?…]\s+|\n\s*)([a-záéíóúâêôãõç])/g,
    function (m, pre, ch) { return pre + ch.toUpperCase(); });
}
// [FN:detectStuntCool]
function detectStuntCool(text) {
  const m = /recarga\s*:\s*(\d{1,2})\s*(?:turnos?|rodadas?)/i.exec(String(text || ''));
  if (!m) return 0;
  return Math.max(0, Math.min(99, parseInt(m[1], 10) || 0));
}
// [FN:normalizeStunts]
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
// [FN:renumberStunts]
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
// [FN:renderStunts]
function renderStunts(list) {
  const box = $('#stuntList');
  if (!box) return;
  box.innerHTML = '';
  (Array.isArray(list) ? list : []).forEach((s, i) => box.appendChild(stuntRow(i + 1, s)));
  renumberStunts();
  if (typeof mode !== 'undefined' && mode === 'view') refreshEditable();
}

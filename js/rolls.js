'use strict';
/* [SEC:ROLLS] Dados: rolagem, ajuste d20, pool compartilhada (/rolls) e chat
   Arquivo: js/rolls.js (dividido de js/fichas.js; ordem de carregamento importa) */
// [FN:rollDie]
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
// [FN:pityOn]
function pityOn() { return !!(session && session.kind === 'pj'); }
// [FN:pityKey]
function pityKey() { return PITY_PREFIX + ((session && session.id) || 'pj'); }
// [FN:pityGet]
function pityGet() {
  try { return Math.max(0, Math.min(15, parseInt(localStorage.getItem(pityKey()), 10) || 0)); } catch (e) { return 0; }
}
// [FN:pitySet]
function pitySet(n) {
  try {
    if (n > 0) localStorage.setItem(pityKey(), String(n));
    else localStorage.removeItem(pityKey());
  } catch (e) {}
}
// [FN:rollD20Pity]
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

// [FN:rollHex]
function rollHex(v) { v = String(v || '').trim(); return /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : ''; }
// [FN:rollContrast]
function rollContrast(hex) {
  const h = rollHex(hex) || ROLL_DEFAULT_COLOR;
  const c = [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]
    .map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); });
  const lum = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  return lum > 0.42 ? '#111111' : '#ffffff';
}
// [FN:rollColorOf]
function rollColorOf(id, fallback) {
  const own = rollColors[id] && rollColors[id].color;
  return rollHex(own) || rollHex(fallback) || ROLL_DEFAULT_COLOR;
}
// [FN:saveRollColor]
async function saveRollColor(id, color) {
  const c = rollHex(color) || ROLL_DEFAULT_COLOR;
  const at = Date.now();
  await dbPut('/public/rollColors/' + encodeURIComponent(id), { color: c, at: at });
  rollColors[id] = { color: c, at: at };
  rollColorSig = JSON.stringify(rollColors);
  renderRollPool(false);
  return c;
}
// [FN:rollEntryOk]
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
// [FN:rollListFrom]
function rollListFrom(map, now) {
  const cutoff = (now || Date.now()) - ROLL_TTL_MS;
  return Object.keys(map || {}).map((k) => ({ key: k, r: map[k] }))
    .filter((x) => rollEntryOk(x.r) && x.r.at >= cutoff)
    .sort((a, b) => (b.r.at - a.r.at) || (a.key < b.key ? 1 : a.key > b.key ? -1 : 0))
    .slice(0, ROLL_LIMIT).map((x) => x.r);
}
/* apaga do /rolls o que passou de 15 min (roda junto com a leitura do chat) */
// [FN:pruneExpiredRolls]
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
// [FN:renderRollPool]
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
// [FN:fetchRollPool]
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
// [FN:stopRollPolling]
function stopRollPolling() {
  if (rollPollTimer) { clearInterval(rollPollTimer); rollPollTimer = null; }
}
// [FN:startRollPolling]
function startRollPolling() {
  stopRollPolling();
  fetchRollPool(true);
  rollPollTimer = setInterval(() => { if (document.visibilityState !== 'hidden') fetchRollPool(); }, ROLL_POLL_MS);
}
// [FN:pruneRollPool]
async function pruneRollPool() {
  const all = await dbGet('/rolls');
  if (!all || typeof all !== 'object') return;
  const keys = Object.keys(all).sort();
  if (keys.length <= ROLL_LIMIT) return;
  const old = keys.slice(0, keys.length - ROLL_LIMIT);
  await Promise.all(old.map((k) => dbDelete('/rolls/' + encodeURIComponent(k)).catch(() => {})));
}
// [FN:publishRoll]
async function publishRoll(entry) {
  await dbPost('/rolls', entry);
  try { await pruneRollPool(); } catch (e) {}
  await fetchRollPool(true);
}
// [FN:currentRollEntry]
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
// [FN:fitDiceHist]
function fitDiceHist() {
  const hist = $('#diceHist'); if (!hist) return;
  const pane = $('#paneDice');
  if (!pane || pane.hidden) return;
  if (!hist.children.length) { hist.style.maxHeight = ''; return; }
  const top = hist.getBoundingClientRect().top;
  const avail = Math.max(96, Math.floor(window.innerHeight - top - 25));
  hist.style.maxHeight = avail + 'px';
}
// [FN:wireDice]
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

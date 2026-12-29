/* =====================================================================
   MAPA COMPARTILHADO DA MESA
   - Grade infinita (só referência visual) com pan/zoom e Centralizar.
   - Tokens de PJ (inicial + cor do nome) e NPCs (letra/palavra + cor),
     posicionados livremente, sem prender à grade.
   - Mestre: move tokens, desenha à mão, retângulo, texto, apaga com
     realce do alvo, desfaz/refaz, escolhe a grossura e gerencia NPCs.
   - Jogadores: só veem e navegam (mover/centralizar).
   - Estado salvo em /public/map como { v, at, data: JSON }.
   ===================================================================== */
// [SEC:MAP] Mapa compartilhado — âncoras: [FN:nome] nas funções e [SEC:MAP:área] nas seções
(function () {
  const GRID = 40;
  const POLL_MS = 2500;
  const MAX_CHARS = 360000;
  const MAX_STROKES = 700;
  const MAX_NPCS = 80;
  const TOKEN_R = 16;
  const INK = '#101010';
  const LINE_W = 3;
  const MIN_LW = 1, MAX_LW = 12;
  const TEXT_SIZE = 14;
  const MIN_Z = 0.1, MAX_Z = 3;
  const PALETTE = ['#37474f', '#c62828', '#6a1b9a', '#1565c0', '#00838f', '#2e7d32', '#ef6c00', '#ad1457', '#f9a825', '#5d4037'];
  const NPC_PRESETS = ['#c62828', '#ef6c00', '#f9a825', '#2e7d32', '#00838f', '#1565c0', '#6a1b9a', '#ad1457', '#5d4037', '#111111', '#37474f', '#90caf9', '#a5d6a7', '#ffab91'];

  let stage, canvas, ctx;
  let viewW = 0, viewH = 0, dpr = 1;
  const cam = { x: 0, y: 0, z: 1 };
  let state = { tokens: {}, npcs: [], strokes: [] };
  let stateAt = 0;
  let loaded = false;
  let visible = false;
  let pollTimer = null;
  let polling = false;
  /* câmera sincronizada (/public/mapView): o mestre publica a câmera; players seguem */
  const VIEW_PATH = '/public/mapView';
  const VIEW_POLL_MS = 350; // fallback se o streaming (EventSource) falhar
  const VIEW_PUB_MS = 50;   // intervalo mínimo entre publicações da câmera do mestre
  let followMode = false;
  let viewInit = false;
  let viewPolling = false;
  let viewPubTimer = null, viewSig = '';
  let viewES = null, viewFallbackTimer = null;
  let viewInflight = 0, viewNeedFinal = false, viewLastAt = 0;
  let camTarget = null; // alvo suave da câmera do player quando segue o mestre
  let followRaf = 0, followLastT = 0;
  let tool = 'move';
  let lineW = LINE_W;
  let eraser = null; // { pts:[{x,y}], hits:{strokeIdx: true|{seg[]}|{edges[]}} }
  const ERASE_R = 12; // raio da borracha em px de tela
  const ERASE_GRAY = '#8f8f8f';
  let initialized = false;

  /* ponteiros / gesto atual */
  const pointers = new Map();
  let gesture = null; // 'pan' | 'pinch' | 'draw' | 'rect' | 'token' | 'erase' | 'tap'
  let panStart = null, pinchStart = null;
  let draft = null, lineDraft = null, rectDraft = null, tokenDrag = null;
  let selection = []; // índices dos traços selecionados (ferramenta Selecionar)
  let selTokens = []; // tokens selecionados: [{ kind:'pj'|'npc', id }]
  let selUndo = []; // histórico de seleções para o Desfazer
  let moveArmed = false; // botão Mover ativo: arrastar move a seleção
  let spaceHeld = false; // segurar Espaço = mover o mapa temporariamente
  let lassoDraft = null; // { pts:[[sx,sy]...], start, moved }
  let selDrag = null; // { indices, origs, start, snap }
  let ruler = null; // { a:{x,y}, b:{x,y} } em coordenadas de mundo
  let tapStart = null, tapMoved = false;

  /* salvamento / histórico */
  let saving = false, pendingPayload = null;
  const undoStack = [];
  const redoStack = [];
  let drawRaf = 0;

  /* modal de NPC */
  let npcEditId = null;
  let npcSourceId = '';
  let npcModalReady = false;

  // [FN:isMaster]
  function isMaster() { return !!(typeof session !== 'undefined' && session && session.master); }
  // [FN:players]
  function players() {
    const mp = (typeof MP !== 'undefined' && MP.metaPlayers) || {};
    const pub = (typeof MP !== 'undefined' && MP.publicPlayers) || {};
    return Object.keys(mp).filter(function (id) { return mp[id] && mp[id].name; })
      .sort(function (a, b) {
        const oa = pub[a] && pub[a].order, ob = pub[b] && pub[b].order;
        return (oa === undefined ? 50 : oa) - (ob === undefined ? 50 : ob);
      })
      .map(function (id) { return { id: id, name: String(mp[id].name || id) }; });
  }
  // [FN:tokenColor]
  function tokenColor(id, idx) {
    const fallback = PALETTE[idx % PALETTE.length];
    try { return rollColorOf(id, fallback); } catch (e) { return fallback; }
  }
  // [FN:contrastOf]
  function contrastOf(color) {
    try { return rollContrast(color); } catch (e) { return '#ffffff'; }
  }
  // [FN:hexOf]
  function hexOf(v) {
    try { return rollHex(v); } catch (e) { return ''; }
  }
  // [FN:initialOf]
  function initialOf(name) {
    const chars = Array.from(String(name || '').trim());
    return chars.length ? chars[0].toUpperCase() : '?';
  }
  // [FN:shortName]
  function shortName(name) {
    const s = String(name || '');
    return s.length > 18 ? s.slice(0, 17) + '…' : s;
  }
  // [FN:clamp]
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  // [FN:round1]
  function round1(v) { return Math.round(v * 10) / 10; }
  // [FN:defaultTokenPos]
  function defaultTokenPos(i, n) {
    /* até 3 tokens por linha, centralizados perto da origem (posições iniciais) */
    const perRow = 3;
    const rows = Math.max(1, Math.ceil(n / perRow));
    const row = Math.floor(i / perRow);
    const rowStart = row * perRow;
    const rowCount = Math.min(perRow, n - rowStart);
    const col = i - rowStart;
    const x = GRID / 2 + (col - (rowCount - 1) / 2) * GRID * 2;
    const y = GRID / 2 + (row - (rows - 1) / 2) * GRID * 2;
    return { x: x, y: y };
  }
  // [FN:playerTokenPos]
  function playerTokenPos(id, idx, n) {
    const t = state.tokens && state.tokens[id];
    if (t && isFinite(t.x) && isFinite(t.y)) return t;
    return defaultTokenPos(idx, n);
  }

  // [SEC:MAP:COORDS]
  /* ---------------- Coordenadas ---------------- */
  // [FN:w2s]
  function w2s(x, y) {
    return [viewW / 2 + (x - cam.x) * cam.z, viewH / 2 + (y - cam.y) * cam.z];
  }
  // [FN:s2w]
  function s2w(sx, sy) {
    return [cam.x + (sx - viewW / 2) / cam.z, cam.y + (sy - viewH / 2) / cam.z];
  }
  // [FN:localPt]
  function localPt(e) {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  // [SEC:MAP:SERIALIZE]
  /* ---------------- Saneamento / serialização ---------------- */
  // [FN:cleanLw]
  function cleanLw(v) {
    const n = Number(v);
    return isFinite(n) && n > 0 ? round1(clamp(n, MIN_LW, MAX_LW)) : LINE_W;
  }
  // [FN:cleanStroke]
  function cleanStroke(s) {
    if (!s || typeof s !== 'object') return null;
    if (s.k === 'line') {
      if (!Array.isArray(s.pts) || !s.pts.length) return null;
      const pts = [];
      for (let i = 0; i < s.pts.length && pts.length < 4000; i++) {
        const p = s.pts[i];
        if (p && isFinite(p[0]) && isFinite(p[1])) pts.push([round1(Number(p[0])), round1(Number(p[1]))]);
      }
      if (!pts.length) return null;
      return { k: 'line', c: INK, lw: cleanLw(s.lw), pts: pts };
    }
    if (s.k === 'rect') {
      if (![s.x, s.y, s.w, s.h].every(function (v) { return isFinite(v); })) return null;
      if (Math.abs(s.w) < 1 || Math.abs(s.h) < 1) return null;
      return { k: 'rect', c: INK, lw: cleanLw(s.lw), x: round1(Number(s.x)), y: round1(Number(s.y)), w: round1(Number(s.w)), h: round1(Number(s.h)) };
    }
    if (s.k === 'fog') {
      if (![s.x, s.y, s.w, s.h].every(function (v) { return isFinite(v); })) return null;
      if (Math.abs(s.w) < 1 || Math.abs(s.h) < 1) return null;
      const fx = Math.min(Number(s.x), Number(s.x) + Number(s.w));
      const fy = Math.min(Number(s.y), Number(s.y) + Number(s.h));
      return { k: 'fog', x: round1(fx), y: round1(fy), w: round1(Math.abs(Number(s.w))), h: round1(Math.abs(Number(s.h))) };
    }
    if (s.k === 'text') {
      if (typeof s.text !== 'string' || !s.text.trim() || !isFinite(s.x) || !isFinite(s.y)) return null;
      const text = s.text.trim().slice(0, 200);
      if (!text) return null;
      return { k: 'text', c: INK, text: text, x: round1(Number(s.x)), y: round1(Number(s.y)), fs: TEXT_SIZE };
    }
    return null;
  }
  // [FN:cleanNpc]
  function cleanNpc(n) {
    if (!n || typeof n !== 'object') return null;
    let id = typeof n.id === 'string' ? n.id.trim().slice(0, 80) : '';
    if (!id) return null;
    let name = typeof n.name === 'string' ? n.name.trim().slice(0, 40) : '';
    let text = typeof n.text === 'string' ? n.text.trim().slice(0, 6) : '';
    if (!name) name = text || 'NPC';
    if (!text) text = initialOf(name);
    const color = hexOf(n.color) || NPC_PRESETS[0];
    if (!isFinite(n.x) || !isFinite(n.y)) return null;
    return { id: id, name: name, text: text, color: color, x: round1(Number(n.x)), y: round1(Number(n.y)) };
  }
  // [FN:cleanState]
  function cleanState(st) {
    const out = { tokens: {}, npcs: [], strokes: [] };
    const tk = st && st.tokens && typeof st.tokens === 'object' ? st.tokens : {};
    Object.keys(tk).forEach(function (id) {
      const t = tk[id];
      if (t && isFinite(t.x) && isFinite(t.y) && String(id).length <= 80) {
        out.tokens[id] = { x: round1(Number(t.x)), y: round1(Number(t.y)) };
      }
    });
    const npcs = st && Array.isArray(st.npcs) ? st.npcs : [];
    const seen = {};
    for (let i = 0; i < npcs.length && out.npcs.length < MAX_NPCS; i++) {
      const n = cleanNpc(npcs[i]);
      if (n && !seen[n.id]) { seen[n.id] = true; out.npcs.push(n); }
    }
    const arr = st && Array.isArray(st.strokes) ? st.strokes : [];
    for (let i = 0; i < arr.length && out.strokes.length < MAX_STROKES; i++) {
      const c = cleanStroke(arr[i]);
      if (c) out.strokes.push(c);
    }
    return out;
  }
  // [FN:parseData]
  function parseData(data) {
    if (typeof data !== 'string' || !data) return null;
    try {
      const o = JSON.parse(data);
      if (!o || typeof o !== 'object') return null;
      return cleanState(o);
    } catch (e) { return null; }
  }
  // [FN:serialize]
  function serialize(st) { return JSON.stringify(cleanState(st)); }

  // [SEC:MAP:DRAW]
  /* ---------------- Desenho ---------------- */
  // [FN:requestDraw]
  function requestDraw() {
    if (followMode && isMaster()) scheduleViewPublish();
    if (drawRaf) return;
    drawRaf = requestAnimationFrame(function () { drawRaf = 0; draw(); });
  }
  // [FN:resizeCanvas]
  function resizeCanvas() {
    if (!stage || !canvas || !visible) return;
    const r = canvas.getBoundingClientRect();
    if (!r.width || !r.height) return;
    viewW = r.width; viewH = r.height;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cw = Math.round(viewW * dpr), ch = Math.round(viewH * dpr);
    if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
    draw();
  }
  // [FN:drawGrid]
  function drawGrid() {
    const left = cam.x - (viewW / 2) / cam.z;
    const right = cam.x + (viewW / 2) / cam.z;
    const top = cam.y - (viewH / 2) / cam.z;
    const bottom = cam.y + (viewH / 2) / cam.z;
    const i0 = Math.floor(left / GRID), i1 = Math.ceil(right / GRID);
    const j0 = Math.floor(top / GRID), j1 = Math.ceil(bottom / GRID);
    if (i1 - i0 > 400 || j1 - j0 > 400) return;
    ctx.lineWidth = 1;
    const minor = new Path2D(), major = new Path2D();
    for (let i = i0; i <= i1; i++) {
      const sx = Math.round(w2s(i * GRID, 0)[0]) + 0.5;
      const p = (i % 5 === 0) ? major : minor;
      p.moveTo(sx, 0); p.lineTo(sx, viewH);
    }
    for (let j = j0; j <= j1; j++) {
      const sy = Math.round(w2s(0, j * GRID)[1]) + 0.5;
      const p = (j % 5 === 0) ? major : minor;
      p.moveTo(0, sy); p.lineTo(viewW, sy);
    }
    ctx.strokeStyle = '#e4e4e4'; ctx.stroke(minor);
    ctx.strokeStyle = '#c6c6c6'; ctx.stroke(major);
    /* eixos na origem */
    const ox = Math.round(w2s(0, 0)[0]) + 0.5, oy = Math.round(w2s(0, 0)[1]) + 0.5;
    ctx.strokeStyle = '#8f8f8f';
    ctx.beginPath();
    if (ox >= 0 && ox <= viewW) { ctx.moveTo(ox, 0); ctx.lineTo(ox, viewH); }
    if (oy >= 0 && oy <= viewH) { ctx.moveTo(0, oy); ctx.lineTo(viewW, oy); }
    ctx.stroke();
  }
  // [FN:drawLine]
  function drawLine(ctx2, pts) {
    if (!pts || !pts.length) return;
    ctx2.lineJoin = 'round'; ctx2.lineCap = 'round';
    const n = pts.length;
    if (n === 1) {
      const p = w2s(pts[0][0], pts[0][1]);
      ctx2.beginPath();
      ctx2.arc(p[0], p[1], Math.max(1.5, ctx2.lineWidth / 2), 0, Math.PI * 2);
      ctx2.fillStyle = ctx2.strokeStyle;
      ctx2.fill();
      return;
    }
    const p0 = w2s(pts[0][0], pts[0][1]);
    ctx2.beginPath();
    ctx2.moveTo(p0[0], p0[1]);
    if (n === 2) {
      const p1 = w2s(pts[1][0], pts[1][1]);
      ctx2.lineTo(p1[0], p1[1]);
      ctx2.stroke();
      return;
    }
    /* curva quadrática passando pelos pontos médios: traço orgânico suave */
    for (let i = 1; i < n - 1; i++) {
      const p = w2s(pts[i][0], pts[i][1]);
      const q = w2s(pts[i + 1][0], pts[i + 1][1]);
      ctx2.quadraticCurveTo(p[0], p[1], (p[0] + q[0]) / 2, (p[1] + q[1]) / 2);
    }
    const last = w2s(pts[n - 1][0], pts[n - 1][1]);
    ctx2.lineTo(last[0], last[1]);
    ctx2.stroke();
  }
  // [FN:drawText]
  function drawText(ctx2, text, x, y) {
    ctx2.font = '700 ' + TEXT_SIZE + 'px Inter, system-ui, "Segoe UI", Roboto, Arial, sans-serif';
    ctx2.textAlign = 'left'; ctx2.textBaseline = 'top';
    const p = w2s(x, y);
    ctx2.lineJoin = 'round';
    ctx2.lineWidth = 4; ctx2.strokeStyle = 'rgba(255,255,255,.92)';
    ctx2.strokeText(text, p[0], p[1]);
    ctx2.fillStyle = INK; ctx2.fillText(text, p[0], p[1]);
  }
  // [FN:strokeBox]
  function strokeBox(s) {
    const a = w2s(s.x, s.y), b = w2s(s.x + s.w, s.y + s.h);
    return { x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(b[0] - a[0]), h: Math.abs(b[1] - a[1]) };
  }
  // [FN:rectEdgesScreen]
  function rectEdgesScreen(s) {
    const b = strokeBox(s);
    const x1 = b.x, y1 = b.y, x2 = b.x + b.w, y2 = b.y + b.h;
    return [
      [[x1, y1], [x2, y1]], // topo
      [[x2, y1], [x2, y2]], // direita
      [[x2, y2], [x1, y2]], // base
      [[x1, y2], [x1, y1]]  // esquerda
    ];
  }
  // [FN:textBoxScreen]
  function textBoxScreen(s) {
    const p = w2s(s.x, s.y);
    ctx.save();
    ctx.font = '700 ' + TEXT_SIZE + 'px Inter, system-ui, "Segoe UI", Roboto, Arial, sans-serif';
    const w = ctx.measureText(s.text).width;
    ctx.restore();
    return { x: p[0] - 6, y: p[1] - 5, w: w + 12, h: TEXT_SIZE + 16 };
  }
  // [FN:drawStrokes]
  function drawStrokes() {
    state.strokes.forEach(function (s) {
      if (s.k === 'fog') return;
      ctx.strokeStyle = INK;
      ctx.lineWidth = s.lw || LINE_W;
      if (s.k === 'line') { drawLine(ctx, s.pts); }
      else if (s.k === 'rect') {
        const b = strokeBox(s);
        ctx.lineJoin = 'miter';
        ctx.strokeRect(b.x, b.y, b.w, b.h);
      } else if (s.k === 'text') {
        if (!isMaster() && inFogWorld(s.x, s.y)) return;
        drawText(ctx, s.text, s.x, s.y);
      }
    });
  }
  /* trilha cinza da borracha (linha de apagamento) */
  // [FN:drawEraseSwath]
  function drawEraseSwath() {
    if (!eraser || !eraser.pts.length) return;
    const pts = eraser.pts, R = ERASE_R - 2;
    ctx.save();
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    function trace() {
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    }
    if (pts.length === 1) {
      ctx.beginPath();
      ctx.arc(pts[0].x, pts[0].y, R, 0, Math.PI * 2);
      ctx.fillStyle = '#6f6f6f'; ctx.fill();
      ctx.beginPath();
      ctx.arc(pts[0].x, pts[0].y, R - 2.5, 0, Math.PI * 2);
      ctx.fillStyle = ERASE_GRAY; ctx.fill();
    } else {
      trace(); ctx.strokeStyle = '#6f6f6f'; ctx.lineWidth = R * 2; ctx.stroke();
      trace(); ctx.strokeStyle = ERASE_GRAY; ctx.lineWidth = R * 2 - 5; ctx.stroke();
    }
    ctx.restore();
  }
  // [FN:strokeBoundsScreen]
  function strokeBoundsScreen(s) {
    if (s.k === 'line') {
      let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
      s.pts.forEach(function (p) {
        const q = w2s(p[0], p[1]);
        if (q[0] < x1) x1 = q[0]; if (q[0] > x2) x2 = q[0];
        if (q[1] < y1) y1 = q[1]; if (q[1] > y2) y2 = q[1];
      });
      return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
    }
    if (s.k === 'rect' || s.k === 'fog') return strokeBox(s);
    return textBoxScreen(s);
  }
  /* realce azul de um objeto selecionado */
  // [FN:drawSelectGlow]
  function drawSelectGlow(s) {
    ctx.save();
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(21,101,192,.30)';
    ctx.fillStyle = 'rgba(21,101,192,.15)';
    if (s.k === 'text') {
      const b = textBoxScreen(s);
      ctx.fillRect(b.x, b.y, b.w, b.h);
    } else {
      ctx.lineWidth = (s.lw || LINE_W) + 11;
      if (s.k === 'line') drawLine(ctx, s.pts);
      else if (s.k === 'rect' || s.k === 'fog') {
        const b = strokeBox(s);
        ctx.strokeRect(b.x, b.y, b.w, b.h);
      }
    }
    ctx.restore();
  }
  // [FN:selectionBoundsScreen]
  function selectionBoundsScreen() {
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity, any = false;
    selection.forEach(function (idx) {
      const s = state.strokes[idx];
      if (!s) return;
      const b = strokeBoundsScreen(s);
      any = true;
      if (b.x < x1) x1 = b.x;
      if (b.y < y1) y1 = b.y;
      if (b.x + b.w > x2) x2 = b.x + b.w;
      if (b.y + b.h > y2) y2 = b.y + b.h;
    });
    selTokens.forEach(function (t) {
      const pos = tokenWorldPos(t);
      if (!pos) return;
      const sp = w2s(pos.x, pos.y);
      const r = TOKEN_R + 2;
      any = true;
      if (sp[0] - r < x1) x1 = sp[0] - r;
      if (sp[1] - r < y1) y1 = sp[1] - r;
      if (sp[0] + r > x2) x2 = sp[0] + r;
      if (sp[1] + r > y2) y2 = sp[1] + r;
    });
    if (!any) return null;
    return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
  }
  // [FN:drawSelection]
  function drawSelection() {
    selection.forEach(function (idx) {
      const s = state.strokes[idx];
      if (s) { ctx.save(); drawSelectGlow(s); ctx.restore(); }
    });
  }
  // [FN:drawSelectionTokens]
  function drawSelectionTokens() {
    selTokens.forEach(function (t) {
      const pos = tokenWorldPos(t);
      if (!pos) return;
      const sp = w2s(pos.x, pos.y);
      ctx.save();
      ctx.beginPath(); ctx.arc(sp[0], sp[1], TOKEN_R + 8, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(21,101,192,.16)'; ctx.fill();
      ctx.lineWidth = 9; ctx.strokeStyle = 'rgba(21,101,192,.20)'; ctx.stroke();
      ctx.setLineDash([5, 4]);
      ctx.lineWidth = 1.8; ctx.strokeStyle = '#1565c0'; ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    });
  }
  // [FN:drawSelectionBox]
  function drawSelectionBox() {
    if (!hasSelection()) return;
    const b = selectionBoundsScreen();
    if (!b) return;
    ctx.save();
    ctx.setLineDash([6, 4]);
    ctx.strokeStyle = '#1565c0'; ctx.lineWidth = 1.6;
    ctx.strokeRect(Math.round(b.x - 8) + 0.5, Math.round(b.y - 8) + 0.5, Math.round(b.w + 16), Math.round(b.h + 16));
    ctx.restore();
  }
  // [FN:drawLasso]
  function drawLasso() {
    if (!lassoDraft || lassoDraft.pts.length < 2) return;
    const pts = lassoDraft.pts;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.closePath();
    ctx.fillStyle = 'rgba(21,101,192,.08)';
    ctx.fill();
    ctx.setLineDash([6, 4]);
    ctx.strokeStyle = '#1565c0'; ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.restore();
  }
  /* realce laranja do que será apagado (acumula durante o arrasto) */
  // [FN:drawEraseHits]
  function drawEraseHits() {
    if (!eraser) return;
    ctx.save();
    Object.keys(eraser.hits).forEach(function (key) {
      const s = state.strokes[Number(key)];
      if (!s) return;
      const h = eraser.hits[key];
      ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      ctx.strokeStyle = '#ff9800';
      ctx.fillStyle = 'rgba(255,152,0,.55)';
      if (s.k === 'text') {
        const b = textBoxScreen(s);
        ctx.fillRect(b.x, b.y, b.w, b.h);
        ctx.strokeStyle = '#ff9800'; ctx.lineWidth = 2;
        ctx.strokeRect(b.x, b.y, b.w, b.h);
      } else if (s.k === 'line') {
        ctx.lineWidth = (s.lw || LINE_W) + 9;
        const pts = s.pts;
        if (h === true) { drawLine(ctx, pts); return; }
        if (h.dot) {
          const p = w2s(pts[0][0], pts[0][1]);
          ctx.beginPath(); ctx.arc(p[0], p[1], ctx.lineWidth / 2 + 2, 0, Math.PI * 2); ctx.fill();
        } else if (h.seg) {
          const seg = h.seg, n = pts.length;
          let runStart = -1;
          for (let j = 0; j < n - 1; j++) {
            if (seg[j]) { if (runStart < 0) runStart = j; }
            else if (runStart >= 0) { strokeRunScreen(pts, runStart, j); runStart = -1; }
          }
          if (runStart >= 0) strokeRunScreen(pts, runStart, n - 1);
        }
      } else if (s.k === 'rect') {
        const edges = rectEdgesScreen(s), e = h.edges || [];
        ctx.lineWidth = (s.lw || LINE_W) + 9;
        for (let j = 0; j < 4; j++) {
          if (!e[j]) continue;
          ctx.beginPath();
          ctx.moveTo(edges[j][0][0], edges[j][0][1]);
          ctx.lineTo(edges[j][1][0], edges[j][1][1]);
          ctx.stroke();
        }
      }
    });
    ctx.restore();
  }
  // [FN:strokeRunScreen]
  function strokeRunScreen(pts, from, to) {
    if (to <= from) return;
    ctx.beginPath();
    const a = w2s(pts[from][0], pts[from][1]);
    ctx.moveTo(a[0], a[1]);
    for (let i = from + 1; i <= to; i++) {
      const p = w2s(pts[i][0], pts[i][1]);
      ctx.lineTo(p[0], p[1]);
    }
    ctx.stroke();
  }
  // [FN:drawOneToken]
  function drawOneToken(sp, color, label, name) {
    ctx.beginPath();
    ctx.arc(sp[0], sp[1], TOKEN_R, 0, Math.PI * 2);
    ctx.fillStyle = color; ctx.fill();
    ctx.lineWidth = 5; ctx.strokeStyle = '#ffffff'; ctx.stroke();
    ctx.lineWidth = 2; ctx.strokeStyle = INK; ctx.stroke();
    const txt = String(label || '?');
    const fs = txt.length <= 2 ? 15 : txt.length === 3 ? 12 : txt.length === 4 ? 10 : 8.5;
    ctx.font = '800 ' + fs + 'px Inter, system-ui, "Segoe UI", Roboto, Arial, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = contrastOf(color);
    ctx.fillText(txt, sp[0], sp[1] + 1, 27);
    if (name) {
      ctx.font = '700 10px Inter, system-ui, "Segoe UI", Roboto, Arial, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'top';
      ctx.lineJoin = 'round'; ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(255,255,255,.95)';
      ctx.strokeText(shortName(name), sp[0], sp[1] + TOKEN_R + 4);
      ctx.fillStyle = INK;
      ctx.fillText(shortName(name), sp[0], sp[1] + TOKEN_R + 4);
    }
  }
  // [FN:drawTokens]
  function drawTokens() {
    const master = isMaster();
    const list = players();
    list.forEach(function (p, i) {
      const pos = playerTokenPos(p.id, i, list.length);
      if (!master && inFogWorld(pos.x, pos.y)) return;
      const sp = w2s(pos.x, pos.y);
      if (sp[0] < -60 || sp[0] > viewW + 60 || sp[1] < -60 || sp[1] > viewH + 60) return;
      drawOneToken(sp, tokenColor(p.id, i), initialOf(p.name), p.name);
    });
    state.npcs.forEach(function (n) {
      if (!master && inFogWorld(n.x, n.y)) return;
      const sp = w2s(n.x, n.y);
      if (sp[0] < -60 || sp[0] > viewW + 60 || sp[1] < -60 || sp[1] > viewH + 60) return;
      drawOneToken(sp, n.color, n.text || initialOf(n.name), n.name);
    });
  }
  // [FN:drawDrafts]
  function drawDrafts() {
    ctx.strokeStyle = INK;
    if (draft) { ctx.lineWidth = lineW; drawLine(ctx, draft.pts); }
    if (lineDraft) {
      ctx.lineWidth = lineW;
      drawLine(ctx, [[lineDraft.x1, lineDraft.y1], [lineDraft.x2, lineDraft.y2]]);
    }
    if (rectDraft) {
      const b = strokeBox(rectDraft);
      if (rectDraft.k === 'fog') {
        ctx.save();
        ctx.fillStyle = 'rgba(110,110,110,.20)';
        ctx.fillRect(b.x, b.y, b.w, b.h);
        ctx.setLineDash([6, 4]);
        ctx.strokeStyle = '#616161'; ctx.lineWidth = 1.6;
        ctx.strokeRect(b.x, b.y, b.w, b.h);
        ctx.restore();
      } else if (rectDraft.k === 'unfog') {
        ctx.save();
        ctx.fillStyle = 'rgba(255,255,255,.45)';
        ctx.fillRect(b.x, b.y, b.w, b.h);
        ctx.setLineDash([5, 4]);
        ctx.strokeStyle = '#1565c0'; ctx.lineWidth = 1.8;
        ctx.strokeRect(b.x, b.y, b.w, b.h);
        ctx.restore();
      } else {
        ctx.lineWidth = lineW; ctx.lineJoin = 'miter';
        ctx.strokeRect(b.x, b.y, b.w, b.h);
        ctx.fillStyle = 'rgba(16,16,16,.08)';
        ctx.fillRect(b.x, b.y, b.w, b.h);
      }
    }
  }
  /* régua: mede qualquer direção, por cima de tudo, sem bloqueio; 1 quadrado = 1 m */
  // [FN:drawRuler]
  function drawRuler() {
    if (!ruler) return;
    const a = w2s(ruler.a.x, ruler.a.y), b = w2s(ruler.b.x, ruler.b.y);
    const meters = Math.hypot(ruler.b.x - ruler.a.x, ruler.b.y - ruler.a.y) / GRID;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]);
    ctx.strokeStyle = 'rgba(255,255,255,.92)'; ctx.lineWidth = 6.5; ctx.stroke();
    ctx.strokeStyle = INK; ctx.lineWidth = 2.5; ctx.stroke();
    [a, b].forEach(function (pt) {
      ctx.beginPath(); ctx.arc(pt[0], pt[1], 5.5, 0, Math.PI * 2);
      ctx.fillStyle = '#fff'; ctx.fill();
      ctx.strokeStyle = INK; ctx.lineWidth = 2.5; ctx.stroke();
      ctx.beginPath(); ctx.arc(pt[0], pt[1], 1.8, 0, Math.PI * 2);
      ctx.fillStyle = INK; ctx.fill();
    });
    const label = (Math.round(meters * 10) / 10).toFixed(1).replace('.', ',') + ' m';
    ctx.font = '800 12px Inter, system-ui, "Segoe UI", Roboto, Arial, sans-serif';
    const tw = ctx.measureText(label).width;
    const bh = 24, bw = tw + 16;
    let mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len > 1) {
      const nx = -(b[1] - a[1]) / len, ny = (b[0] - a[0]) / len;
      mx += nx * 18; my += ny * 18;
    }
    const bx = Math.max(4, Math.min(viewW - bw - 4, mx - bw / 2));
    const by = Math.max(4, Math.min(viewH - bh - 4, my - bh / 2));
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(bx, by, bw, bh, 4); else ctx.rect(bx, by, bw, bh);
    ctx.fillStyle = '#fff'; ctx.fill();
    ctx.strokeStyle = INK; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = INK; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(label, bx + bw / 2, by + bh / 2 + 0.5);
    ctx.restore();
  }
  // [FN:inFogWorld]
  function inFogWorld(x, y) {
    for (let i = 0; i < state.strokes.length; i++) {
      const s = state.strokes[i];
      if (s.k === 'fog' && x >= s.x && x <= s.x + s.w && y >= s.y && y <= s.y + s.h) return true;
    }
    return false;
  }
  // [FN:drawFog]
  function drawFog() {
    const master = isMaster();
    state.strokes.forEach(function (s) {
      if (s.k !== 'fog') return;
      const b = strokeBox(s);
      if (b.w <= 0 || b.h <= 0) return;
      if (master) {
        /* mestre: translúcido com hachura e borda tracejada (vê o que tem embaixo) */
        ctx.save();
        ctx.fillStyle = 'rgba(232,232,232,.82)';
        ctx.fillRect(b.x, b.y, b.w, b.h);
        ctx.beginPath(); ctx.rect(b.x, b.y, b.w, b.h); ctx.clip();
        ctx.strokeStyle = 'rgba(16,16,16,.10)'; ctx.lineWidth = 1;
        for (let d = -b.h; d < b.w + b.h; d += 12) {
          ctx.beginPath(); ctx.moveTo(b.x + d, b.y); ctx.lineTo(b.x + d + b.h, b.y + b.h); ctx.stroke();
        }
        ctx.restore();
        ctx.save();
        ctx.setLineDash([6, 4]);
        ctx.strokeStyle = '#616161'; ctx.lineWidth = 1.6;
        ctx.strokeRect(Math.round(b.x) + 0.5, Math.round(b.y) + 0.5, Math.round(b.w), Math.round(b.h));
        ctx.restore();
      } else {
        /* players: opaco — esconde desenhos e tokens daquela área */
        ctx.save();
        ctx.fillStyle = '#e9e9e9';
        ctx.fillRect(b.x, b.y, b.w, b.h);
        ctx.strokeStyle = '#c9c9c9'; ctx.lineWidth = 1.5;
        ctx.strokeRect(Math.round(b.x) + 0.5, Math.round(b.y) + 0.5, Math.round(b.w), Math.round(b.h));
        ctx.restore();
      }
    });
  }
  // [FN:draw]
  function draw() {
    if (!ctx || !viewW || !viewH) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, viewW, viewH);
    ctx.save(); drawGrid(); ctx.restore();
    ctx.save(); drawStrokes(); ctx.restore();
    ctx.save(); drawTokens(); ctx.restore();
    ctx.save(); drawFog(); ctx.restore();
    if (selection.length) { ctx.save(); drawSelection(); ctx.restore(); }
    if (selTokens.length) { ctx.save(); drawSelectionTokens(); ctx.restore(); }
    if (hasSelection()) { ctx.save(); drawSelectionBox(); ctx.restore(); }
    if (eraser) { ctx.save(); drawEraseSwath(); drawEraseHits(); ctx.restore(); }
    ctx.save(); drawDrafts(); ctx.restore();
    if (lassoDraft) { ctx.save(); drawLasso(); ctx.restore(); }
    if (ruler) { ctx.save(); drawRuler(); ctx.restore(); }
    updateSelTools();
  }

  // [SEC:MAP:HIT-TEST]
  /* ---------------- Hit test ---------------- */
  // [FN:distToSeg]
  function distToSeg(px, py, ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let t = len2 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    const qx = ax + t * dx, qy = ay + t * dy;
    return Math.hypot(px - qx, py - qy);
  }
  // [FN:hitToken]
  function hitToken(sx, sy) {
    for (let i = state.npcs.length - 1; i >= 0; i--) {
      const n = state.npcs[i];
      const sp = w2s(n.x, n.y);
      if (Math.hypot(sx - sp[0], sy - sp[1]) <= TOKEN_R + 5) return { kind: 'npc', index: i };
    }
    const list = players();
    for (let i = list.length - 1; i >= 0; i--) {
      const pos = playerTokenPos(list[i].id, i, list.length);
      const sp = w2s(pos.x, pos.y);
      if (Math.hypot(sx - sp[0], sy - sp[1]) <= TOKEN_R + 5) return { kind: 'pj', id: list[i].id, index: i };
    }
    return null;
  }
  // [FN:orient]
  function orient(ax, ay, bx, by, cx, cy) {
    const v = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    return v > 0 ? 1 : v < 0 ? -1 : 0;
  }
  // [FN:segsIntersect]
  function segsIntersect(a, b, c, d) {
    const o1 = orient(a[0], a[1], b[0], b[1], c[0], c[1]);
    const o2 = orient(a[0], a[1], b[0], b[1], d[0], d[1]);
    const o3 = orient(c[0], c[1], d[0], d[1], a[0], a[1]);
    const o4 = orient(c[0], c[1], d[0], d[1], b[0], b[1]);
    return o1 !== o2 && o3 !== o4;
  }
  // [FN:segSegDist]
  function segSegDist(a, b, c, d) {
    if (segsIntersect(a, b, c, d)) return 0;
    return Math.min(
      distToSeg(a[0], a[1], c[0], c[1], d[0], d[1]),
      distToSeg(b[0], b[1], c[0], c[1], d[0], d[1]),
      distToSeg(c[0], c[1], a[0], a[1], b[0], b[1]),
      distToSeg(d[0], d[1], a[0], a[1], b[0], b[1])
    );
  }
  // [FN:segRectDist]
  function segRectDist(a, b, r) {
    const inside = function (p) { return p[0] >= r.x && p[0] <= r.x + r.w && p[1] >= r.y && p[1] <= r.y + r.h; };
    if (inside(a) || inside(b)) return 0;
    const c = [[r.x, r.y], [r.x + r.w, r.y], [r.x + r.w, r.y + r.h], [r.x, r.y + r.h]];
    let best = Infinity;
    for (let i = 0; i < 4; i++) best = Math.min(best, segSegDist(a, b, c[i], c[(i + 1) % 4]));
    return best;
  }
  /* traço sob o ponto (para a ferramenta Selecionar): topo primeiro */
  // [FN:hitStrokeAt]
  function hitStrokeAt(sx, sy) {
    for (let i = state.strokes.length - 1; i >= 0; i--) {
      const s = state.strokes[i];
      const pad = Math.max(10, (s.lw || LINE_W) / 2 + 7);
      if (s.k === 'line') {
        const pts = s.pts, n = pts.length;
        if (n === 1) {
          const p = w2s(pts[0][0], pts[0][1]);
          if (Math.hypot(sx - p[0], sy - p[1]) <= pad) return i;
        } else {
          for (let j = 0; j < n - 1; j++) {
            const a = w2s(pts[j][0], pts[j][1]);
            const b = w2s(pts[j + 1][0], pts[j + 1][1]);
            if (distToSeg(sx, sy, a[0], a[1], b[0], b[1]) <= pad) return i;
          }
        }
      } else if (s.k === 'rect') {
        const edges = rectEdgesScreen(s);
        for (let j = 0; j < 4; j++) {
          if (distToSeg(sx, sy, edges[j][0][0], edges[j][0][1], edges[j][1][0], edges[j][1][1]) <= pad) return i;
        }
      } else if (s.k === 'text') {
        const b = textBoxScreen(s);
        if (sx >= b.x - 4 && sx <= b.x + b.w + 4 && sy >= b.y - 4 && sy <= b.y + b.h + 4) return i;
      } else if (s.k === 'fog') {
        const b = strokeBox(s);
        if (sx >= b.x - 4 && sx <= b.x + b.w + 4 && sy >= b.y - 4 && sy <= b.y + b.h + 4) return i;
      }
    }
    return -1;
  }
  // [FN:moveStrokeTo]
  function moveStrokeTo(index, orig, dx, dy) {
    const s = state.strokes[index];
    if (!s || !orig) return;
    if (s.k === 'line') {
      s.pts = orig.pts.map(function (p) { return [round1(p[0] + dx), round1(p[1] + dy)]; });
    } else {
      s.x = round1(orig.x + dx);
      s.y = round1(orig.y + dy);
    }
  }
  // [SEC:MAP:SELECT]
  /* ---------------- Seleção livre (aditiva, laço e mover em conjunto) ---------------- */
  // [FN:tokenWorldPos]
  function tokenWorldPos(t) {
    if (!t) return null;
    if (t.kind === 'pj') {
      const list = players();
      const idx = list.findIndex(function (p) { return p.id === t.id; });
      if (idx < 0) return null;
      return playerTokenPos(t.id, idx, list.length);
    }
    const n = state.npcs.find(function (nn) { return nn.id === t.id; });
    return n ? { x: n.x, y: n.y } : null;
  }
  // [FN:allTokens]
  function allTokens() {
    const out = [];
    const list = players();
    list.forEach(function (p, i) {
      const pos = playerTokenPos(p.id, i, list.length);
      out.push({ kind: 'pj', id: p.id, x: pos.x, y: pos.y });
    });
    state.npcs.forEach(function (n) { out.push({ kind: 'npc', id: n.id, x: n.x, y: n.y }); });
    return out;
  }
  // [FN:tokenExists]
  function tokenExists(t) {
    if (!t) return false;
    if (t.kind === 'pj') return players().some(function (p) { return p.id === t.id; });
    return state.npcs.some(function (n) { return n.id === t.id; });
  }
  // [FN:hasSelection]
  function hasSelection() { return selection.length > 0 || selTokens.length > 0; }
  // [FN:snapshotSelection]
  function snapshotSelection() {
    return {
      strokes: selection.slice(),
      tokens: selTokens.map(function (t) { return { kind: t.kind, id: t.id }; })
    };
  }
  // [FN:applySelDrag]
  function applySelDrag(sd, dx, dy) {
    sd.indices.forEach(function (i) {
      if (sd.origs[i]) moveStrokeTo(i, sd.origs[i], dx, dy);
    });
    sd.tokens.forEach(function (t) {
      if (t.kind === 'pj') {
        state.tokens[t.id] = { x: round1(t.x + dx), y: round1(t.y + dy) };
      } else {
        const n = state.npcs.find(function (nn) { return nn.id === t.id; });
        if (n) { n.x = round1(t.x + dx); n.y = round1(t.y + dy); }
      }
    });
  }
  // [FN:restoreSelDrag]
  function restoreSelDrag(sd) {
    sd.indices.forEach(function (i) {
      if (sd.origs[i] && state.strokes[i]) state.strokes[i] = JSON.parse(JSON.stringify(sd.origs[i]));
    });
    sd.tokens.forEach(function (t) {
      if (t.kind === 'pj') {
        if (t.had) state.tokens[t.id] = { x: t.x, y: t.y };
        else delete state.tokens[t.id];
      } else {
        const n = state.npcs.find(function (nn) { return nn.id === t.id; });
        if (n) { n.x = t.x; n.y = t.y; }
      }
    });
  }
  // [FN:pointInPoly]
  function pointInPoly(px, py, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
      if (((yi > py) !== (yj > py)) && (px < (xj - xi) * (py - yi) / (yj - yi) + xi)) inside = !inside;
    }
    return inside;
  }
  // [FN:segHitsPoly]
  function segHitsPoly(a, b, poly) {
    if (pointInPoly(a[0], a[1], poly) || pointInPoly(b[0], b[1], poly)) return true;
    for (let i = 0; i < poly.length; i++) {
      const c = poly[i], d = poly[(i + 1) % poly.length];
      if (segsIntersect(a, b, c, d)) return true;
    }
    return false;
  }
  // [FN:strokeInLasso]
  function strokeInLasso(s, poly) {
    if (!poly || poly.length < 3) return false;
    if (s.k === 'line') {
      const pts = s.pts;
      if (pts.length === 1) {
        const p = w2s(pts[0][0], pts[0][1]);
        return pointInPoly(p[0], p[1], poly);
      }
      for (let j = 0; j < pts.length - 1; j++) {
        const a = w2s(pts[j][0], pts[j][1]);
        const b = w2s(pts[j + 1][0], pts[j + 1][1]);
        if (segHitsPoly(a, b, poly)) return true;
      }
      return false;
    }
    if (s.k === 'rect') {
      const edges = rectEdgesScreen(s);
      for (let j = 0; j < 4; j++) if (segHitsPoly(edges[j][0], edges[j][1], poly)) return true;
      return false;
    }
    if (s.k === 'text') {
      const b = textBoxScreen(s);
      const corners = [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]];
      for (let i = 0; i < 4; i++) if (segHitsPoly(corners[i], corners[(i + 1) % 4], poly)) return true;
      return pointInPoly(poly[0][0], poly[0][1], corners);
    }
    if (s.k === 'fog') {
      const b = strokeBox(s);
      if (pointInPoly(b.x + b.w / 2, b.y + b.h / 2, poly)) return true;
      const corners = [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]];
      for (let i = 0; i < 4; i++) if (segHitsPoly(corners[i], corners[(i + 1) % 4], poly)) return true;
      return pointInPoly(poly[0][0], poly[0][1], corners);
    }
    return false;
  }
  // [FN:tokenInLasso]
  function tokenInLasso(t, poly) {
    if (!poly || poly.length < 3) return false;
    const sp = w2s(t.x, t.y);
    if (pointInPoly(sp[0], sp[1], poly)) return true;
    for (let i = 0; i < poly.length; i++) {
      const c = poly[i], d = poly[(i + 1) % poly.length];
      if (distToSeg(sp[0], sp[1], c[0], c[1], d[0], d[1]) <= TOKEN_R + 3) return true;
    }
    return false;
  }
  // [FN:updateSelTools]
  function updateSelTools() {
    const bar = document.getElementById('mapSelTools');
    if (!bar) return;
    if (!hasSelection() || tool !== 'select' || !isMaster() || !visible) { bar.hidden = true; return; }
    const b = selectionBoundsScreen();
    if (!b) { bar.hidden = true; return; }
    bar.hidden = false;
    const bw = bar.offsetWidth || 104, bh = bar.offsetHeight || 30;
    let left = b.x - 8;
    let top = b.y - bh - 14;
    if (top < 4) top = Math.min(viewH - bh - 4, b.y + b.h + 14);
    left = Math.max(4, Math.min(viewW - bw - 4, left));
    top = Math.max(4, Math.min(viewH - bh - 4, top));
    bar.style.left = Math.round(left) + 'px';
    bar.style.top = Math.round(top) + 'px';
  }
  // [FN:updateSelectionUI]
  function updateSelectionUI() {
    const mb = document.getElementById('mapSelMove');
    if (mb) {
      mb.classList.toggle('on', moveArmed);
      mb.setAttribute('aria-pressed', moveArmed ? 'true' : 'false');
    }
    updateHistoryUI();
    updateSelTools();
    if (canvas && tool === 'select' && isMaster()) canvas.style.cursor = moveArmed ? 'move' : 'crosshair';
  }
  // [FN:addToSelection]
  function addToSelection(indices, tokens) {
    const curS = {};
    selection.forEach(function (i) { curS[i] = true; });
    let added = false;
    (indices || []).forEach(function (i) {
      if (i >= 0 && i < state.strokes.length && !curS[i]) { curS[i] = true; added = true; }
    });
    const nextTokens = selTokens.slice();
    (tokens || []).forEach(function (t) {
      if (!t || !tokenExists(t)) return;
      if (nextTokens.some(function (x) { return x.kind === t.kind && x.id === t.id; })) return;
      nextTokens.push({ kind: t.kind, id: t.id });
      added = true;
    });
    if (!added) return false;
    selUndo.push(snapshotSelection());
    if (selUndo.length > 30) selUndo.shift();
    selection = Object.keys(curS).map(Number).sort(function (a, b) { return a - b; });
    selTokens = nextTokens;
    moveArmed = false;
    updateSelectionUI();
    requestDraw();
    return true;
  }
  // [FN:clearSelectionState]
  function clearSelectionState(resetHistory) {
    selection = [];
    selTokens = [];
    moveArmed = false;
    lassoDraft = null;
    selDrag = null;
    if (resetHistory) selUndo = [];
    updateSelectionUI();
    requestDraw();
  }
  /* ferramenta Desfog: recorta (revela) o fog dentro do retângulo desenhado */
  // [FN:applyUnfog]
  function applyUnfog(cut) {
    if (!isMaster() || !cut) return;
    const cx1 = cut.x, cy1 = cut.y, cx2 = cut.x + cut.w, cy2 = cut.y + cut.h;
    const out = [];
    let changed = false;
    state.strokes.forEach(function (s) {
      if (s.k !== 'fog') { out.push(s); return; }
      const x1 = s.x, y1 = s.y, x2 = s.x + s.w, y2 = s.y + s.h;
      const ix1 = Math.max(x1, cx1), iy1 = Math.max(y1, cy1);
      const ix2 = Math.min(x2, cx2), iy2 = Math.min(y2, cy2);
      if (ix2 - ix1 < 0.5 || iy2 - iy1 < 0.5) { out.push(s); return; }
      changed = true;
      if (ix1 - x1 >= 1) out.push({ k: 'fog', x: round1(x1), y: round1(y1), w: round1(ix1 - x1), h: round1(y2 - y1) });
      if (x2 - ix2 >= 1) out.push({ k: 'fog', x: round1(ix2), y: round1(y1), w: round1(x2 - ix2), h: round1(y2 - y1) });
      if (iy1 - y1 >= 1) out.push({ k: 'fog', x: round1(ix1), y: round1(y1), w: round1(ix2 - ix1), h: round1(iy1 - y1) });
      if (y2 - iy2 >= 1) out.push({ k: 'fog', x: round1(ix1), y: round1(iy2), w: round1(ix2 - ix1), h: round1(y2 - iy2) });
    });
    if (!changed) {
      try { toast('Nenhuma área escondida aí.', ''); } catch (e) {}
      return;
    }
    if (out.length > MAX_STROKES) {
      try { toast('Limite do mapa atingido — apague alguns traços.', 'warn'); } catch (e) {}
      return;
    }
    pushUndo(serialize(state));
    state.strokes = out;
    selection = []; selTokens = []; selUndo = []; moveArmed = false; lassoDraft = null; selDrag = null;
    draw(); updateSelectionUI();
    saveMap();
  }
  /* botão Apagar tudo: limpa desenhos, NPCs e devolve os tokens ao centro */
  // [FN:clearAllMap]
  function clearAllMap() {
    if (!isMaster()) return;
    if (!state.strokes.length && !state.npcs.length && !Object.keys(state.tokens).length) {
      try { toast('O mapa já está vazio.', ''); } catch (e) {}
      return;
    }
    if (!window.confirm('Apagar tudo do mapa? Desenhos, textos, áreas escondidas e NPCs somem e os tokens voltam ao centro.')) return;
    pushUndo(serialize(state));
    state = { tokens: {}, npcs: [], strokes: [] };
    selection = []; selTokens = []; selUndo = []; moveArmed = false; lassoDraft = null; selDrag = null;
    eraser = null; ruler = null; lineDraft = null; rectDraft = null; draft = null;
    renderNpcList(); renderNpcExisting();
    updateSelectionUI();
    draw();
    saveMap();
    try { toast('Mapa apagado.', ''); } catch (e) {}
  }
  /* marca tudo que a linha da borracha (a-b) toca, acumulando no eraser */
  // [FN:eraseTouchSeg]
  function eraseTouchSeg(a, b) {
    if (!eraser) return;
    const R = ERASE_R;
    for (let i = 0; i < state.strokes.length; i++) {
      const s = state.strokes[i];
      let h = eraser.hits[i];
      if (s.k === 'line') {
        const pts = s.pts, n = pts.length;
        if (n === 1) {
          if (h && h.dot) continue;
          const p = w2s(pts[0][0], pts[0][1]);
          if (distToSeg(p[0], p[1], a[0], a[1], b[0], b[1]) <= R) {
            if (!h) h = eraser.hits[i] = { seg: [] };
            h.dot = true;
          }
        } else {
          for (let j = 0; j < n - 1; j++) {
            if (h && h.seg && h.seg[j]) continue;
            const p = w2s(pts[j][0], pts[j][1]);
            const q = w2s(pts[j + 1][0], pts[j + 1][1]);
            if (segSegDist(a, b, p, q) <= R) {
              if (!h) h = eraser.hits[i] = { seg: [] };
              h.seg[j] = true;
            }
          }
        }
      } else if (s.k === 'rect') {
        if (h && h.edges && h.edges[0] && h.edges[1] && h.edges[2] && h.edges[3]) continue;
        const edges = rectEdgesScreen(s);
        for (let j = 0; j < 4; j++) {
          if (h && h.edges && h.edges[j]) continue;
          if (segSegDist(a, b, edges[j][0], edges[j][1]) <= R) {
            if (!h) h = eraser.hits[i] = { edges: [] };
            h.edges[j] = true;
          }
        }
      } else if (s.k === 'text') {
        if (h === true) continue;
        if (segRectDist(a, b, textBoxScreen(s)) <= R) eraser.hits[i] = true;
      } else if (s.k === 'fog') {
        if (h === true) continue;
        if (segRectDist(a, b, strokeBox(s)) <= R) eraser.hits[i] = true;
      }
    }
  }
  /* aplica a borracha: retângulo perde só os lados marcados (vira linhas);
     linha orgânica perde só os trechos marcados (vira pedaços); texto some inteiro */
  // [FN:applyErase]
  function applyErase(hits) {
    const out = [];
    state.strokes.forEach(function (s, i) {
      const h = hits[i];
      if (!h) { out.push(s); return; }
      if (s.k === 'text' || s.k === 'fog') return;
      const lw = s.lw || LINE_W;
      if (s.k === 'rect') {
        const e = h.edges || [];
        if (e[0] && e[1] && e[2] && e[3]) return;
        const x1 = Math.min(s.x, s.x + s.w), x2 = Math.max(s.x, s.x + s.w);
        const y1 = Math.min(s.y, s.y + s.h), y2 = Math.max(s.y, s.y + s.h);
        const sides = [
          [[x1, y1], [x2, y1]], [[x2, y1], [x2, y2]], [[x2, y2], [x1, y2]], [[x1, y2], [x1, y1]]
        ];
        for (let j = 0; j < 4; j++) {
          if (e[j]) continue;
          out.push({ k: 'line', c: INK, lw: lw, pts: [[round1(sides[j][0][0]), round1(sides[j][0][1])], [round1(sides[j][1][0]), round1(sides[j][1][1])]] });
        }
        return;
      }
      if (s.k === 'line') {
        const pts = s.pts, n = pts.length;
        if (n === 1) { if (!h.dot) out.push(s); return; }
        const seg = h.seg || [];
        let runStart = -1;
        for (let j = 0; j < n - 1; j++) {
          if (!seg[j]) { if (runStart < 0) runStart = j; }
          else if (runStart >= 0) {
            out.push({ k: 'line', c: INK, lw: lw, pts: pts.slice(runStart, j + 1) });
            runStart = -1;
          }
        }
        if (runStart >= 0) out.push({ k: 'line', c: INK, lw: lw, pts: pts.slice(runStart, n) });
      }
    });
    if (out.length > MAX_STROKES) return false;
    state.strokes = out;
    return true;
  }

  // [SEC:MAP:HISTORY]
  /* ---------------- Desfazer / refazer / salvar ---------------- */
  // [FN:updateHistoryUI]
  function updateHistoryUI() {
    const u = document.getElementById('mapUndo'), r = document.getElementById('mapRedo');
    if (u) u.disabled = !undoStack.length && !hasSelection();
    if (r) r.disabled = !redoStack.length;
  }
  // [FN:pushUndo]
  function pushUndo(snap) {
    undoStack.push(snap);
    if (undoStack.length > 25) undoStack.shift();
    redoStack.length = 0;
    updateHistoryUI();
  }
  // [FN:undoMap]
  function undoMap() {
    if (!isMaster()) return;
    /* com seleção ativa, Desfazer remove a última seleção (passo a passo) */
    if (hasSelection() || selUndo.length) {
      const prev = selUndo.length ? selUndo.pop() : { strokes: [], tokens: [] };
      selection = (prev.strokes || []).filter(function (i) { return i >= 0 && i < state.strokes.length; });
      selTokens = (prev.tokens || []).filter(tokenExists);
      if (!hasSelection()) moveArmed = false;
      lassoDraft = null;
      updateSelectionUI();
      requestDraw();
      return;
    }
    if (!undoStack.length) return;
    const prev = undoStack.pop();
    redoStack.push(serialize(state));
    if (redoStack.length > 25) redoStack.shift();
    try { state = cleanState(JSON.parse(prev)); } catch (e) {}
    eraser = null; selection = []; selTokens = []; selUndo = []; moveArmed = false; lassoDraft = null; selDrag = null;
    draw(); updateSelectionUI();
    saveMap();
  }
  // [FN:redoMap]
  function redoMap() {
    if (!isMaster() || !redoStack.length) return;
    const next = redoStack.pop();
    undoStack.push(serialize(state));
    if (undoStack.length > 25) undoStack.shift();
    try { state = cleanState(JSON.parse(next)); } catch (e) {}
    eraser = null; selection = []; selTokens = []; selUndo = []; moveArmed = false; lassoDraft = null; selDrag = null;
    draw(); updateSelectionUI();
    saveMap();
  }
  // [FN:queueSave]
  function queueSave(payload) {
    if (saving) { pendingPayload = payload; return; }
    saving = true;
    dbPut('/public/map', payload).catch(function (err) {
      console.error(err);
      try { toast('Não consegui salvar o mapa.', 'warn'); } catch (e) {}
    }).then(function () {
      saving = false;
      if (pendingPayload) { const p = pendingPayload; pendingPayload = null; queueSave(p); }
    });
  }
  // [FN:saveMap]
  function saveMap() {
    const canSave = isMaster() || !!(typeof session !== 'undefined' && session && session.id);
    if (!canSave) return;
    const data = serialize(state);
    if (data.length > MAX_CHARS || state.strokes.length > MAX_STROKES) {
      try { toast('Limite do mapa atingido — apague alguns traços.', 'warn'); } catch (e) {}
      return;
    }
    const at = Math.max(Date.now(), stateAt + 1);
    stateAt = at;
    queueSave({ v: 1, at: at, data: data });
  }
  // [FN:fitsLimit]
  function fitsLimit(candidate) {
    const data = serialize(candidate);
    return data.length <= MAX_CHARS && candidate.strokes.length <= MAX_STROKES && candidate.npcs.length <= MAX_NPCS;
  }
  // [FN:addStroke]
  function addStroke(stroke) {
    const candidate = { tokens: state.tokens, npcs: state.npcs, strokes: state.strokes.concat([stroke]) };
    if (!fitsLimit(candidate)) {
      try { toast('Limite do mapa atingido — apague alguns traços.', 'warn'); } catch (e) {}
      return false;
    }
    pushUndo(serialize(state));
    state.strokes.push(stroke);
    draw();
    saveMap();
    return true;
  }

  // [SEC:MAP:SYNC]
  /* ---------------- Sincronização ---------------- */
  // [FN:applyRemoteColors]
  function applyRemoteColors(src) {
    if (!src || typeof src !== 'object') return false;
    const map = {};
    Object.keys(src).forEach(function (id) {
      const col = hexOf(src[id] && src[id].color);
      if (col) map[id] = { color: col, at: (src[id] && src[id].at) || 0 };
    });
    let sig = '';
    try { sig = JSON.stringify(map); } catch (e) {}
    if (sig && sig !== rollColorSig) {
      try {
        rollColors = map;
        rollColorSig = sig;
        if (typeof renderRollPool === 'function') renderRollPool(false);
      } catch (e) {}
      return true;
    }
    return false;
  }
  // [FN:pollMap]
  async function pollMap(force) {
    if (polling || !visible) return;
    polling = true;
    let changed = false;
    try {
      const [rr, cc] = await Promise.allSettled([dbGet('/public/map'), dbGet('/public/rollColors')]);
      if (cc.status === 'fulfilled' && applyRemoteColors(cc.value)) changed = true;
      if (rr.status === 'fulfilled') {
        const v = rr.value;
        if (v && typeof v === 'object') {
          const at = Number(v.at) || 0;
          if (at > stateAt && !saving && !pendingPayload && !gesture && !npcModalOpen()) {
            const parsed = parseData(v.data);
            if (parsed) {
              state = parsed;
              stateAt = Math.max(stateAt, at);
              loaded = true;
              eraser = null; selection = []; selTokens = []; selUndo = []; moveArmed = false; lassoDraft = null; selDrag = null;
              undoStack.length = 0;
              redoStack.length = 0;
              updateHistoryUI();
              renderNpcList();
              renderNpcExisting();
              changed = true;
            }
          }
        } else if (force && !loaded) {
          loaded = true;
        }
      }
    } catch (e) { /* rede oscilou: tenta no próximo ciclo */ }
    polling = false;
    if (changed) requestDraw();
  }
  // [FN:startPoll]
  function startPoll() {
    stopPoll();
    pollTimer = setInterval(function () {
      if (document.visibilityState !== 'hidden' && visible) pollMap(false);
    }, POLL_MS);
  }
  // [FN:stopPoll]
  function stopPoll() {
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  }
  // [FN:applyRemoteCam]
  function applyRemoteCam(v) {
    if (!v || !isFinite(v.x) || !isFinite(v.y) || !isFinite(v.z)) return false;
    const nx = Number(v.x), ny = Number(v.y), nz = clamp(Number(v.z), MIN_Z, MAX_Z);
    if (!isFinite(nx) || !isFinite(ny)) return false;
    if (isMaster()) {
      if (Math.abs(cam.x - nx) < 0.01 && Math.abs(cam.y - ny) < 0.01 && Math.abs(cam.z - nz) < 0.0005) return false;
      cam.x = nx; cam.y = ny; cam.z = nz;
      return true;
    }
    camTarget = { x: nx, y: ny, z: nz };
    startFollowAnim();
    return true;
  }
  // [FN:startFollowAnim]
  function startFollowAnim() {
    if (followRaf) return;
    followLastT = 0;
    followRaf = requestAnimationFrame(followStep);
  }
  // [FN:stopFollowAnim]
  function stopFollowAnim() {
    if (followRaf) { cancelAnimationFrame(followRaf); followRaf = 0; }
    followLastT = 0;
  }
  // [FN:followStep]
  function followStep(ts) {
    followRaf = 0;
    if (!camTarget || isMaster() || !followMode) { stopFollowAnim(); return; }
    const t = ts || performance.now();
    const dt = followLastT ? Math.min(0.05, Math.max(0.001, (t - followLastT) / 1000)) : 0.016;
    followLastT = t;
    const k = 1 - Math.exp(-dt * 28);
    cam.x += (camTarget.x - cam.x) * k;
    cam.y += (camTarget.y - cam.y) * k;
    cam.z += (camTarget.z - cam.z) * k;
    const done = Math.abs(camTarget.x - cam.x) < 0.12 && Math.abs(camTarget.y - cam.y) < 0.12 && Math.abs(camTarget.z - cam.z) < 0.0012;
    if (done) { cam.x = camTarget.x; cam.y = camTarget.y; cam.z = camTarget.z; }
    requestDraw();
    if (!done) followRaf = requestAnimationFrame(followStep);
    else followLastT = 0;
  }
  // [FN:viewPayload]
  function viewPayload() {
    return {
      follow: !!followMode,
      x: Math.round(cam.x * 10) / 10,
      y: Math.round(cam.y * 10) / 10,
      z: Math.round(cam.z * 1000) / 1000,
      at: Date.now()
    };
  }
  // [FN:sendViewPayload]
  function sendViewPayload(payload) {
    viewInflight++;
    dbPut(VIEW_PATH, payload).catch(function () {}).then(function () {
      viewInflight = Math.max(0, viewInflight - 1);
      /* quando os envios concorrentes terminam, manda o estado final atual uma vez
         para garantir que o servidor não fique com uma pose antiga fora de ordem */
      if (viewInflight === 0 && viewNeedFinal && isMaster() && initialized) {
        viewNeedFinal = false;
        const p = followMode ? viewPayload() : { follow: false, at: Date.now() };
        viewInflight++;
        dbPut(VIEW_PATH, p).catch(function () {}).then(function () { viewInflight = Math.max(0, viewInflight - 1); });
      }
    });
  }
  // [FN:publishViewNow]
  function publishViewNow(force) {
    if (!isMaster() || !initialized) return;
    if (viewPubTimer) { clearTimeout(viewPubTimer); viewPubTimer = null; }
    const payload = followMode ? viewPayload() : { follow: false, at: Date.now() };
    const sig = followMode ? JSON.stringify([true, payload.x, payload.y, payload.z]) : 'off';
    if (!force && sig === viewSig) return;
    viewSig = sig;
    if (viewInflight > 0) viewNeedFinal = true;
    if (!force && viewInflight >= 4) return; // limite de envios simultâneos; o settle manda o mais novo
    sendViewPayload(payload);
  }
  // [FN:scheduleViewPublish]
  function scheduleViewPublish() {
    if (!isMaster() || !followMode || !visible || viewPubTimer) return;
    viewPubTimer = setTimeout(function () { viewPubTimer = null; publishViewNow(false); }, VIEW_PUB_MS);
  }
  // [FN:applyViewState]
  function applyViewState(v) {
    const ok = v && typeof v === 'object' && typeof v.follow === 'boolean';
    const camOk = ok && v.follow === true && isFinite(v.x) && isFinite(v.y) && isFinite(v.z);
    if (isMaster()) {
      if (viewInit) return;
      viewInit = true;
      if (camOk) {
        followMode = true;
        applyRemoteCam(v);
        const p = viewPayload();
        viewSig = JSON.stringify([true, p.x, p.y, p.z]);
      }
      updateFollowUI();
      if (followMode) publishViewNow(true);
      requestDraw();
      return;
    }
    if (camOk) {
      const at = Number(v.at) || 0;
      if (at && viewLastAt && at < viewLastAt) return; // evento atrasado (fora de ordem)
      viewLastAt = at || viewLastAt;
      const was = followMode;
      followMode = true;
      if (!was) { cancelGesture(); pointers.clear(); updateToolUI(); }
      applyRemoteCam(v);
    } else if (followMode) {
      followMode = false;
      camTarget = null;
      viewLastAt = 0;
      stopFollowAnim();
      updateToolUI();
      requestDraw();
    }
  }
  // [FN:handleViewEvent]
  function handleViewEvent(raw) {
    let m;
    try { m = JSON.parse(raw); } catch (e) { return; }
    if (!m) return;
    if (m.path === '/') applyViewState(m.data);
    else if (typeof m.path === 'string' && m.path.charAt(0) === '/') pollView();
  }
  // [FN:pollView]
  async function pollView() {
    if (viewPolling || !visible) return;
    viewPolling = true;
    try {
      const v = await dbGet(VIEW_PATH);
      if (!visible) { viewPolling = false; return; }
      applyViewState(v);
    } catch (e) { /* rede oscilou: tenta no próximo ciclo */ }
    viewPolling = false;
  }
  // [FN:startViewFallback]
  function startViewFallback() {
    if (viewFallbackTimer) return;
    viewFallbackTimer = setInterval(function () {
      if (document.visibilityState !== 'hidden' && visible) pollView();
    }, VIEW_POLL_MS);
  }
  // [FN:stopViewFallback]
  function stopViewFallback() {
    if (viewFallbackTimer) { clearInterval(viewFallbackTimer); viewFallbackTimer = null; }
  }
  // [FN:startViewStream]
  function startViewStream() {
    stopViewStream();
    pollView();
    if (typeof EventSource === 'function' && typeof DB_URL === 'string') {
      try {
        viewES = new EventSource(DB_URL + VIEW_PATH + '.json');
        viewES.addEventListener('put', function (e) { handleViewEvent(e.data); });
        viewES.addEventListener('patch', function (e) { handleViewEvent(e.data); });
        viewES.onopen = function () { stopViewFallback(); };
        viewES.onerror = function () { startViewFallback(); };
      } catch (e) { startViewFallback(); }
    } else {
      startViewFallback();
    }
  }
  // [FN:stopViewStream]
  function stopViewStream() {
    stopViewFallback();
    if (viewES) { try { viewES.close(); } catch (e) {} viewES = null; }
  }
  // [FN:updateFollowUI]
  function updateFollowUI() {
    const b = document.getElementById('mapFollowBtn');
    if (!b) return;
    b.classList.toggle('on', !!followMode);
    b.setAttribute('aria-checked', followMode ? 'true' : 'false');
  }
  // [FN:toggleFollowMode]
  function toggleFollowMode() {
    if (!isMaster()) return;
    followMode = !followMode;
    if (!followMode) { camTarget = null; stopFollowAnim(); }
    updateFollowUI();
    publishViewNow(true);
    try { toast(followMode ? 'Câmera sincronizada.' : 'Câmera livre.', ''); } catch (e) {}
    requestDraw();
  }

  // [SEC:MAP:TOOLS]
  /* ---------------- Ferramentas / UI ---------------- */
  // [FN:closeMapMenu]
  function closeMapMenu() {
    const menu = document.getElementById('mapMenu');
    const btn = document.getElementById('mapMoreBtn');
    if (menu) menu.hidden = true;
    if (btn) { btn.classList.remove('on'); btn.setAttribute('aria-expanded', 'false'); }
  }
  // [FN:toggleMapMenu]
  function toggleMapMenu() {
    const menu = document.getElementById('mapMenu');
    const btn = document.getElementById('mapMoreBtn');
    if (!menu) return;
    const open = menu.hidden;
    menu.hidden = !open;
    if (btn) { btn.classList.toggle('on', open); btn.setAttribute('aria-expanded', open ? 'true' : 'false'); }
  }
  // [FN:canUseTool]
  function canUseTool(t) {
    if (t === 'move' || t === 'ruler') return true;
    if (!isMaster()) return false;
    return ['draw', 'line', 'rect', 'text', 'erase', 'select', 'fog', 'unfog'].indexOf(t) >= 0;
  }
  // [FN:updateToolUI]
  function updateToolUI() {
    const m = isMaster();
    const bar = document.getElementById('mapBar');
    if (!bar) return;
    Array.prototype.forEach.call(bar.querySelectorAll('[data-map-master]'), function (b) { b.hidden = !m; });
    if (!canUseTool(tool)) { tool = 'move'; eraser = null; }
    Array.prototype.forEach.call(bar.querySelectorAll('[data-map-tool]'), function (b) {
      const on = b.dataset.mapTool === tool;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    Array.prototype.forEach.call(bar.querySelectorAll('[data-map-width]'), function (b) {
      const on = Number(b.dataset.mapWidth) === lineW;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    const thick = document.getElementById('mapThick');
    if (thick) thick.hidden = !(m && (tool === 'draw' || tool === 'line' || tool === 'rect'));
    updateHistoryUI();
    if (canvas) {
      canvas.style.cursor = spaceHeld ? 'grab'
        : (!m && followMode) ? 'default'
        : tool === 'move' ? 'grab'
        : tool === 'erase' ? 'cell'
        : tool === 'select' ? (moveArmed ? 'move' : 'crosshair')
        : 'crosshair';
    }
    updateSelTools();
  }
  // [FN:setTool]
  function setTool(t) {
    if (!canUseTool(t)) return;
    closeMapMenu();
    tool = t;
    eraser = null; lineDraft = null; ruler = null;
    selection = []; selTokens = []; selUndo = []; moveArmed = false; lassoDraft = null; selDrag = null;
    updateToolUI();
    requestDraw();
  }
  // [FN:setLineWidth]
  function setLineWidth(w) {
    if (!isMaster()) return;
    const n = cleanLw(w);
    lineW = n;
    updateToolUI();
  }
  // [FN:centerMap]
  function centerMap() {
    if (!isMaster() && followMode) return;
    cam.x = 0; cam.y = 0;
    requestDraw();
  }
  /* baixa um JSON com tudo o que está desenhado no mapa */
  // [FN:saveScene]
  function saveScene() {
    if (!isMaster()) return;
    try {
      const list = players();
      const pjs = list.map(function (p, i) {
        const pos = playerTokenPos(p.id, i, list.length);
        return { id: p.id, nome: p.name, inicial: initialOf(p.name), cor: tokenColor(p.id, i), x: pos.x, y: pos.y };
      });
      const payload = {
        tipo: 'mapa-cena',
        versao: 1,
        salvoEm: new Date().toISOString(),
        grade: { quadrado: GRID, metrosPorQuadrado: 1 },
        pjs: pjs,
        tokens: state.tokens,
        npcs: state.npcs,
        strokes: state.strokes
      };
      const d = new Date();
      const pad = function (n) { return String(n).padStart(2, '0'); };
      const fname = 'mapa-cena-' + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' + pad(d.getHours()) + pad(d.getMinutes()) + '.json';
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      if (typeof download === 'function') download(fname, blob);
      else {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = fname;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
      }
      try { toast('Cena salva em JSON.', ''); } catch (e) {}
    } catch (e) {
      try { toast('Não consegui salvar a cena.', 'warn'); } catch (e2) {}
    }
  }
  /* reabre no mapa uma cena salva em JSON (substitui o mapa atual; dá para desfazer) */
  // [FN:importSceneText]
  function importSceneText(txt) {
    if (!isMaster()) return;
    let o;
    try { o = JSON.parse(txt); } catch (e) { o = null; }
    if (!o || typeof o !== 'object' || (!Array.isArray(o.strokes) && !Array.isArray(o.npcs) && !o.tokens && !Array.isArray(o.pjs))) {
      try { toast('Arquivo de cena inválido.', 'warn'); } catch (e) {}
      return;
    }
    const known = {};
    players().forEach(function (p) { known[p.id] = true; });
    const incoming = { tokens: {}, npcs: [], strokes: [] };
    if (o.tokens && typeof o.tokens === 'object') {
      Object.keys(o.tokens).forEach(function (id) {
        const t = o.tokens[id];
        if (known[id] && t && isFinite(t.x) && isFinite(t.y)) incoming.tokens[id] = { x: Number(t.x), y: Number(t.y) };
      });
    }
    if (Array.isArray(o.pjs)) {
      o.pjs.forEach(function (p) {
        if (p && typeof p.id === 'string' && known[p.id] && isFinite(p.x) && isFinite(p.y) && !incoming.tokens[p.id]) {
          incoming.tokens[p.id] = { x: Number(p.x), y: Number(p.y) };
        }
      });
    }
    if (Array.isArray(o.npcs)) incoming.npcs = o.npcs;
    if (Array.isArray(o.strokes)) incoming.strokes = o.strokes;
    const clean = cleanState(incoming);
    if (serialize(clean).length > MAX_CHARS) {
      try { toast('Cena grande demais para o mapa.', 'warn'); } catch (e) {}
      return;
    }
    pushUndo(serialize(state));
    state = clean;
    draft = null; lineDraft = null; rectDraft = null; tokenDrag = null; eraser = null; ruler = null;
    selection = []; selTokens = []; selUndo = []; moveArmed = false; lassoDraft = null; selDrag = null;
    renderNpcList(); renderNpcExisting();
    updateHistoryUI();
    draw();
    saveMap();
    try { toast('Cena importada.', ''); } catch (e) {}
  }
  // [FN:readSceneFile]
  function readSceneFile(file) {
    if (!file) return;
    if (typeof file.text === 'function') {
      file.text().then(importSceneText).catch(function () { try { toast('Não consegui ler o arquivo.', 'warn'); } catch (e) {} });
    } else {
      try {
        const fr = new FileReader();
        fr.onload = function () { importSceneText(String(fr.result || '')); };
        fr.onerror = function () { try { toast('Não consegui ler o arquivo.', 'warn'); } catch (e) {} };
        fr.readAsText(file);
      } catch (e) { try { toast('Não consegui ler o arquivo.', 'warn'); } catch (e2) {} }
    }
  }

  // [SEC:MAP:NPCS]
  /* ---------------- NPCs ---------------- */
  // [FN:npcModalOpen]
  function npcModalOpen() {
    const m = document.getElementById('mapNpcModal');
    return !!(m && !m.hidden);
  }
  // [FN:npcColorInput]
  function npcColorInput() { return document.getElementById('mapNpcColor'); }
  // [FN:updateNpcPreview]
  function updateNpcPreview() {
    const chip = document.getElementById('mapNpcPreview');
    if (!chip) return;
    const nameEl = document.getElementById('mapNpcName');
    const textEl = document.getElementById('mapNpcText');
    const colEl = npcColorInput();
    const label = ((textEl && textEl.value) || '').trim().slice(0, 6) || initialOf(nameEl ? nameEl.value : '');
    const color = hexOf(colEl && colEl.value) || NPC_PRESETS[0];
    chip.textContent = label;
    chip.style.background = color;
    chip.style.color = contrastOf(color);
    chip.style.fontSize = label.length <= 2 ? '16px' : label.length === 3 ? '12px' : label.length === 4 ? '10px' : '8.5px';
  }
  // [FN:paintNpcColor]
  function paintNpcColor(color) {
    const col = hexOf(color) || NPC_PRESETS[0];
    const inp = npcColorInput();
    if (inp && hexOf(inp.value) !== col) inp.value = col;
    const box = document.getElementById('mapNpcPresets');
    if (box) Array.prototype.forEach.call(box.querySelectorAll('.rc-swatch'), function (b) {
      b.classList.toggle('on', b.dataset.color === col);
    });
    updateNpcPreview();
  }
  // [FN:findFreeSpot]
  function findFreeSpot() {
    const occ = [];
    const list = players();
    list.forEach(function (p, i) { const pos = playerTokenPos(p.id, i, list.length); occ.push(pos); });
    state.npcs.forEach(function (n) { occ.push({ x: n.x, y: n.y }); });
    for (let r = 0; r <= 12; r++) {
      const cands = [];
      for (let dx = -r; dx <= r; dx++) {
        for (let dy = -r; dy <= r; dy++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const p = { x: GRID / 2 + dx * GRID * 2, y: GRID / 2 + dy * GRID * 2 };
          let free = true;
          for (let k = 0; k < occ.length; k++) {
            if (Math.hypot(occ[k].x - p.x, occ[k].y - p.y) < 48) { free = false; break; }
          }
          if (free) cands.push(p);
        }
      }
      if (cands.length) {
        cands.sort(function (a, b) { return Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y); });
        return cands[0];
      }
    }
    return { x: GRID / 2, y: GRID / 2 };
  }
  // [FN:renderNpcExisting]
  function renderNpcExisting() {
    const sel = document.getElementById('mapNpcExisting');
    if (!sel) return;
    const cur = sel.value;
    sel.innerHTML = '';
    const used = {};
    state.npcs.forEach(function (n) { used[n.id] = true; });
    const list = Object.entries(MP.npcs || {}).filter(function (e) {
      const id = e[0], n = e[1];
      return n && !n.deletedAt && n.name && !used[id];
    }).sort(function (a, b) { return String(a[1].name).localeCompare(String(b[1].name), 'pt-BR'); });
    const ph = document.createElement('option');
    ph.value = '';
    ph.textContent = list.length ? '— escolher —' : '— nenhum disponível —';
    sel.appendChild(ph);
    list.forEach(function (e) {
      const o = document.createElement('option');
      o.value = e[0]; o.textContent = e[1].name;
      sel.appendChild(o);
    });
    sel.disabled = !list.length;
    if (list.some(function (e) { return e[0] === cur; })) sel.value = cur; else sel.value = '';
  }
  // [FN:renderNpcList]
  function renderNpcList() {
    const box = document.getElementById('mapNpcList');
    if (!box) return;
    box.innerHTML = '';
    const pencil = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19.5 8.5a2.1 2.1 0 0 0-3-3L5 17v3z"></path><path d="M14.5 7.5l2 2"></path></svg>';
    const trash = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"></path><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"></path><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path><path d="M10 11v6M14 11v6"></path></svg>';
    state.npcs.forEach(function (n) {
      const row = document.createElement('div'); row.className = 'map-npc-row'; row.dataset.npcId = n.id;
      const chip = document.createElement('span'); chip.className = 'map-npc-mini';
      chip.textContent = n.text; chip.style.background = n.color; chip.style.color = contrastOf(n.color);
      const meta = document.createElement('div'); meta.className = 'map-npc-meta';
      const b = document.createElement('b'); b.textContent = n.name;
      const sm = document.createElement('small'); sm.textContent = n.text;
      meta.append(b, sm);
      const ed = document.createElement('button'); ed.type = 'button'; ed.className = 'map-npc-btn'; ed.dataset.npcEdit = n.id;
      ed.title = 'Editar NPC'; ed.setAttribute('aria-label', 'Editar NPC ' + n.name); ed.innerHTML = pencil;
      const del = document.createElement('button'); del.type = 'button'; del.className = 'map-npc-btn'; del.dataset.npcDel = n.id;
      del.title = 'Remover do mapa'; del.setAttribute('aria-label', 'Remover NPC ' + n.name + ' do mapa'); del.innerHTML = trash;
      row.append(chip, meta, ed, del);
      box.appendChild(row);
    });
  }
  // [FN:resetNpcForm]
  function resetNpcForm() {
    npcEditId = null;
    npcSourceId = '';
    const nameEl = document.getElementById('mapNpcName'), textEl = document.getElementById('mapNpcText'), sel = document.getElementById('mapNpcExisting');
    if (nameEl) { nameEl.value = ''; nameEl.readOnly = false; }
    if (textEl) textEl.value = '';
    if (sel) { sel.disabled = !sel.querySelector('option[value]:not([value=""])'); sel.value = ''; }
    const def = NPC_PRESETS[state.npcs.length % NPC_PRESETS.length];
    paintNpcColor(def);
    const btn = document.getElementById('mapNpcSave'); if (btn) btn.textContent = 'Adicionar ao mapa';
    const cancel = document.getElementById('mapNpcCancelEdit'); if (cancel) cancel.hidden = true;
  }
  // [FN:editNpc]
  function editNpc(id) {
    const n = state.npcs.find(function (x) { return x.id === id; });
    if (!n) return;
    npcEditId = id; npcSourceId = '';
    const sel = document.getElementById('mapNpcExisting'); if (sel) sel.value = '';
    const nameEl = document.getElementById('mapNpcName'), textEl = document.getElementById('mapNpcText');
    if (nameEl) { nameEl.value = n.name; nameEl.readOnly = false; }
    if (textEl) textEl.value = n.text;
    paintNpcColor(n.color);
    const btn = document.getElementById('mapNpcSave'); if (btn) btn.textContent = 'Salvar alterações';
    const cancel = document.getElementById('mapNpcCancelEdit'); if (cancel) cancel.hidden = false;
    const modal = document.getElementById('mapNpcModal');
    if (modal) modal.scrollTop = 0;
  }
  // [FN:removeNpc]
  function removeNpc(id) {
    if (!isMaster()) return;
    const idx = state.npcs.findIndex(function (x) { return x.id === id; });
    if (idx < 0) return;
    pushUndo(serialize(state));
    state.npcs.splice(idx, 1);
    if (npcEditId === id) resetNpcForm();
    renderNpcList(); renderNpcExisting();
    draw(); saveMap();
  }
  // [FN:saveNpcFromForm]
  function saveNpcFromForm() {
    if (!isMaster()) return;
    const nameEl = document.getElementById('mapNpcName'), textEl = document.getElementById('mapNpcText'), colEl = npcColorInput();
    const name = ((nameEl && nameEl.value) || '').trim().slice(0, 40);
    if (!name) {
      try { toast('Informe o nome do NPC.', 'warn'); } catch (e) {}
      if (nameEl) nameEl.focus();
      return;
    }
    const textRaw = ((textEl && textEl.value) || '').trim().slice(0, 6);
    const text = textRaw || initialOf(name);
    const color = hexOf(colEl && colEl.value) || NPC_PRESETS[0];
    const snap = serialize(state);
    if (npcEditId) {
      const n = state.npcs.find(function (x) { return x.id === npcEditId; });
      if (!n) { resetNpcForm(); return; }
      if (n.name === name && n.text === text && n.color === color) { resetNpcForm(); return; }
      pushUndo(snap);
      n.name = name; n.text = text; n.color = color;
    } else {
      let id = '';
      if (npcSourceId) {
        if (state.npcs.some(function (x) { return x.id === npcSourceId; })) {
          try { toast('Este NPC já está no mapa.', 'warn'); } catch (e) {}
          resetNpcForm(); return;
        }
        id = npcSourceId;
      } else {
        do { id = 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
        while (state.npcs.some(function (x) { return x.id === id; }));
      }
      const pos = findFreeSpot();
      const cand = { tokens: state.tokens, npcs: state.npcs.concat([{ id: id, name: name, text: text, color: color, x: round1(pos.x), y: round1(pos.y) }]), strokes: state.strokes };
      if (!fitsLimit(cand)) {
        try { toast('Limite do mapa atingido.', 'warn'); } catch (e) {}
        return;
      }
      pushUndo(snap);
      state.npcs.push(cand.npcs[cand.npcs.length - 1]);
    }
    renderNpcExisting(); renderNpcList(); resetNpcForm();
    draw(); saveMap();
  }
  // [FN:openNpcModal]
  function openNpcModal() {
    if (!isMaster()) return;
    const modal = document.getElementById('mapNpcModal');
    if (!modal) return;
    if (!npcModalReady) initNpcModal();
    renderNpcExisting(); resetNpcForm(); renderNpcList();
    openModal(modal);
  }
  // [FN:initNpcModal]
  function initNpcModal() {
    if (npcModalReady) return;
    const modal = document.getElementById('mapNpcModal');
    if (!modal) return;
    npcModalReady = true;
    const closeBtn = document.getElementById('mapNpcClose');
    if (closeBtn) closeBtn.addEventListener('click', function () { modal.hidden = true; });
    modal.addEventListener('click', function (e) { if (e.target === modal) modal.hidden = true; });
    const presets = document.getElementById('mapNpcPresets');
    if (presets) {
      NPC_PRESETS.forEach(function (c) {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'rc-swatch'; b.dataset.color = c; b.style.background = c;
        b.setAttribute('aria-label', 'Cor ' + c); b.title = 'Cor ' + c;
        b.addEventListener('click', function () { paintNpcColor(c); });
        presets.appendChild(b);
      });
    }
    const colInp = npcColorInput();
    if (colInp) colInp.addEventListener('input', function () { paintNpcColor(colInp.value); });
    ['mapNpcName', 'mapNpcText'].forEach(function (id) {
      const el = document.getElementById(id);
      if (el) el.addEventListener('input', updateNpcPreview);
    });
    const sel = document.getElementById('mapNpcExisting');
    if (sel) sel.addEventListener('change', function () {
      const id = sel.value;
      const nameEl = document.getElementById('mapNpcName'), textEl = document.getElementById('mapNpcText');
      if (!id) { npcSourceId = ''; if (nameEl) nameEl.readOnly = false; return; }
      const npc = MP.npcs && MP.npcs[id];
      if (!npc) return;
      npcSourceId = id; npcEditId = null;
      if (nameEl) { nameEl.value = npc.name || ''; nameEl.readOnly = true; }
      if (textEl) textEl.value = initialOf(npc.name);
      paintNpcColor(NPC_PRESETS[(state.npcs.length + 3) % NPC_PRESETS.length]);
      const btn = document.getElementById('mapNpcSave'); if (btn) btn.textContent = 'Adicionar ao mapa';
      const cancel = document.getElementById('mapNpcCancelEdit'); if (cancel) cancel.hidden = true;
    });
    const saveBtn = document.getElementById('mapNpcSave');
    if (saveBtn) saveBtn.addEventListener('click', saveNpcFromForm);
    const cancelBtn = document.getElementById('mapNpcCancelEdit');
    if (cancelBtn) cancelBtn.addEventListener('click', function () { resetNpcForm(); });
    const list = document.getElementById('mapNpcList');
    if (list) list.addEventListener('click', function (e) {
      const ed = e.target.closest && e.target.closest('[data-npc-edit]');
      if (ed) { editNpc(ed.dataset.npcEdit); return; }
      const del = e.target.closest && e.target.closest('[data-npc-del]');
      if (del) removeNpc(del.dataset.npcDel);
    });
  }

  // [SEC:MAP:GESTURES]
  /* ---------------- Gestos ---------------- */
  // [FN:cancelGesture]
  function cancelGesture() {
    if (gesture === 'selmove' && selDrag) {
      restoreSelDrag(selDrag);
      draw();
    }
    if (gesture === 'token' && tokenDrag) {
      if (tokenDrag.kind === 'pj') {
        if (tokenDrag.had) state.tokens[tokenDrag.id] = { x: tokenDrag.origin.x, y: tokenDrag.origin.y };
        else delete state.tokens[tokenDrag.id];
      } else if (tokenDrag.kind === 'npc') {
        const n = state.npcs[tokenDrag.index];
        if (n) { n.x = tokenDrag.origin.x; n.y = tokenDrag.origin.y; }
      }
      draw();
    }
    draft = null; lineDraft = null; rectDraft = null; tokenDrag = null; panStart = null; pinchStart = null;
    selDrag = null; lassoDraft = null;
    if (gesture === 'ruler') ruler = null;
    tapStart = null; tapMoved = false; eraser = null;
    gesture = null;
  }
  // [FN:startPinch]
  function startPinch() {
    const pts = Array.from(pointers.values());
    if (pts.length < 2) return;
    const a = pts[0], b = pts[1];
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const dist = Math.hypot(a.x - b.x, a.y - b.y) || 1;
    pinchStart = { dist: dist, z: cam.z, world: s2w(mid.x, mid.y) };
    gesture = 'pinch';
  }
  // [FN:updatePinch]
  function updatePinch() {
    const pts = Array.from(pointers.values());
    if (pts.length < 2 || !pinchStart) return;
    const a = pts[0], b = pts[1];
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const dist = Math.hypot(a.x - b.x, a.y - b.y) || 1;
    const z = clamp(pinchStart.z * (dist / pinchStart.dist), MIN_Z, MAX_Z);
    cam.z = z;
    cam.x = pinchStart.world[0] - (mid.x - viewW / 2) / z;
    cam.y = pinchStart.world[1] - (mid.y - viewH / 2) / z;
    requestDraw();
  }
  // [FN:onDown]
  function onDown(e) {
    if (!visible || !canvas) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const p = localPt(e);
    try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
    pointers.set(e.pointerId, p);
    e.preventDefault();
    if (pointers.size === 2) {
      if (!isMaster() && followMode) return;
      cancelGesture();
      startPinch();
      return;
    }
    if (pointers.size > 2) return;
    const m = isMaster();
    const activeTool = spaceHeld ? 'move' : (canUseTool(tool) ? tool : 'move');
    if (activeTool === 'ruler') {
      const w = s2w(p.x, p.y);
      ruler = { a: { x: w[0], y: w[1] }, b: { x: w[0], y: w[1] } };
      gesture = 'ruler';
      requestDraw();
      return;
    }
    if (activeTool === 'move') {
      const hit = hitToken(p.x, p.y);
      if (hit) {
        const own = !!(typeof session !== 'undefined' && session && session.id === hit.id);
        if (hit.kind === 'pj' && (m || own)) {
          const list = players();
          const cur = playerTokenPos(hit.id, hit.index, list.length);
          const stored = state.tokens && state.tokens[hit.id];
          tokenDrag = {
            kind: 'pj', id: hit.id, index: hit.index,
            origin: stored ? { x: stored.x, y: stored.y } : { x: cur.x, y: cur.y },
            had: !!stored, moved: false, snap: serialize(state)
          };
          gesture = 'token';
          return;
        }
        if (hit.kind === 'npc' && m) {
          const n = state.npcs[hit.index];
          if (!n) return;
          tokenDrag = {
            kind: 'npc', index: hit.index,
            origin: { x: n.x, y: n.y }, moved: false, snap: serialize(state)
          };
          gesture = 'token';
          return;
        }
      }
      if (!m && followMode) return;
      gesture = 'pan';
      panStart = { x: p.x, y: p.y, cx: cam.x, cy: cam.y };
      if (canvas) canvas.style.cursor = 'grabbing';
      return;
    }
    if (!m) return;
    if (activeTool === 'select') {
      if (moveArmed && hasSelection()) {
        const w = s2w(p.x, p.y);
        const list = players();
        selDrag = {
          indices: selection.slice(), origs: {}, tokens: [],
          start: { x: w[0], y: w[1] }, snap: serialize(state), moved: false
        };
        selection.forEach(function (i) {
          if (state.strokes[i]) selDrag.origs[i] = JSON.parse(JSON.stringify(state.strokes[i]));
        });
        selTokens.forEach(function (t) {
          if (t.kind === 'pj') {
            const idx = list.findIndex(function (pp) { return pp.id === t.id; });
            if (idx < 0) return;
            const cur = playerTokenPos(t.id, idx, list.length);
            const stored = state.tokens && state.tokens[t.id];
            selDrag.tokens.push({ kind: 'pj', id: t.id, x: stored ? stored.x : cur.x, y: stored ? stored.y : cur.y, had: !!stored });
          } else {
            const n = state.npcs.find(function (nn) { return nn.id === t.id; });
            if (n) selDrag.tokens.push({ kind: 'npc', id: t.id, x: n.x, y: n.y });
          }
        });
        gesture = 'selmove';
        requestDraw();
        return;
      }
      lassoDraft = { pts: [[p.x, p.y]], start: { x: p.x, y: p.y }, moved: false };
      gesture = 'lasso';
      requestDraw();
      return;
    }
    if (activeTool === 'draw') {
      const w = s2w(p.x, p.y);
      draft = { k: 'line', pts: [[round1(w[0]), round1(w[1])]], sx: w[0], sy: w[1], lx: p.x, ly: p.y };
      gesture = 'draw';
      requestDraw();
      return;
    }
    if (activeTool === 'line') {
      const w = s2w(p.x, p.y);
      lineDraft = { x1: w[0], y1: w[1], x2: w[0], y2: w[1] };
      gesture = 'line';
      requestDraw();
      return;
    }
    if (activeTool === 'rect' || activeTool === 'fog' || activeTool === 'unfog') {
      const w = s2w(p.x, p.y);
      rectDraft = { x: w[0], y: w[1], w: 0, h: 0, k: activeTool };
      gesture = 'rect';
      requestDraw();
      return;
    }
    if (activeTool === 'erase') {
      eraser = { pts: [{ x: p.x, y: p.y }], hits: {} };
      gesture = 'erase';
      eraseTouchSeg([p.x, p.y], [p.x, p.y]);
      requestDraw();
      return;
    }
    if (activeTool === 'text') {
      /* o prompt só abre ao soltar o dedo: abrir no pointerdown pode engolir o pointerup */
      gesture = 'tap';
      tapStart = { x: p.x, y: p.y };
      tapMoved = false;
    }
  }
  // [FN:onMove]
  function onMove(e) {
    if (!pointers.has(e.pointerId)) return;
    const p = localPt(e);
    pointers.set(e.pointerId, p);
    if (pointers.size >= 2) {
      if (!isMaster() && followMode) return;
      if (gesture !== 'pinch') { cancelGesture(); startPinch(); }
      updatePinch();
      return;
    }
    if (gesture === 'lasso' && lassoDraft) {
      if (!lassoDraft.moved && Math.hypot(p.x - lassoDraft.start.x, p.y - lassoDraft.start.y) > 6) lassoDraft.moved = true;
      if (lassoDraft.moved) {
        const pts = lassoDraft.pts, last = pts[pts.length - 1];
        if (Math.hypot(p.x - last[0], p.y - last[1]) >= 2) {
          pts.push([p.x, p.y]);
          requestDraw();
        }
      }
      return;
    }
    if (gesture === 'selmove' && selDrag) {
      const w = s2w(p.x, p.y);
      const dx = w[0] - selDrag.start.x, dy = w[1] - selDrag.start.y;
      applySelDrag(selDrag, dx, dy);
      if (Math.hypot(dx, dy) * cam.z > 1) selDrag.moved = true;
      requestDraw();
      return;
    }
    if (gesture === 'ruler' && ruler) {
      const w = s2w(p.x, p.y);
      ruler.b = { x: w[0], y: w[1] };
      requestDraw();
      return;
    }
    if (gesture === 'line' && lineDraft) {
      const w = s2w(p.x, p.y);
      lineDraft.x2 = w[0]; lineDraft.y2 = w[1];
      requestDraw();
      return;
    }
    if (gesture === 'erase' && eraser) {
      const last = eraser.pts[eraser.pts.length - 1];
      if (Math.hypot(p.x - last.x, p.y - last.y) >= 2) {
        eraser.pts.push({ x: p.x, y: p.y });
        eraseTouchSeg([last.x, last.y], [p.x, p.y]);
        requestDraw();
      }
      return;
    }
    if (gesture === 'tap' && tapStart) {
      if (Math.hypot(p.x - tapStart.x, p.y - tapStart.y) > 8) tapMoved = true;
      return;
    }
    if (gesture === 'pan' && panStart) {
      cam.x = panStart.cx - (p.x - panStart.x) / cam.z;
      cam.y = panStart.cy - (p.y - panStart.y) / cam.z;
      requestDraw();
      return;
    }
    if (gesture === 'token' && tokenDrag) {
      const w = s2w(p.x, p.y);
      if (tokenDrag.kind === 'pj') {
        state.tokens[tokenDrag.id] = { x: round1(w[0]), y: round1(w[1]) };
      } else {
        const n = state.npcs[tokenDrag.index];
        if (n) { n.x = round1(w[0]); n.y = round1(w[1]); }
      }
      tokenDrag.moved = true;
      requestDraw();
      return;
    }
    if (gesture === 'draw' && draft) {
      /* suavização: média móvel no ponto + amostragem por distância mínima em tela */
      const w = s2w(p.x, p.y);
      draft.sx += (w[0] - draft.sx) * 0.45;
      draft.sy += (w[1] - draft.sy) * 0.45;
      const px = viewW / 2 + (draft.sx - cam.x) * cam.z;
      const py = viewH / 2 + (draft.sy - cam.y) * cam.z;
      if (Math.hypot(px - draft.lx, py - draft.ly) >= 1.8) {
        draft.pts.push([round1(draft.sx), round1(draft.sy)]);
        draft.lx = px; draft.ly = py;
        requestDraw();
      }
      return;
    }
    if (gesture === 'rect' && rectDraft) {
      const w = s2w(p.x, p.y);
      rectDraft.w = w[0] - rectDraft.x;
      rectDraft.h = w[1] - rectDraft.y;
      requestDraw();
    }
  }
  // [FN:onUp]
  function onUp(e) {
    if (!pointers.has(e.pointerId)) return;
    const p = localPt(e);
    try { canvas.releasePointerCapture(e.pointerId); } catch (err) {}
    pointers.delete(e.pointerId);
    if (pointers.size >= 2) {
      if (gesture !== 'pinch') { cancelGesture(); startPinch(); }
      return;
    }
    if (gesture === 'pinch') {
      /* ao levantar um dedo da pinça, encerra o gesto (não vira pan sozinho) */
      if (pointers.size === 0) { cancelGesture(); } else { gesture = null; pinchStart = null; }
      return;
    }
    if (pointers.size > 0) return;
    if (gesture === 'lasso') {
      const ld = lassoDraft;
      lassoDraft = null; gesture = null;
      if (ld) {
        if (ld.moved && ld.pts.length >= 3) {
          const found = [];
          state.strokes.forEach(function (s, i) { if (strokeInLasso(s, ld.pts)) found.push(i); });
          const foundTokens = allTokens().filter(function (t) { return tokenInLasso(t, ld.pts); })
            .map(function (t) { return { kind: t.kind, id: t.id }; });
          addToSelection(found, foundTokens);
          if (!found.length && !foundTokens.length) { updateSelectionUI(); requestDraw(); }
        } else {
          const th = hitToken(ld.start.x, ld.start.y);
          if (th) {
            const ref = th.kind === 'pj' ? { kind: 'pj', id: th.id }
              : { kind: 'npc', id: state.npcs[th.index] && state.npcs[th.index].id };
            addToSelection([], [ref]);
          } else {
            const idx = hitStrokeAt(ld.start.x, ld.start.y);
            if (idx >= 0) addToSelection([idx], []);
            else { updateSelectionUI(); requestDraw(); }
          }
        }
      }
      return;
    }
    if (gesture === 'selmove' && selDrag) {
      const sd = selDrag;
      selDrag = null; gesture = null;
      const w = s2w(p.x, p.y);
      const dx = w[0] - sd.start.x, dy = w[1] - sd.start.y;
      applySelDrag(sd, dx, dy);
      if (sd.snap !== serialize(state)) {
        pushUndo(sd.snap);
        saveMap();
      }
      draw(); updateSelectionUI();
      return;
    }
    if (gesture === 'ruler' && ruler) {
      const w = s2w(p.x, p.y);
      ruler.b = { x: w[0], y: w[1] };
      gesture = null;
      requestDraw();
      return;
    }
    if (gesture === 'line' && lineDraft) {
      const d = lineDraft;
      lineDraft = null; gesture = null;
      const distPx = Math.hypot((d.x2 - d.x1) * cam.z, (d.y2 - d.y1) * cam.z);
      if (distPx >= 4) {
        draw();
        addStroke({ k: 'line', c: INK, lw: lineW, pts: [[round1(d.x1), round1(d.y1)], [round1(d.x2), round1(d.y2)]] });
      } else {
        draw();
      }
      return;
    }
    if (gesture === 'erase') {
      const er = eraser;
      eraser = null; gesture = null;
      if (er && Object.keys(er.hits).length) {
        const snap = serialize(state);
        if (applyErase(er.hits)) {
          pushUndo(snap);
          draw();
          saveMap();
        } else {
          draw();
          try { toast('Limite do mapa atingido.', 'warn'); } catch (e) {}
        }
      } else {
        draw();
      }
      updateToolUI();
      return;
    }
    if (gesture === 'pan') {
      cancelGesture(); updateToolUI(); requestDraw(); return;
    }
    if (gesture === 'tap') {
      const moved = tapMoved;
      tapStart = null; tapMoved = false; gesture = null;
      if (!moved && isMaster() && tool === 'text') {
        const w = s2w(p.x, p.y);
        const txt = window.prompt('Texto no mapa:');
        if (txt && txt.trim()) {
          addStroke({ k: 'text', c: INK, text: txt.trim().slice(0, 200), x: round1(w[0]), y: round1(w[1]), fs: TEXT_SIZE });
        }
      }
      return;
    }
    if (gesture === 'draw' && draft) {
      const w = s2w(p.x, p.y);
      draft.sx += (w[0] - draft.sx) * 0.6;
      draft.sy += (w[1] - draft.sy) * 0.6;
      const px = viewW / 2 + (draft.sx - cam.x) * cam.z;
      const py = viewH / 2 + (draft.sy - cam.y) * cam.z;
      if (Math.hypot(px - draft.lx, py - draft.ly) >= 1.2) {
        draft.pts.push([round1(draft.sx), round1(draft.sy)]);
      }
      const stroke = { k: 'line', c: INK, lw: lineW, pts: draft.pts };
      draft = null; gesture = null;
      draw();
      addStroke(stroke);
      return;
    }
    if (gesture === 'rect' && rectDraft) {
      const a = rectDraft.x, b = rectDraft.y;
      const kind = rectDraft.k === 'fog' ? 'fog' : rectDraft.k === 'unfog' ? 'unfog' : 'rect';
      let w = rectDraft.w, h = rectDraft.h;
      rectDraft = null; gesture = null;
      const x = w < 0 ? a + w : a, y = h < 0 ? b + h : b;
      w = Math.abs(w); h = Math.abs(h);
      if (w * cam.z >= 5 || h * cam.z >= 5) {
        draw();
        if (kind === 'fog') addStroke({ k: 'fog', x: round1(x), y: round1(y), w: round1(w), h: round1(h) });
        else if (kind === 'unfog') applyUnfog({ x: round1(x), y: round1(y), w: round1(w), h: round1(h) });
        else addStroke({ k: 'rect', c: INK, lw: lineW, x: round1(x), y: round1(y), w: round1(w), h: round1(h) });
      } else {
        draw();
      }
      return;
    }
    if (gesture === 'token' && tokenDrag) {
      const td = tokenDrag;
      tokenDrag = null; gesture = null;
      /* usa também a posição final do soltar, para o token não ficar atrás do dedo */
      const w = s2w(p.x, p.y);
      if (td.kind === 'pj') {
        state.tokens[td.id] = { x: round1(w[0]), y: round1(w[1]) };
      } else {
        const n = state.npcs[td.index];
        if (n) { n.x = round1(w[0]); n.y = round1(w[1]); }
      }
      if (td.snap !== serialize(state)) {
        pushUndo(td.snap);
        saveMap();
      }
      draw(); updateToolUI();
      return;
    }
    gesture = null;
  }
  // [FN:onCancel]
  function onCancel(e) {
    if (!pointers.has(e.pointerId)) return;
    try { canvas.releasePointerCapture(e.pointerId); } catch (err) {}
    pointers.delete(e.pointerId);
    if (pointers.size === 0) { cancelGesture(); updateToolUI(); requestDraw(); }
  }

  // [FN:zoomAtCenter]
  function zoomAtCenter(factor) {
    const z = clamp(cam.z * factor, MIN_Z, MAX_Z);
    if (z === cam.z) return;
    cam.z = z;
    requestDraw();
  }
  // [FN:deleteSelectedStrokes]
  function deleteSelectedStrokes() {
    if (!isMaster() || !selection.length) return false;
    const snap = serialize(state);
    const drop = {};
    selection.forEach(function (i) { drop[i] = true; });
    const out = state.strokes.filter(function (s, i) { return !drop[i]; });
    if (out.length === state.strokes.length) return false;
    state.strokes = out;
    selection = []; selUndo = []; moveArmed = false; lassoDraft = null; selDrag = null;
    pushUndo(snap);
    draw(); updateSelectionUI();
    saveMap();
    return true;
  }
  // [FN:onKeyDown]
  function onKeyDown(e) {
    if (!visible) return;
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
    if (document.querySelector('.modal:not([hidden])')) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod) {
      if (e.altKey) return;
      const k = String(e.key || '').toLowerCase();
      if (k === 'z') { e.preventDefault(); if (e.shiftKey) redoMap(); else undoMap(); return; }
      if (k === 'y') { e.preventDefault(); redoMap(); return; }
      if (k === 's') { e.preventDefault(); saveMap(); try { toast('Mapa salvo.', ''); } catch (err) {} return; }
      return;
    }
    if (e.altKey) return;
    if (e.code === 'Space' || e.key === ' ') {
      e.preventDefault();
      if (!spaceHeld) { spaceHeld = true; if (canvas) canvas.style.cursor = 'grab'; }
      return;
    }
    if (e.key === 'Escape') {
      const menu = document.getElementById('mapMenu');
      if (menu && !menu.hidden) { closeMapMenu(); e.preventDefault(); return; }
      if (hasSelection()) { clearSelectionState(true); e.preventDefault(); return; }
      if (gesture || lassoDraft || draft || lineDraft || rectDraft || ruler) { cancelGesture(); updateToolUI(); requestDraw(); e.preventDefault(); }
      return;
    }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      if (deleteSelectedStrokes()) e.preventDefault();
      return;
    }
    if (e.key === '+' || e.key === '=') { e.preventDefault(); if (isMaster() || !followMode) zoomAtCenter(1.25); return; }
    if (e.key === '-' || e.key === '_') { e.preventDefault(); if (isMaster() || !followMode) zoomAtCenter(0.8); return; }
    if (e.key === '0') { e.preventDefault(); if (isMaster() || !followMode) zoomAtCenter(1 / cam.z); return; }
    const tools = { v: 'select', b: 'draw', l: 'line', r: 'rect', t: 'text', e: 'erase', o: 'fog', u: 'unfog', i: 'ruler' };
    const toolKey = tools[String(e.key || '').toLowerCase()];
    if (toolKey) {
      if (canUseTool(toolKey)) { setTool(toolKey); e.preventDefault(); }
      return;
    }
  }

  // [FN:onKeyUp]
  function onKeyUp(e) {
    if (e.code === 'Space' || e.key === ' ') {
      if (!spaceHeld) return;
      spaceHeld = false;
      if (visible) updateToolUI();
    }
  }
  /* no celular o canvas ocupa quase toda a tela, com uma margem pequena embaixo */
  // [FN:fitStage]
  function fitStage() {
    if (!stage) return;
    const H0 = 300;
    stage.style.height = H0 + 'px';
    const sr = stage.getBoundingClientRect();
    const topDoc = sr.top + window.scrollY;
    let contentBottom;
    const wrap = stage.closest('.wrap');
    if (wrap) contentBottom = wrap.getBoundingClientRect().bottom + window.scrollY;
    else { const pr = stage.closest('.panel').getBoundingClientRect(); contentBottom = pr.bottom + window.scrollY; }
    const below = Math.max(0, contentBottom - (topDoc + H0));
    const h = Math.max(220, Math.floor(window.innerHeight - topDoc - below - 10));
    stage.style.height = h + 'px';
  }
  /* ---------------- Inicialização ---------------- */
  // [FN:init]
  function init() {
    if (initialized) return;
    stage = document.getElementById('mapStage');
    canvas = document.getElementById('mapCanvas');
    if (!stage || !canvas) return;
    initialized = true;
    ctx = canvas.getContext('2d');
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onCancel);
    canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', function () { if (spaceHeld) { spaceHeld = false; if (visible) updateToolUI(); } });
    canvas.addEventListener('wheel', function (e) {
      if (!visible) return;
      e.preventDefault();
      if (!isMaster() && followMode) return;
      const p = localPt(e);
      const before = s2w(p.x, p.y);
      const z = clamp(cam.z * Math.exp(-e.deltaY * 0.0015), MIN_Z, MAX_Z);
      cam.z = z;
      cam.x = before[0] - (p.x - viewW / 2) / z;
      cam.y = before[1] - (p.y - viewH / 2) / z;
      requestDraw();
    }, { passive: false });
    const bar = document.getElementById('mapBar');
    if (bar) {
      bar.addEventListener('click', function (e) {
        if (e.target.closest && e.target.closest('#mapMoreBtn')) { toggleMapMenu(); return; }
        closeMapMenu();
        if (e.target.closest && e.target.closest('#mapFollowBtn')) { toggleFollowMode(); return; }
        if (e.target.closest && e.target.closest('#mapNpcBtn')) { openNpcModal(); return; }
        if (e.target.closest && e.target.closest('#mapSaveScene')) { saveScene(); return; }
        if (e.target.closest && e.target.closest('#mapImportBtn')) {
          if (!isMaster()) return;
          const inp = document.getElementById('mapImportFile');
          if (inp) { inp.value = ''; inp.click(); }
          return;
        }
        const b = e.target.closest && e.target.closest('[data-map-tool]');
        if (b) { setTool(b.dataset.mapTool); return; }
        const w = e.target.closest && e.target.closest('[data-map-width]');
        if (w) { setLineWidth(w.dataset.mapWidth); return; }
        if (e.target.closest && e.target.closest('#mapUndo')) { undoMap(); return; }
        if (e.target.closest && e.target.closest('#mapRedo')) { redoMap(); return; }
        if (e.target.closest && e.target.closest('#mapClearAll')) { clearAllMap(); return; }
        if (e.target.closest && e.target.closest('#mapCenter')) { centerMap(); }
      });
    }
    document.addEventListener('click', function (e) {
      const menu = document.getElementById('mapMenu');
      if (!menu || menu.hidden) return;
      if (e.target.closest && e.target.closest('.map-more-wrap')) return;
      closeMapMenu();
    });
    const selMoveBtn = document.getElementById('mapSelMove');
    if (selMoveBtn) selMoveBtn.addEventListener('click', function (e) {
      e.preventDefault();
      if (!isMaster() || !hasSelection()) return;
      moveArmed = !moveArmed;
      updateSelectionUI();
      requestDraw();
    });
    const selClearBtn = document.getElementById('mapSelClear');
    if (selClearBtn) selClearBtn.addEventListener('click', function (e) {
      e.preventDefault();
      if (!isMaster()) return;
      clearSelectionState(true);
    });
    const importInput = document.getElementById('mapImportFile');
    if (importInput) {
      importInput.addEventListener('change', function () {
        const f = importInput.files && importInput.files[0];
        if (f) readSceneFile(f);
        importInput.value = '';
      });
    }
    window.addEventListener('resize', function () { if (visible) { fitStage(); resizeCanvas(); } });
    window.addEventListener('orientationchange', function () { setTimeout(function () { if (visible) { fitStage(); resizeCanvas(); } }, 120); });
    if (window.ResizeObserver) {
      try { new ResizeObserver(function () { if (visible) resizeCanvas(); }).observe(stage); } catch (e) {}
    }
    updateHistoryUI();
  }
  // [FN:enter]
  function enter() {
    if (!initialized) init();
    if (!initialized) return;
    visible = true;
    viewInit = false;
    document.body.classList.add('map-open');
    updateToolUI();
    updateFollowUI();
    requestAnimationFrame(function () { fitStage(); resizeCanvas(); pollMap(true); });
    startPoll();
    startViewStream();
  }
  // [FN:leave]
  function leave() {
    if (isMaster() && followMode) {
      followMode = false;
      publishViewNow(true);
      updateFollowUI();
    }
    if (viewPubTimer) { clearTimeout(viewPubTimer); viewPubTimer = null; }
    viewInit = false;
    viewLastAt = 0;
    camTarget = null;
    stopFollowAnim();
    visible = false;
    spaceHeld = false;
    closeMapMenu();
    document.body.classList.remove('map-open');
    cancelGesture();
    pointers.clear();
    stopPoll();
    stopViewStream();
    selection = []; selTokens = []; selUndo = []; moveArmed = false; lassoDraft = null; selDrag = null;
    updateHistoryUI();
    updateSelTools();
  }
  // [FN:refresh]
  function refresh() {
    if (!visible) return;
    requestAnimationFrame(function () { resizeCanvas(); pollMap(true); });
    pollView();
  }

  window.Mapa = { init: init, enter: enter, leave: leave, refresh: refresh };
})();

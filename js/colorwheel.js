/* =====================================================================
   SELETOR DE COR (quadrado SV + barra de matiz)
   Componente reutilizável: MPColorPicker(host, { initial, presets, onChange })
   - Presets em grade + 15ª peça (RGB) que abre/fecha o seletor embaixo.
   - Quadrado: esquerda cinza (branco/cinza/preto), direita cor;
     em cima claro, embaixo escuro até o preto.
   - Barra de matiz (arco-íris) e campo hex.
   ===================================================================== */
// [SEC:COLORPICKER]
(function () {
  const SIZE = 360; // resolução interna do canvas do quadrado

  // [FN:cpClamp]
  function cpClamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  // [FN:cpNormHex]
  function cpNormHex(v) {
    v = String(v || '').trim();
    return /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : '';
  }
  // [FN:cpHsvToRgb]
  function cpHsvToRgb(h, s, v) {
    h = ((h % 360) + 360) % 360;
    const c = v * s;
    const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    const m = v - c;
    let r = 0, g = 0, b = 0;
    if (h < 60) { r = c; g = x; b = 0; }
    else if (h < 120) { r = x; g = c; b = 0; }
    else if (h < 180) { r = 0; g = c; b = x; }
    else if (h < 240) { r = 0; g = x; b = c; }
    else if (h < 300) { r = x; g = 0; b = c; }
    else { r = c; g = 0; b = x; }
    return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
  }
  // [FN:cpRgbToHsv]
  function cpRgbToHsv(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    let h = 0;
    if (d) {
      if (max === r) h = ((g - b) / d) % 6;
      else if (max === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h *= 60;
      if (h < 0) h += 360;
    }
    return { h: h, s: max ? d / max : 0, v: max };
  }
  // [FN:cpHexToHsv]
  function cpHexToHsv(hex) {
    const h = cpNormHex(hex) || '#111111';
    return cpRgbToHsv(parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16));
  }
  // [FN:cpHsvToHex]
  function cpHsvToHex(h, s, v) {
    const rgb = cpHsvToRgb(h, s, v);
    return '#' + rgb.map(function (n) { return n.toString(16).padStart(2, '0'); }).join('');
  }
  // [FN:cpCreate]
  function cpCreate(host, opts) {
    if (!host) return null;
    opts = opts || {};
    host.innerHTML = '';

    const root = document.createElement('div');
    root.className = 'cp';

    const presetsBox = document.createElement('div');
    presetsBox.className = 'cp-presets';
    presetsBox.setAttribute('role', 'group');
    presetsBox.setAttribute('aria-label', 'Cores prontas');

    const more = document.createElement('div');
    more.className = 'cp-more';
    more.hidden = true;

    const cw = document.createElement('div');
    cw.className = 'cw';

    const sq = document.createElement('canvas');
    sq.className = 'cw-sq';
    sq.width = SIZE; sq.height = SIZE;
    sq.setAttribute('aria-label', 'Quadrado de cores: saturação e brilho');
    sq.setAttribute('role', 'img');

    const hue = document.createElement('input');
    hue.type = 'range';
    hue.className = 'cw-hue';
    hue.min = '0'; hue.max = '359'; hue.step = '1'; hue.value = '0';
    hue.setAttribute('aria-label', 'Matiz');

    const foot = document.createElement('div');
    foot.className = 'cw-foot';
    const sw = document.createElement('span');
    sw.className = 'cw-swatch';
    sw.setAttribute('aria-hidden', 'true');
    const hexInp = document.createElement('input');
    hexInp.type = 'text';
    hexInp.className = 'cw-hex';
    hexInp.maxLength = 7;
    hexInp.spellcheck = false;
    hexInp.autocomplete = 'off';
    hexInp.setAttribute('aria-label', 'Cor hexadecimal');
    hexInp.placeholder = '#rrggbb';
    foot.append(sw, hexInp);

    cw.append(sq, hue, foot);
    more.appendChild(cw);

    const customBtn = document.createElement('button');
    customBtn.type = 'button';
    customBtn.className = 'rc-swatch cp-custom';
    customBtn.setAttribute('aria-label', 'Personalizar cor');
    customBtn.setAttribute('aria-expanded', 'false');
    customBtn.setAttribute('aria-pressed', 'false');
    customBtn.title = 'Personalizar cor';
    const customDot = document.createElement('span');
    customDot.className = 'cp-custom-dot';
    customDot.setAttribute('aria-hidden', 'true');
    customBtn.appendChild(customDot);

    const presetBtns = [];
    const list = Array.isArray(opts.presets) ? opts.presets : [];
    list.forEach(function (raw) {
      const c = cpNormHex(raw);
      if (!c) return;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'rc-swatch';
      b.dataset.color = c;
      b.style.background = c;
      b.setAttribute('aria-label', 'Cor ' + c);
      b.setAttribute('aria-pressed', 'false');
      b.title = 'Cor ' + c;
      b.addEventListener('click', function () {
        const st = cpHexToHsv(c);
        hueV = st.h; sat = st.s; val = st.v;
        setOpen(false);
        paintControls(true);
        emit();
      });
      presetsBox.appendChild(b);
      presetBtns.push(b);
    });
    presetsBox.appendChild(customBtn);
    root.append(presetsBox, more);
    host.appendChild(root);

    const st0 = cpHexToHsv(opts.initial || '#111111');
    let hueV = st0.h, sat = st0.s, val = st0.v;
    let open = false;
    let sqDown = false;
    const ctx = sq.getContext('2d');

    function currentHex() { return cpHsvToHex(hueV, sat, val); }
    function emit() { if (typeof opts.onChange === 'function') opts.onChange(currentHex()); }

    // [FN:cpDrawSquare]
    function drawSquare() {
      ctx.fillStyle = 'hsl(' + Math.round(hueV) + ', 100%, 50%)';
      ctx.fillRect(0, 0, SIZE, SIZE);
      let gr = ctx.createLinearGradient(0, 0, SIZE, 0);
      gr.addColorStop(0, 'rgba(255,255,255,1)');
      gr.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = gr;
      ctx.fillRect(0, 0, SIZE, SIZE);
      gr = ctx.createLinearGradient(0, 0, 0, SIZE);
      gr.addColorStop(0, 'rgba(0,0,0,0)');
      gr.addColorStop(1, 'rgba(0,0,0,1)');
      ctx.fillStyle = gr;
      ctx.fillRect(0, 0, SIZE, SIZE);
      /* marcador sempre inteiro dentro do quadrado, mesmo nos cantos */
      const mx = cpClamp(cpClamp(sat, 0, 1) * SIZE, 15, SIZE - 15);
      const my = cpClamp((1 - cpClamp(val, 0, 1)) * SIZE, 15, SIZE - 15);
      ctx.save();
      ctx.beginPath();
      ctx.arc(mx, my, 13, 0, Math.PI * 2);
      ctx.lineWidth = 7; ctx.strokeStyle = '#ffffff'; ctx.stroke();
      ctx.lineWidth = 3; ctx.strokeStyle = '#101010'; ctx.stroke();
      ctx.restore();
    }
    // [FN:cpSyncActive]
    function syncActive(hex) {
      hex = hex || currentHex();
      let found = false;
      presetBtns.forEach(function (b) {
        const on = b.dataset.color === hex;
        b.classList.toggle('on', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
        if (on) found = true;
      });
      const custom = !found;
      customBtn.classList.toggle('on', custom);
      customBtn.setAttribute('aria-pressed', custom ? 'true' : 'false');
      customDot.style.display = custom ? 'block' : 'none';
      customDot.style.background = hex;
    }
    function paintControls(updateHexField) {
      const hex = currentHex();
      sw.style.background = hex;
      hue.value = String(Math.round(hueV) % 360);
      if (updateHexField !== false) hexInp.value = hex;
      drawSquare();
      syncActive(hex);
    }
    function setOpen(v) {
      open = !!v;
      more.hidden = !open;
      customBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
      customBtn.classList.toggle('open', open);
      if (open) paintControls(true);
    }
    function set(v) {
      const h = cpNormHex(v);
      if (!h) return;
      const st = cpHexToHsv(h);
      hueV = st.h; sat = st.s; val = st.v;
      paintControls(true);
    }
    function pickSquare(e) {
      const r = sq.getBoundingClientRect();
      if (!r.width || !r.height) return;
      sat = cpClamp((e.clientX - r.left) / r.width, 0, 1);
      val = 1 - cpClamp((e.clientY - r.top) / r.height, 0, 1);
      paintControls(true);
      emit();
    }
    sq.addEventListener('pointerdown', function (e) {
      if (e.button !== undefined && e.button !== 0) return;
      e.preventDefault();
      sqDown = true;
      try { sq.setPointerCapture(e.pointerId); } catch (err) {}
      pickSquare(e);
    });
    sq.addEventListener('pointermove', function (e) {
      if (!sqDown) return;
      e.preventDefault();
      pickSquare(e);
    });
    const sqUp = function (e) {
      if (!sqDown) return;
      sqDown = false;
      try { sq.releasePointerCapture(e.pointerId); } catch (err) {}
    };
    sq.addEventListener('pointerup', sqUp);
    sq.addEventListener('pointercancel', sqUp);

    hue.addEventListener('input', function () {
      hueV = Number(hue.value) % 360;
      paintControls(true);
      emit();
    });
    hexInp.addEventListener('input', function () {
      const h = cpNormHex(hexInp.value);
      if (!h) return;
      const st = cpHexToHsv(h);
      hueV = st.h; sat = st.s; val = st.v;
      paintControls(false);
      emit();
    });
    hexInp.addEventListener('blur', function () { hexInp.value = currentHex(); });
    hexInp.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); hexInp.blur(); }
    });
    customBtn.addEventListener('click', function () {
      setOpen(!open);
    });

    paintControls(true);
    return {
      el: root,
      set: set,
      get: currentHex,
      open: function () { setOpen(true); },
      close: function () { setOpen(false); },
      isOpen: function () { return open; }
    };
  }

  window.MPColorPicker = cpCreate;
})();

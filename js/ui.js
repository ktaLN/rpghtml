'use strict';
/* [SEC:UI] Aleatorizar perícias, popups de informação e popup de aspecto
   Arquivo: js/ui.js (dividido de js/fichas.js; ordem de carregamento importa) */
// [SEC:SKILLS-RANDOM]
/* ---------------- Aleatorizar perícias (lista base) ---------------- */
// [FN:randomizeSkills]
function randomizeSkills(count) {
  if (!session || session.kind !== 'npc') return;
  count = count || 10;
  const total = Math.max(1, Math.min(BASE_SKILLS.length, count));
  const heights = [4, 3, 2, 1, 0];
  let sum = 10;
  const pick = (n) => rollDie(n) - 1;
  while (sum > total) {
    const cols = [0, 1, 2, 3].filter((c) => heights[c] > 0);
    heights[cols[pick(cols.length)]]--; sum--;
  }
  while (sum < total) {
    const cols = [0, 1, 2, 3, 4].filter((c) => heights[c] < 5);
    heights[cols[pick(cols.length)]]++; sum++;
  }
  const names = BASE_SKILLS.slice();
  for (let i = names.length - 1; i > 0; i--) {
    const j = pick(i + 1);
    const tmp = names[i]; names[i] = names[j]; names[j] = tmp;
  }
  const rows = skillBoxes();
  for (let l = 1; l <= 5; l++) rows[l].forEach((inp) => { inp.value = ''; });
  let k = 0;
  for (let c = 0; c < 5; c++) {
    for (let l = 1; l <= heights[c]; l++) {
      if (rows[l] && rows[l][c]) rows[l][c].value = names[k++] || '';
    }
  }
  computeLocks();
  scheduleSave();
  toast('Perícias aleatorizadas.');
}
// [FN:wireSkillRandom]
function wireSkillRandom() {
  const btn = $('#btnRandSkills');
  if (!btn) return;
  btn.addEventListener('click', () => {
    if (mode !== 'edit') return;
    if (!session || session.kind !== 'npc') return;
    randomizeSkills(10);
  });
}

// [SEC:INFO]
/* ---------------- Popups: informação (i) e dados ---------------- */
const INFO = {
  ident: {
    title: 'Identidade',
    sections: [
      ['Nome', 'Só identifica a ficha e dá nome à aba. Não tem efeito mecânico.'],
      ['Nível', 'Define quantas perícias cabem: <b>9 + nível</b> (máximo 25 no nível 16). No nível 1 valem os 10 blocos em escada; do nível 2 em diante cada nível libera <b>+1 vaga livre</b> em qualquer bloco com apoio.'],
      ['PD — Pontos de Destino', 'Pool de 3, recarregado no começo de cada sessão. <b>Invocar</b> um aspecto custa 1 PD. <b>Forçar</b> um aspecto rende 1 PD se você aceitar a complicação, ou custa 1 PD se recusar.'],
      ['Descrição', 'Aparência, história, personalidade, sotaque — texto livre. Não entra em rolagem; serve para lembrar quem é o personagem.'],
      ['Foto', 'Opcional. Clique no quadro para enviar uma imagem ou em Remover foto para tirar. A foto fica guardada na nuvem junto com a ficha.']
    ]
  },
  aspects: {
    title: 'Aspectos',
    sections: [
      ['O que são', 'Frases que definem o personagem — conceito, problema, vínculos, posses marcantes. Quando um aspecto combina com a cena, pode dar <b>+2</b>, <b>rerrolagem</b> ou <b>permissão narrativa</b>.'],
      ['Invocar e forçar', 'Invocar um aspecto custa 1 PD. Forçar rende 1 PD se você aceitar a complicação, ou custa 1 PD se recusar.'],
      ['Rótulos', 'São 5 espaços; os rótulos (Conceito Alto, Problema, Aspecto 3…) são editáveis. Use-os para lembrar o papel de cada aspecto.']
    ]
  },
  skills: {
    title: 'Perícias — Pirâmide 5×5',
    sections: [
      ['Como rola', 'Some a perícia no <b>d20</b> contra a dificuldade definida pela mesa. Perícias customizadas valem se combinadas com o mestre.'],
      ['Pirâmide', 'No nível 1 a pirâmide é obrigatória: 1 perícia em +4, 2 em +3, 3 em +2 e 4 em +1 — os 10 blocos em escada.'],
      ['Vagas por nível', 'Cada nível acima do 1 dá <b>+1 vaga livre</b> para qualquer bloco com apoio. Vagas = <b>9 + nível</b> (máximo 25 no nível 16).'],
      ['Apoio', 'Só preencha um bloco se o bloco diretamente abaixo, na mesma coluna, estiver preenchido. Apagar um bloco apaga quem dependia dele.']
    ]
  },
  extras: {
    title: 'Extras',
    sections: [
      ['O que vai aqui', 'Equipamento, magias, veículos, contatos e poderes — tudo que não é perícia nem façanha.'],
      ['Regras', 'Poder pago com PD (como a hipnose) entra aqui e não conta como façanha. Equipamento com efeito mecânico relevante é tratado como façanha.'],
      ['Itens', 'Itens com espaço e quantidade vão na aba <b>Inventário</b>.']
    ]
  },
  stunts: {
    title: 'Façanhas (Stunts)',
    sections: [
      ['O que são', 'Habilidades especiais do personagem. Façanhas passivas valem.'],
      ['Limite', 'A mesa usa <b>3 façanhas ativas por ficha</b>; ao subir de nível dá para criar uma nova ou ativar uma guardada.'],
      ['Adicionar e excluir', 'Cada façanha fica no seu próprio quadro, com nome e descrição. Use <b>+ Adicionar façanha</b> para criar mais e a lixeira do quadro para excluir.'],
      ['Formato', 'Padrão: <b>nome, efeito, duração e recarga</b>. Tempo sempre em turnos: “Dura 3 turnos.”, “Recarga: 2 turnos.” ou “Recarga: 1 cena.”.']
    ]
  },
  vitals: {
    title: 'HP & Consequências',
    sections: [
      ['HP', 'Total e atual. Dano e cura alteram o HP atual. Zerar o HP não é morte automática: o mestre decide narrativamente.'],
      ['Receber dano', 'Digite o dano do golpe. Se houver consequências marcadas com ×, o total é multiplicado e arredondado, e sai direto do HP atual.'],
      ['Receber cura', 'Soma ao HP atual sem passar do total.'],
      ['Consequências', 'Cada linha é um aspecto com multiplicador de dano <b>×1,0 a ×2,5</b>. Marque <b>dano</b> nas que valem para o próximo golpe. Consequência <b>local</b> só multiplica dano naquele local; <b>geral</b> multiplica qualquer dano. Dura até ser tratada.'],
      ['Multiplicador', 'Os multiplicadores somam de forma aditiva: ×1,4 + ×1,2 = ×1,6. O total pode passar de 2,5; o × individual não.']
    ]
  },
  notes: {
    title: 'Anotações',
    sections: [
      ['Anotações', 'Espaço livre para resumo da sessão, pistas, NPCs conhecidos, combinações fechadas, planos, tesouros, dívidas e ideias. Não tem efeito mecânico.']
    ]
  },
  sync: {
    title: 'Salvamento automático',
    sections: []
  },
  map: {
    title: 'Mapa da mesa',
    sections: [
      ['Só o mestre pode desenhar', 'Só o mestre pode desenhar, usar linha reta, retângulo, texto, borracha e NPCs, e mover os tokens de todos.'],
      ['Jogadores', 'Cada jogador pode mover apenas o próprio token, usar a régua, arrastar o mapa e dar zoom. Na barra do mapa, <b>Mover</b> só arrasta a câmera (e o próprio token), <b>Ponteiro</b> (P, ícone de dedo apontando) deixa o <b>rastro tipo laser</b> na cor escolhida para o nome sem mexer na câmera, e <b>Régua</b> (I) mede distâncias sem arrastar o mapa.'],
      ['Tokens', 'Cada token tem cerca de <b>0,8 m</b> de diâmetro (um pouco menos que um quadrado) e acompanha o zoom. No menu <b>⋯</b>, toque num PJ para centralizar a câmera nele (o mestre vê todos; o jogador vê o próprio). O tamanho dos NPCs é definido em metros no popup de NPC.'],
      ['Grade e navegação', 'O mapa é compartilhado por todos e tem grade infinita só como referência visual: cada quadrado vale <b>1 metro</b>. Arraste com <b>Mover</b> para andar e use a roda do mouse ou pinça para o zoom.'],
      ['Cor e preenchimento', 'Com desenhar, linha, retângulo ou texto ativos, o botão de cor abre as cores prontas e a 15ª peça (RGB), que abre o quadrado de cores com barra de matiz para o traço. No retângulo, <b>Preencher retângulo</b> pinta a área com a mesma cor.'],
      ['Barra e ferramentas', 'A barra segue o estilo do ibis Paint X: o primeiro botão mostra a <b>ferramenta atual</b> e abre uma grade com todas (ícone e nome); ao lado ficam <b>cor</b> (com grossura e preencher retângulo), <b>desfazer</b>, <b>refazer</b>, <b>camadas</b> e o menu <b>⋯</b> (centralizar, câmera, NPCs, importar/salvar cena, apagar tudo).'],
      ['Camadas', 'O mapa funciona como no Photoshop/Krita: os desenhos ficam em camadas e o que você desenha vai para a <b>camada ativa</b>. O botão de camadas (quadrados empilhados) abre o painel: <b>＋ Nova camada</b> cria uma camada vazia no topo e já a ativa; toque no nome para escolher a ativa; o <b>olho</b> mostra ou esconde; o <b>lápis</b> renomeia; as <b>setas</b> mudam a ordem; a <b>lixeira</b> apaga a camada e o conteúdo (dá para desfazer). Tokens, NPCs e áreas escondidas ficam fora das camadas e os players só veem as camadas visíveis.'],
      ['Mover, redimensionar e girar a camada', 'Com <b>Selecionar</b> (V) e a camada ativa visível, aparece uma moldura com alças: arraste dentro dela para <b>mover</b> a camada inteira, os <b>cantos</b> redimensionam (tamanho proporcional) e a alça redonda no topo <b>gira</b>. Só a camada ativa é afetada; ao soltar, tudo é gravado nos traços (inclusive textos e retângulos girados) e dá para desfazer. Toque sem arrastar dentro da moldura seleciona um objeto; o laço fora da moldura e a borracha também agem só na camada ativa.'],
      ['Importar cena', 'Ao importar um JSON, o mapa pergunta se você quer <b>Adicionar</b> — sempre cria camada(s) nova(s) no topo com os desenhos importados e a deixa ativa, sem misturar na camada atual; NPCs, posições dos tokens e áreas escondidas são mesclados — ou <b>Substituir</b> (troca a cena inteira, camadas incluídas). Cenas antigas, sem camadas, abrem como “Mapa (base)”.'],
      ['Esconder dos players', 'Com a ferramenta <b>Esconder</b>, arraste um retângulo: os players veem um bloco cinza opaco no lugar (esconde desenhos e tokens daquela área). Para o mestre a área fica translúcida com hachura. A borracha, a seleção e o Desfazer funcionam nela. A ferramenta <b>Desfog</b> (olho aberto) desenha um retângulo que revela o que estava escondido dentro dele, recortando o fog.'],
      ['Câmera sincronizada', 'No menu ⋯, o mestre liga <b>Sincronizar câmera</b>: a câmera de todos os players passa a acompanhar a câmera do mestre (arrastar e zoom) até ele desligar ou sair do mapa. Enquanto segue, o player pode mover o próprio token, usar o ponteiro e a régua, mas não mexe na câmera.'],
      ['Atalhos do mapa', '<b>Espaço</b> (segure) mover · <b>B</b> desenhar · <b>V</b> selecionar · <b>L</b> linha · <b>R</b> retângulo · <b>T</b> texto · <b>E</b> apagar · <b>O</b> esconder · <b>U</b> desfog · <b>I</b> régua · <b>P</b> ponteiro · <b>Ctrl+Z</b> desfazer · <b>Ctrl+Shift+Z</b>/<b>Ctrl+Y</b> refazer · <b>Ctrl+S</b> salvar · <b>+</b>/<b>-</b> zoom · <b>0</b> zoom 100% · <b>Delete</b> apaga seleção · <b>Esc</b> cancela/limpa seleção.']
    ]
  },





  inv: {
    title: 'Inventário',
    sections: [
      ['Bolsos e mochilas', 'O inventário é uma maleta estilo RE4 dividida em bolsos/mochilas. Cada bolso tem seu próprio tamanho (largura × altura em quadradinhos). O mestre pode criar, redimensionar, renomear e excluir bolsos.'],
      ['Itens', 'Clique num quadradinho vazio ou em <b>+ Item</b> para adicionar. Toque num item para destacá-lo; com ele destacado dá para arrastar (inclusive para outro bolso), girar e usar o lápis para editar nome, tamanho, quantidade e anotação.'],
      ['Empilhar', 'Marque <b>Empilhável</b> e informe a quantidade para vários itens iguais ocuparem um só espaço (ex.: dinheiro, facas). Arrastar um item empilhável em cima de outro de mesmo nome junta as quantidades.'],
      ['Tamanho', 'Cada item ocupa um retângulo de quadradinhos (ex.: 1×1, 2×3). Itens não podem se sobrepor nem sair do bolso.'],
      ['Mestre', 'Só o mestre vê os controles <b>Editar bolso</b> e <b>+ Bolso / mochila</b>. Jogadores continuam podendo adicionar, mover e editar itens nos bolsos que existem.']
    ]
  }
};
// [FN:openModal]
function openModal(el) {
  if (!el) return;
  $$('.modal').forEach((m) => { if (m !== el) m.hidden = true; });
  el.hidden = false;
}
// [FN:closeModals]
function closeModals() { $$('.modal').forEach((m) => { m.hidden = true; }); }
// [FN:openInfo]
function openInfo(key) {
  const data = INFO[key];
  if (!data) return;
  $('#infoModalTitle').textContent = data.title;
  const body = $('#infoModalBody');
  body.innerHTML = '';
  let sections = data.sections;
  if (key === 'sync') {
    const when = lastSavedAt
      ? (new Date(lastSavedAt).toLocaleDateString('pt-BR') + ' ' + hhmm(new Date(lastSavedAt)))
      : '—';
    sections = [
      ['Salvamento automático', 'A ficha salva sozinha na nuvem alguns segundos depois de cada edição.'],
      ['Último salvamento', when]
    ];
  }
  if (key === 'inv') {
    let totalItems = 0, totalUsed = 0, totalCells = 0;
    invContainers.forEach((c) => {
      const used = c.items.reduce((n, it) => n + it.w * it.h, 0);
      totalItems += c.items.length; totalUsed += used; totalCells += c.cols * c.rows;
    });
    let html = invContainers.length + (invContainers.length === 1 ? ' bolso' : ' bolsos') +
      ' · ' + totalItems + (totalItems === 1 ? ' item' : ' itens') +
      ' · ' + totalUsed + '/' + totalCells + ' quadrinhos';
    if (invContainers.length) {
      html += '<br>' + invContainers.map((c) => {
        const used = c.items.reduce((n, it) => n + it.w * it.h, 0);
        return '<b>' + esc(c.name || 'Bolso') + '</b> (' + c.cols + '×' + c.rows + '): ' +
          c.items.length + (c.items.length === 1 ? ' item' : ' itens') + ' · ' + used + '/' + (c.cols * c.rows);
      }).join('<br>');
    }
    sections = [['Contagem', html]].concat(sections);
  }
  sections.forEach(([h, t]) => {
    const sec = document.createElement('div');
    sec.className = 'info-sec';
    const hh = document.createElement('h3'); hh.textContent = h;
    const pp = document.createElement('p'); pp.innerHTML = t;
    sec.append(hh, pp);
    body.appendChild(sec);
  });
  openModal($('#infoModal'));
  setTimeout(() => { try { $('#infoModalClose').focus(); } catch (e) {} }, 30);
}
// [SEC:ASPECTS-HELP]
/* ---------------- Aspectos: "quando usar" (migra das anotações antigas) ---------------- */
// [FN:splitAspectNotes]
function splitAspectNotes(notes, aspects) {
  const helps = aspects.map(() => '');
  if (!notes) return { notes: notes || '', helps: helps };
  const m = /(^|\n)---\s*Aspectos:\s*quando usar\s*---\s*\n([\s\S]*?)(?=\n---\s|\n===|$)/i.exec(notes);
  if (!m) return { notes: notes, helps: helps };
  const norm = (v) => String(v || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ').trim();
  m[2].split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean).forEach((block) => {
    const lines = block.split('\n');
    const head = lines[0].replace(/\s*\([^)]*\)\s*$/, '').trim();
    const body = lines.slice(1).join('\n').trim();
    const idx = aspects.findIndex((a) =>
      (norm(a.text) && norm(a.text) === norm(head)) ||
      (norm(a.label) && norm(a.label) === norm(head)));
    if (idx >= 0 && !helps[idx]) helps[idx] = body;
  });
  const before = notes.slice(0, m.index);
  const after = notes.slice(m.index + m[0].length);
  const cleaned = (before + '\n' + after).replace(/\n{3,}/g, '\n\n').trim();
  return { notes: cleaned, helps: helps };
}
// [FN:openAspectHelp]
function openAspectHelp(idx) {
  const a = $$('.aspect')[idx];
  if (!a) return;
  aspectHelpIdx = idx;
  const label = ($('.aspect-label', a).value || '').trim();
  $('#aspectModalTitle').textContent = 'Aspecto 0' + (idx + 1) + (label ? ' — ' + label : '');
  const ta = $('#aspectHelpText');
  ta.value = aspectHelp[idx] || '';
  ta.readOnly = mode === 'view';
  openModal($('#aspectModal'));
  if (mode === 'edit') setTimeout(() => { try { ta.focus(); } catch (e) {} }, 30);
}
// [FN:wireAspectHelp]
function wireAspectHelp() {
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('.aspect-ib');
    if (!b) return;
    openAspectHelp(parseInt(b.dataset.aspect, 10) || 0);
  });
  $('#aspectModalClose').addEventListener('click', closeModals);
  $('#aspectModal').addEventListener('click', (e) => { if (e.target === e.currentTarget) closeModals(); });
  $('#aspectHelpText').addEventListener('input', () => {
    if (aspectHelpIdx < 0 || mode === 'view') return;
    aspectHelp[aspectHelpIdx] = $('#aspectHelpText').value;
    scheduleSave();
  });
}

// [FN:wireInfo]
function wireInfo() {
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('.ib[data-info]');
    if (!b) return;
    openInfo(b.dataset.info);
  });
  const sb = $('#syncInfoBtn');
  if (sb) sb.addEventListener('click', () => openInfo('sync'));
  $('#infoModalClose').addEventListener('click', closeModals);
  $('#infoModal').addEventListener('click', (e) => { if (e.target === e.currentTarget) closeModals(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModals(); });
}

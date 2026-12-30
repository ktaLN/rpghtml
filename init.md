# Multipunk — Fichas (Fate Modificado)

App estático (HTML/CSS/JS puro) de fichas de RPG com Firebase Realtime Database e criptografia no navegador.
Produção: https://ktaln.github.io/rpghtml/Fichas%20m%C3%BAltiplas.html (publicar só com “push” explícito).

## Como rodar localmente

```bash
cd /data/data/com.termux/files/home/rpg-html
python3 -m http.server 8765 --bind 127.0.0.1   # fechar depois dos testes
```
Abrir http://127.0.0.1:8765/Fichas%20m%C3%BAltiplas.html
Senha do mestre: `mestre123`.

## Estrutura

- `Fichas múltiplas.html` — única página do app (âncoras `<!-- [SEC:...] -->` em cada região; ordem dos CSS/JS importa).
- `css/` — CSS dividido por área, carregado nesta ordem:
  `base.css`, `sheet.css`, `inventory.css`, `overlays.css`, `responsive.css`, `map.css`, `print.css`, `gate.css`.
- `js/` — JS dividido por área, carregado nesta ordem:
  `map.js`, `colorwheel.js`, `core.js`, `sheet.js`, `stunts.js`, `inventory.js`, `view.js`, `ui.js`, `rolls.js`, `data.js`, `wire.js`, `cloud.js`, `gate.js`, `init.js`.
  Todos usam o mesmo escopo global (scripts clássicos); não reordenar sem conferir dependências de carga.
- `dice/` — estilo e script do rolador visual (`css-dice-roller.js`, `style.css`).
- `sw.js` — service worker network-first; `CACHE` e `PAGES` precisam listar todo CSS/JS novo.
- `Leitor pré sessão.html` — leitor standalone de sessão exportada.
- `index.html` — redireciona para `Fichas múltiplas.html`.

## Âncoras (para editar rápido com grep)

- HTML: `<!-- [SEC:NOME] -->` antes de cada bloco (ex.: `[SEC:STUNTS]`, `[SEC:MAP]`, `[SEC:MODAL:STUNT]`).
- CSS: `/* [SEC:ÁREA] */` antes de cada seção e `/* [UI:slug] comentário */` em blocos soltos.
- JS (fichas): `// [SEC:ÁREA]` por seção e `// [FN:nomeDaFuncao]` antes de cada função de topo; dentro de `wire()`: `// [WIRE:ÁREA]`.
- JS (mapa): `// [FN:nome]` (2 espaços) e `// [SEC:MAP:ÁREA]`; entrada `// [SEC:MAP]`.
- Cache-bust: `?v=NN` nos links/scripts do HTML e `const CACHE = 'rpg-local-vNN'` no `sw.js`; subir juntos.

## Decisões

- Dados na nuvem: `/rolls` (pool, últimas 20, expiram em 15 min), `/public/rollColors`, `/public/map` (`{v,at,data}` JSON do mapa), `/public/mapView` (`{follow,x,y,z,at}` câmera sincronizada: mestre publica a ~30 Hz, players reproduzem por interpolação com ~80 ms de atraso, EventSource + fallback de polling 350 ms), `/public/lasers/{id}` (`{color,pts,at,done}` rastro laser temporário dos players, some sozinho ~550 ms após soltar), `/revs`/`/blobs` (fichas criptografadas), `/meta`.
- Regras RTDB de `/public` incluem validação de `map`, `mapView` e `lasers`; `/rolls` exige `groups`.
- Mapa: estado `{tokens:{playerId:{x,y}}, npcs:[{id,name,text,color,size,x,y}], layers:[{id,name,visible,strokes:[...]}], fog:[...]}` (ordem do array: base→topo; a lista do painel mostra de cima para baixo; `activeLayerId` é local, não serializado, com fallback para o topo). Camadas estilo Photoshop/Krita (`MAX_LAYERS = 24`): o que se desenha vai para a camada ativa; o botão de camadas (`#mapLayersBtn`, ícone de quadrados empilhados, só mestre) abre `#mapLayersModal` com nova camada (vazia no topo e já ativa), tocar no nome para ativar, olho (mostrar/esconder), lápis (renomear via `prompt`), setas (ordem) e lixeira (apaga com desfazer; se for a última sobra “Mapa (base)” vazia). Com `tool === 'select'` e camada ativa visível e não vazia aparece a moldura `drawLayerFrame` (arrastar dentro move; cantos redimensionam em escala uniforme; alça no topo gira em torno do centro; gesto `layerxf`; ao soltar grava e faz `pushUndo`/`saveMap`; toque simples seleciona objeto sob o dedo). `rect`/`text` podem ter `rot` (radianos; rect gira em torno do centro, text em torno de `(x,y)`); `text` tem `fs` (6–200, padrão `TEXT_SIZE`). Seleção livre, laço, borracha e `Delete` agem só na camada ativa; camada escondida não aparece nem é editável; tokens/NPCs/fog ficam fora das camadas. Migração em `cleanState`: cena antiga com `strokes` vira camada “Mapa (base)” e `fog` vai para `state.fog`; total de traços + fog ≤ `MAX_STROKES` (`countStrokes`). Seleção livre do mestre pega traços da camada ativa e tokens (PJ/NPC) e move em conjunto. Tokens têm diâmetro `0.8 m` em unidades de mundo (PJ) e `size` em metros para NPCs (0,2–8 m, padrão 0,8), escalando com o zoom. Traços `line`/`rect`/`text` guardam cor `c`; `rect` pode ter `fill` (mesma cor do traço quando “Preencher retângulo” está ativo). Área escondida dos players é `{k:'fog',x,y,w,h}` em `state.fog` (mestre vê translúcido; players, bloco cinza opaco e sem tokens/textos ancorados dentro). A ferramenta Desfog (`unfog`, tecla U) recorta o fog com um retângulo, dividindo-o em até 4 retângulos restantes. Cena JSON (`versao: 2`) exporta/importa `layers` + `fog`; **Adicionar** sempre cria camada(s) nova(s) no topo com os desenhos importados (nome do arquivo quando a cena é antiga) e a deixa ativa, sem misturar na atual (mescla tokens/NPCs/fog); **Substituir** troca tudo; player só vê camadas visíveis e não tem controles de camada. Barra do mapa no layout ibis Paint X: botão da ferramenta atual (`#mapToolBtn`) abre `#mapToolPop` em grade 2 colunas com ícone + rótulo (os botões mantêm `data-map-tool` e `data-map-master`/`data-map-player`), cor (`#mapColorWrap`, popup com seletor + grossura + preencher), desfazer, refazer, camadas (`#mapLayersBtn`) e menu `⋯` (centralizar, por PJ, câmera, NPCs, importar/salvar cena, apagar tudo). Seletor de cor reutilizável em `js/colorwheel.js` (`MPColorPicker`): presets em grade + 15ª peça RGB que abre/fecha o quadrado de saturação/brilho + barra de matiz + hex; usado na cor do nome (rolagens), no NPC e no traço. Para players, a barra tem três ferramentas: `move` (arrasta a câmera e o próprio token, sem laser), `pointer` (tecla P, só laser; botão `data-map-player`) e `ruler` (régua); o mestre não vê o botão de ponteiro. Zoom 0.1–3; atalhos em `onKeyDown` (map.js) e `wireShortcuts` (init.js).
- Façanhas: `{label,text,cool,cd}`; `cool` = turnos de recarga, `cd` = contagem ativa (0 = pronta).
- Testes de UI/CDP devem neutralizar salvamento quando forem só visuais (`clearInterval(pollTimer); scheduleSave=function(){}; cloudSave=function(){};`) e restaurar dados reais ao fim (ex.: `/public/map`).

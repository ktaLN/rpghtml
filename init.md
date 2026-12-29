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
  `map.js`, `core.js`, `sheet.js`, `stunts.js`, `inventory.js`, `view.js`, `ui.js`, `rolls.js`, `data.js`, `wire.js`, `cloud.js`, `gate.js`, `init.js`.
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

- Dados na nuvem: `/rolls` (pool, últimas 20, expiram em 15 min), `/public/rollColors`, `/public/map` (`{v,at,data}` JSON do mapa), `/public/mapView` (`{follow,x,y,z,at}` câmera sincronizada do mestre; players recebem por EventSource streaming com fallback de polling 350 ms e interpolam a câmera), `/revs`/`/blobs` (fichas criptografadas), `/meta`.
- Regras RTDB de `/public` incluem validação de `map` e `mapView`; `/rolls` exige `groups`.
- Mapa: estado `{tokens:{playerId:{x,y}}, npcs:[...], strokes:[...]}`; seleção livre do mestre pega traços e tokens (PJ/NPC) e move em conjunto. Área escondida dos players é um traço `{k:'fog',x,y,w,h}` em `strokes` (mestre vê translúcido; players, bloco cinza opaco e sem tokens/textos ancorados dentro). A ferramenta Desfog (`unfog`, tecla U) recorta o fog com um retângulo, dividindo-o em até 4 retângulos restantes. Zoom 0.1–3; atalhos em `onKeyDown` (map.js) e `wireShortcuts` (init.js).
- Façanhas: `{label,text,cool,cd}`; `cool` = turnos de recarga, `cd` = contagem ativa (0 = pronta).
- Testes de UI/CDP devem neutralizar salvamento quando forem só visuais (`clearInterval(pollTimer); scheduleSave=function(){}; cloudSave=function(){};`) e restaurar dados reais ao fim (ex.: `/public/map`).

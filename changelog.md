# Changelog

- 2026-12-26: Mapa da mesa com grade, tokens, desenho, borracha, régua, NPCs, cena JSON e modo Ficha/Mapa.
- 2026-12-26: Cabeçalho com voltar em ícone, modo edição/visualização em ícone, Ficha/Mapa compacto e anotações em tela cheia.
- 2026-12-27: Façanhas em quadros separados com popup de edição e contador de recarga; seleção livre no mapa move desenhos e tokens; chat dos dados expira rolagens com mais de 15 min.
- 2026-12-28: Código dividido em CSS/JS por área, âncoras `[SEC]`/`[FN]`/`[WIRE]`/`[UI]` e `init.md` para edições mais rápidas.
- 2026-12-28: Mapa com zoom out até 10%, ferramenta Esconder dos players (fog) e atalhos de teclado (ferramentas, desfazer/refazer, salvar, zoom, Esc/Delete).
- 2026-12-28: Atalhos do mapa: Espaço (segurar) mover, B desenhar, V selecionar, L linha, R retângulo, T texto, E apagar, O esconder, I régua.
- 2026-12-28: Botão no mapa para apagar somente as áreas escondidas (fog), com desfazer.
- 2026-12-28: Barra do mapa reorganizada em duas faixas: ferramentas (9) + histórico/grossura contextual + menu ⋯ com o resto.
- 2026-12-28: Fog esconde de fato tokens e textos ancorados na área escondida (mesmo com zoom afastado).
- 2026-12-28: Modo Sincronizar câmera: mestre publica a câmera em /public/mapView e os players seguem (arrastar/zoom bloqueados enquanto seguem).
- 2026-12-28: Câmera sincronizada fluida (EventSource + interpolação, publicação ~20 Hz) e ferramenta Desfog (retângulo que revela o fog) no lugar de apagar tudo.
- 2026-12-29: Tokens em escala de mundo (~0,8 m), centralizar por PJ no menu ⋯, seletor de cor com presets + 15ª peça (quadrado saturação/brilho + barra de matiz) nos modais de cor do nome, de NPC e do traço, tamanho de NPC em metros, cor do traço e preenchimento do retângulo, importar cena com Adicionar/Substituir, câmera sincronizada a ~30 Hz com atraso/interpolação e ponteiro laser dos players.
- 2026-12-29: Mapa: botão Ponteiro (laser) com ícone de dedo apontando, separado de Mover e Régua para os players; Mover arrasta a câmera (e o próprio token) sem disparar laser junto.
- 2026-12-29: Mapa com camadas estilo Photoshop/Krita (painel de camadas, nova/olho/renomear/ordem/lixeira, importar sempre em camada nova, moldura com alças para mover/redimensionar/girar a camada ativa, cenas JSON v2) e barra no layout do ibis Paint X (ferramenta atual abre grade de ferramentas, cor, desfazer, refazer, camadas e menu).
- 2027-01-01: Mapa no celular: botões da barra, grade de ferramentas, menu, painel de camadas e seleção com alvos de toque maiores (até 44 px), mais espaçamento e folga das beiradas.

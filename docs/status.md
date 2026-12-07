# Estado — 2026-12-07 (branch `discus`, sin push)

## Qué hay
- **Ingesta**: NABSA (PDF diario, con las 5 ediciones online como backfill) y MAGyP (lista de 15 días por buque y agregados semanales). Es idempotente por hash de contenido y cada contenido distinto es una versión inmutable en D1. En R2 solo van los originales de MAGyP.
- **Historia** (`src/history.ts`, migración 0003): cada reporte nuevo se compara con el anterior y quedan eventos (zarpó, llegó, atracó, ETA movido, toneladas, baja). Con eso:
  - toneladas zarpadas por semana (lunes a domingo) por terminal, producto, exportador, destino o puerto, contra lo "cargado" que publica MAGyP;
  - congestión por terminal: quién espera y desde cuándo, espera real llegada → atraque, días de cola (toneladas a 7 días ÷ ritmo de MAGyP de la semana pasada) y confiabilidad del ETA.
- **Terminales en orden de río** (`src/terminals.ts`), de Timbúes a Arroyo Seco, por localidad y con operador. El orden sale de la tabla de BCR (solo como referencia local). Con BCR confirmé que "COFCO INTL. NORTH/SOUTH BERTH" de NABSA es COFCO Timbúes (mismo buque, mismas 210.000 t).
- **App web** (`web/`): React con componentes estilo shadcn/ui, el design system y la maqueta aprobados. La sirve el mismo Worker como assets sobre `/api/*`.
  - Banda del río con alongside / arrived / expected, los cambios desde el reporte anterior (clic para filtrar) y la mezcla de cargas. **Los porcentajes salen de las toneladas del line-up** (redondeo por mayor resto, suman 100).
  - Vistas: qué cambió, line-up (filtro, CSV, link al PDF), río, semana y nota semanal.
  - Capturas: `docs/img/page.png` y `docs/img/river.png`, con datos reales de NABSA del 04/12.
- **Nota semanal** (`src/note.ts`): el Worker arma hechos numerados `[F#]`, un modelo Claude por Vercel AI Gateway (AI SDK, `anthropic/claude-sonnet-5.5`) escribe citándolos, y un validador rechaza la nota si algún número no está en el hecho citado. Un reintento; si vuelve a fallar no se guarda nada.
- **MCP** (`/mcp`, Bearer): 13 herramientas. Nuevas: `lineup_window` (con `compare_to: previous_week`), `weekly_flows`, `congestion`, `shippers`, `nabsa_vs_magyp` (por buque) y `weekly_note`.
- **Tests**: 30 en workerd (ingesta, diff, historia, congestión, API, nota con modelo simulado, MCP). `tsc` limpio en el Worker y en `web/`.

## Qué está publicado
- **Repo público:** https://github.com/JoanDuarte/grain-lineups (rama `main`). Antes de publicar saqué de la historia unos valores de ANTARES que había en un test y pasé la autoría al email noreply de GitHub.
- **App pública:** https://grain-lineups.joanduarte.workers.dev. Muestra la página, `/api/*` y `/mcp` con token (secret `MCP_TOKEN`, guardado en el llavero de macOS como `grain-lineups-mcp`). Es de solo lectura: no tiene cron ni `/ingest`. Pendiente de deploy: el código ya reemplaza el token por OAuth con Entra ID (docs/auth.md); al desplegar hay que cargar los tres secrets `OIDC_*` y borrar `MCP_TOKEN`.
- **Cron privado `grain-lineups-cron`:** corre lunes a viernes a las 21 UTC, solo NABSA y MAGyP, y escribe la nota los viernes. No tiene workers.dev, rutas ni preview, y `fetch` devuelve 404. Lo verifiqué con la API de Cloudflare y con el error 1042 que da su URL.
- Los dos Workers usan el mismo D1. Ninguno de los dos bundles incluye el código de Williams.
- **Primera corrida (07/12):** 5 ediciones de NABSA (Circ. 223 a 227), MAGyP con los originales en R2, y la primera nota semanal real.

## Un hallazgo
El Excel de 15 días de MAGyP del 02/12 trae los totales al día, pero la hoja de buques no se actualizó: suma 99.500 t de trigo en San Lorenzo contra 1.239.205 t en la hoja de totales del mismo archivo, y es casi toda maíz, como una lista de otra época del año. Solo 10 de sus 166 buques están en NABSA. Ahora el adapter guarda los buques solo si suman lo mismo que los totales (con un margen del 25 %). Si no, guarda solo los totales y lo dice en la etiqueta. `nabsa_vs_magyp` avisa cuando no hay lista de buques que sirva.

## Pendientes conocidos
- La historia empieza con el primer reporte guardado: la comparación semana contra semana y la congestión mejoran a medida que el cron junta días.
- El río es un esquema por localidad, sin coordenadas ni km de la Hidrovía (Overpass no respondió; está anotado).
- El cruce entre reportes es por nombre de buque; el registro de IMO arranca vacío.
- El estado de cada buque se infiere de las columnas de timing, sin AIS.

# Estado — 2026-12-07 (branch `discus`, sin deploy ni push)

## Qué anda
- **Ingesta** (Worker + Cron `0 21 * * 1-5`):
  - **NABSA**: el PDF diario se parsea con `unpdf` dentro de workerd. Se bajan las 5 ediciones online, así que hay backfill del 30/11 al 04/12.
  - **MAGyP**: la lista de 15 días por buque y los agregados semanales.
  - La ingesta es idempotente por hash de contenido.
  - Lo probé en vivo con `wrangler dev`, tanto con el cron como con `POST /ingest`.
- **Versionado**:
  - Cada contenido distinto es una versión inmutable en D1.
  - En R2 solo se guardan los originales de MAGyP. De NABSA quedan hash, URL y fecha.
- **Terminales**: cada terminal tiene un nombre canónico por puerto (`normTerminal`, en core.ts), y el original queda en `terminal_raw`. Por ejemplo, RENOVA-NORTH pasa a RENOVA NORTH, DREYFUS/LDC TIMBUES a LDC TIMBUES, y "PIER 6 - QQN TERMINAL" a BERTH 6.
- **IMO**: ninguna fuente lo publica. Agregué la tabla `vessels` (nombre → IMO), que se une en las consultas, y `vessel_history` acepta IMO. Arranca vacía y se carga a mano, desde una fuente que se pueda usar.
- **Página web `/`**:
  - Muestra el line-up de hoy en Gran Rosario (San Lorenzo + Rosario).
  - Lista qué cambió desde el reporte anterior: zarpados, llegados, nuevos, ETA/ETB movidos (con posible typo de mes), toneladas y bajas.
  - Al pie, el programa de 15 días de MAGyP.
  - Con `?ports=BAHIA%20BLANCA` se ve otro puerto, y con `&all=1` se incluye la carga no agrícola.
  - La captura está en `docs/img/page.png`, sacada con datos reales de NABSA del 04/12.
- **MCP `/mcp`**:
  - Exige `Authorization: Bearer <MCP_TOKEN>`, un secreto de wrangler (en local va en `.dev.vars`). Sin el secreto configurado responde 401.
  - Tiene 7 herramientas. `changes_since_last_report` acepta `ports`, así que "qué cambió en Rosario" tiene respuesta directa.
- **BCR**: no se ingiere. Su line-up está "elaborado sobre la base de datos de NABSA", así que es un duplicado. Además no tiene términos de uso, solo "Todos los derechos reservados". Está documentado en docs/sources.md.
- **Williams/ANTARES**: sigue solo en local, como control interno.
- **Tests**:
  - 20 tests en workerd: página, auth del MCP, terminales, diff por puerto y ingesta.
  - Desde un clon limpio se saltean los que necesitan los crudos de NABSA o los datos de ANTARES.
  - `tsc` limpio.

## Cómo verlo en local
```sh
npm install && npm test
npm run db:migrate && cp .dev.vars.example .dev.vars && npm run dev
curl -X POST -H "authorization: Bearer local-dev-token" localhost:8787/ingest
open http://localhost:8787
# MCP: http://localhost:8787/mcp  con header  Authorization: Bearer local-mcp-token
```
Si el puerto 8787 está ocupado: `npx wrangler dev --port 8799`.

## Qué hace falta para desplegar
Están en `docs/deploy.md`:
1. `wrangler d1 create`, y pegar el id en `wrangler.jsonc` en lugar de `REPLACE_WITH_D1_DATABASE_ID`.
2. `wrangler r2 bucket create` y `wrangler d1 migrations apply --remote`.
3. `wrangler secret put MCP_TOKEN`, y opcionalmente `INGEST_TOKEN`.
4. `wrangler deploy`.
5. Hay que decidir si la página `/` queda pública (muestra datos de NABSA y MAGyP con atribución) o va detrás de Cloudflare Access.
6. Para usar el MCP como conector de claude.ai hace falta OAuth. Con token Bearer anda en Claude Code, en el Inspector y en scripts.

## Pendientes conocidos
- El cruce entre reportes es por nombre de buque, y el registro de IMO arranca vacío.
- Los alias de terminales cubren los puertos de los fixtures. Algunos muelles de NABSA sin un mapeo seguro conservan su nombre, por ejemplo COFCO INTL. NORTH/SOUTH BERTH.
- El estado de cada buque se infiere de las columnas de timing, sin confirmación por AIS.

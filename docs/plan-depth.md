# Plan: profundidad de negocio (7 días)

**Objetivo:** que el proyecto deje de ser "un parser con tabla" y responda lo que pregunta una mesa de granos un lunes a la mañana:
- ¿Hay cola en mi terminal?
- ¿Cuánto salió esta semana contra la anterior?
- ¿Quién está cargando qué y adónde?
- ¿Los números oficiales cuadran con los de la agencia?

Lo difícil de copiar en 10 minutos no es la UI. Es el conocimiento del dominio que va adentro:
- las referencias de ETA, que no son todas el mismo punto;
- los kilómetros del río;
- que MAGyP agrupa subproductos;
- que un barco que desaparece estando atracado zarpó;
- y la verificación de cada número.

## Qué datos hay de verdad (verificado hoy)

| Dato | ¿Existe? | Detalle |
|---|---|---|
| Historial NABSA | **Casi nada** | El sitio guarda solo 5 ediciones. Wayback tiene unas 5 copias sueltas (2016–2024). El historial hay que **acumularlo desde ahora**. |
| Historial MAGyP | **Viejo** | Los archivos se sobrescriben cada semana. Los históricos (`000010_Históricos`) ya no están online. Wayback tiene unos 290 PDF semanales de 2016–2020: sirven para estacionalidad, no para "la semana pasada". |
| Historial BCR | Sí, desde 2009 | Unas 900 páginas de `buques_YYYYMMDD.xls` por terminal × producto. **Pero** está elaborado con datos de NABSA y dice "Todos los derechos reservados". **Decisión de Joan** (ver abajo). |
| Exportador y destino | **Sí** | NABSA trae `Charterer` (BUNGE, CARGILL, COFCO, LDC, CEFETRA…: 32 en el reporte del 04/12) y país de destino (52). En 123 de 292 filas el charterer viene vacío, sobre todo en carga no agrícola. |
| Fecha de llegada | Sí | `AT REC dd/mm` / `AT ROADS`. La fecha de atraque se infiere del primer reporte en que el barco figura atracado: necesita snapshots diarios. |
| Cargado por terminal/semana | Sí | La planilla semanal de MAGyP trae lo "cargado" por muelle. Hoy solo la última semana; se acumula con el cron. |
| Coordenadas / km de río | **No en las fuentes** | Hay que armar a mano unas 40 terminales, con lat/lon de OpenStreetMap (ODbL, con atribución) y el km de la Hidrovía de fuentes públicas, citando cada una. |

**Consecuencia:** casi todo lo "histórico" depende de que el cron corra todos los días a partir de ya. Cada día sin correr es un día de historia perdido para siempre, porque NABSA no deja más de 5 ediciones.

## Qué sumo (y por qué agrega profundidad)

1. **Semana a semana.** Toneladas que salieron por semana, por terminal, producto, exportador y destino, contra la semana y el mes anterior.
   - "Salió" = posición que desaparece del line-up estando atracada. Eso ya está en el diff.
   - Se cruza con lo "cargado" que publica MAGyP para el mismo muelle: dos mediciones independientes de lo mismo.
2. **Congestión por terminal.** Tres señales que una mesa usa para estimar demoras (demurrage):
   - **Espera real:** días entre la llegada (AT) y el atraque, a partir de los snapshots.
   - **Días de cola:** toneladas en cola (arribados + esperados ≤ 7 días) ÷ ritmo de carga de la semana pasada según MAGyP.
   - **Confiabilidad del ETA:** desvío medio de los ETA por terminal.
3. **Mapa del Paraná.** Esquema vertical del río por km (Timbúes km ~470 → Arroyo Seco km ~395), con cada terminal, sus barcos y toneladas por estado y su nivel de cola. Bahía Blanca y Necochea van como recuadros.
   - Elijo esquema y no un mapa de tiles: así piensa el río la gente de operaciones, se lee mejor y no depende de un proveedor de mapas.
   - Lat/lon queda guardado por si después se quiere un mapa real.
4. **NABSA vs MAGyP a nivel buque.** Marca barcos que están en una fuente y no en la otra, o con otra cantidad o terminal. La herramienta de hoy solo compara totales por puerto.
   - Ojo: MAGyP compila datos de agencias, así que no es 100 % independiente, y eso se dice en la nota.
5. **Nota semanal escrita por IA, con cada número verificado.**
   - El Worker arma un JSON de hechos con id: `[F12] <terminal>: <t> de trigo, <variación> s/s` (formato ilustrativo).
   - Claude redacta la nota citando `[F12]`.
   - Un validador rechaza la nota si algún número del texto no coincide con un hecho citado.
   - La nota se guarda versionada y se puede pedir por MCP.
   - Esta es la parte "AI engineering" seria: generación con fuentes y control automático, no un resumen libre.
6. **MCP más rico:**
   - `lineup_window` ("¿qué barcos cargan harina de soja en los próximos 7 días?"), con `compare_to: previous_week`;
   - `weekly_flows`, `congestion`, `shippers`;
   - `nabsa_vs_magyp`, `weekly_note`.
   - Las descripciones explican las trampas: referencia del ETA, que MAGyP agrupa subproductos y la cobertura de datos.
7. **Diseño:** front en React con shadcn/ui, servido como assets del mismo Worker, sobre endpoints JSON. Aplico el design system y la maqueta aprobados cuando me los pases. Los porcentajes de la barra de cargas salen de la API (participación por producto en toneladas), nunca fijos.

## Orden en 7 días

| Día | Entregable |
|---|---|
| 1 | Historia: tabla `weekly_flows` (semana × terminal × producto × exportador × destino), a partir de los diffs, más el cargado de MAGyP. API JSON. Dejar el cron corriendo a diario (ver decisión 1). |
| 2 | Congestión: espera real, días de cola y confiabilidad del ETA. Tests con los snapshots reales del 30/11 al 04/12. |
| 3 | Registro de terminales (km, lat/lon, operador, fuente citada) y componente del esquema del Paraná. |
| 4 | Front con shadcn/ui y el design system: Hoy · Cambios · Río · Semana. Barra de cargas con datos. |
| 5 | Herramientas MCP nuevas y NABSA vs MAGyP por buque. |
| 6 | Nota semanal con citas y validador, con tests: un número inventado tiene que hacer fallar la nota. |
| 7 | Pulido, capturas, README y guion de video actualizados, revisión de términos. |

**Riesgo honesto:** con el historial que existe hoy, la comparación semanal arranca con 1–2 semanas reales y la mensual no existe hasta dentro de 4 semanas. La UI y la nota tienen que mostrar la cobertura ("datos desde 30/11") en vez de inventar una base de comparación.

## Decisiones que necesito de Joan

1. **Acumular historia ya:** ¿despliego solo el cron (Worker privado, página detrás de Access), o lo dejo corriendo en local con una tarea diaria? Sin esto, el día 7 la historia sigue siendo de 2 semanas.
2. **BCR 2009–2026:** ¿le escribimos a BCR para pedir permiso? Mientras tanto, la opción segura es no usarlo. La alternativa es usarlo solo en local como base estacional sin publicarlo, igual que Williams.
3. **Nota con IA:** ¿API key de Anthropic propia para el demo? (Modelo configurable, por defecto `claude-sonnet-5-5`.)

## Qué queda afuera

- Predicción de precios o de fletes.
- AIS para confirmar posiciones (licencias pagas).
- Altura del río y calado (INA): muy relevante para cuánto carga un barco, pero es otra fuente y otra revisión de términos. Es lo primero que agregaría después.
- Santos y Paranaguá.
- OAuth para el conector de claude.ai.
- Los PDF de MAGyP 2016–2020: solo si sobra tiempo, para estacionalidad.
- Williams sigue solo en local y no aparece en nada publicado.

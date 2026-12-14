# Sources: what we fetch, what we keep, what we may republish

Reviewed 2026-12-07. This is a reading of public terms, not legal advice. Re-check before publishing a dataset.

| Source (agency) | Fetched from | robots.txt | Terms found | Raw file in R2 (private) | Raw file republished | Derived rows exposed (MCP/API) | Cron |
|---|---|---|---|---|---|---|---|
| **NABSA** daily vessel line-up (PDF) | `nabsa.com.ar/assets/vessel_{update,prior1..4}.pdf` | none (404) | Footer: "Property of Agencia Marítima Nabsa S.A. All rights reserved." PDF: "supplied as an additional and free service to our clients… cannot be held liable… for the further handling of the information" | **no**: sha256, URL and date only | **no** | yes, normalised facts with attribution | on |
| **ANTARES** line-up, via **Williams Agroservicios** (xlsx, sheet `ANTARES`) | `www1.williamsagroservicios.com.ar/files/vapores/YYYY-MM-DD.xlsx` | `Allow: /` | [Términos](https://www.williamsagroservicios.com.ar/terminos) (updated 2026-09-02): §5 forbids "extracciones automatizadas masivas de contenido sin autorización previa por escrito"; §6: databases belong to Williams, only partial citation of editorial content with source + link is allowed, any other reproduction needs written permission | **no**: sha256, URL and date only | **no** | **no**: local internal cross-check only (decided 2026-12-07) | **off** |
| **MAGyP** (Subsecretaría de Mercados Agropecuarios): "Buques anunciados, próximos 15 días" and "Buques anunciados y cargados" (xlsx) | `magyp.gob.ar/sitio/areas/ss_mercados_agropecuarios/logistica/_archivos/000022_…` | only disallows an unrelated path | No explicit licence found on the pages or files. It is government data published for the public, compiled from shipping agencies ("FUENTES: AGENCIAS MARITIMAS"; the weekly sheet credits NABSA) | yes | yes, with attribution to MAGyP and the agencies (MAGyP fixtures are committed) | yes | on |
| **BCR** (Bolsa de Comercio de Rosario): "Buques a la carga / Carga en buques programada" (HTML summary + xls) | `bcr.com.ar/es/mercados/mercado-de-granos/informacion-comercial/informacion-comercial-0` → `sites/default/files/YYYY-MM/buques_YYYYMMDD.xls` | allows the site, disallows only Drupal internals | No terms of use page found (none linked from the footer or navigation). Every page says "Todos los derechos reservados". The file itself says "Elaborado sobre la base de datos de la agencia marítima NABSA", and the page says "Fuente: NABSA" | not fetched | no | **not ingested** | n/a |

## Policy decisions

- **NABSA (decided 2026-12-07):** Only normalised facts are exposed, with attribution. Raw PDFs are not kept in R2 (even privately) and are not committed; only parsed snapshots in `fixtures/derived/` are committed.
- **Williams/ANTARES (Joan's decision, 2026-12-07):** Local-only internal cross-check for `source_discrepancies`. Never publish raw files, derived rows, or ANTARES data on a public deployment without written permission from Williams (§5 forbids mass automated extraction, §6 restricts database reproduction). Williams' `ANTARES` sheet lags NABSA by about two days and is re-issued unchanged for about two days. Williams' `NABSA` sheet duplicates the previous business day's NABSA line-up and is used only as a local parser oracle, never ingested.
- **MAGyP:** No explicit licence text was found, so we do not claim an open licence. Originals are kept in R2 and committed with attribution to MAGyP and shipping agencies.
- **BCR (reviewed 2026-12-07):** Not ingested. Its summary is derived from NABSA ("Todos los derechos reservados") and adds no independent vessel-level data. Revisit only if BCR publishes reuse terms or an independent vessel-level dataset.
- **IMO numbers:** None of the sources publish them. Fill the `vessels` table only from a source you are licensed to use (charter party, agency nomination, manual lookup), never by scraping commercial AIS or vessel databases whose terms forbid it.
- **Source load:** One cron run per weekday fetches 5 small NABSA PDFs and MAGyP's HTML page plus 2 xlsx files (local Williams fetches 1 to 7 requests walking back to the latest business day).

## Attribution string for any published output

> Line-up data: Agencia Marítima NABSA S.A. (nabsa.com.ar); MAGyP – Subsecretaría de Mercados Agropecuarios (magyp.gob.ar). Normalised by grain-lineups. No warranty; check with the agencies before operational use.

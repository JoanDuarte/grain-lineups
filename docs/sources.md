# Sources: what we fetch, what we keep, what we may republish

Reviewed 2026-12-07. This is a reading of public terms, not legal advice. Re-check before publishing a dataset.

| Source (agency) | Fetched from | robots.txt | Terms found | Raw file in R2 (private) | Raw file republished | Derived rows exposed (MCP/API) | Cron |
|---|---|---|---|---|---|---|---|
| **NABSA** daily vessel line-up (PDF) | `nabsa.com.ar/assets/vessel_{update,prior1..4}.pdf` | none (404) | Footer: "Property of Agencia Marítima Nabsa S.A. All rights reserved." PDF: "supplied as an additional and free service to our clients… cannot be held liable… for the further handling of the information" | **no**: sha256, URL and date only | **no** | yes, normalised facts with attribution | on |
| **ANTARES** line-up, via **Williams Agroservicios** (xlsx, sheet `ANTARES`) | `www1.williamsagroservicios.com.ar/files/vapores/YYYY-MM-DD.xlsx` | `Allow: /` | [Términos](https://www.williamsagroservicios.com.ar/terminos) (updated 2026-09-02): §5 forbids "extracciones automatizadas masivas de contenido sin autorización previa por escrito"; §6: databases belong to Williams, only partial citation of editorial content with source + link is allowed, any other reproduction needs written permission | **no**: sha256, URL and date only | **no** | **no**: local internal cross-check only (decided 2026-12-07) | **off** (`ENABLED_SOURCES`) |
| **MAGyP** (Subsecretaría de Mercados Agropecuarios): "Buques anunciados, próximos 15 días" and "Buques anunciados y cargados" (xlsx) | `magyp.gob.ar/sitio/areas/ss_mercados_agropecuarios/logistica/_archivos/000022_…` | only disallows an unrelated path | No explicit licence found on the pages or files. It is government data published for the public, compiled from shipping agencies ("FUENTES: AGENCIAS MARITIMAS"; the weekly sheet credits NABSA) | yes | yes, with attribution to MAGyP and the agencies (MAGyP fixtures are committed) | yes | on |

## Decisions applied in the code

- **Only derived data is stored for NABSA and Williams.** `Adapter.redistributeRaw = false` means the original file is not written to R2. D1 keeps its sha256, URL and fetch time, so a version can still be matched to the file the agency published. MAGyP originals do go to R2. No endpoint serves R2 objects.
- **NABSA**: facts such as vessel, berth, ETA and tonnage are reproduced with attribution. The PDF is never stored or republished. Raw PDFs are not committed (`fixtures/raw/` is git-ignored). Only the parsed NABSA snapshots in `fixtures/derived/` are committed.
- Decided 2026-12-07: NABSA originals are **not** kept in R2, not even privately. Raw NABSA/Williams files stay out of the repo, and tests use the derived snapshots. MAGyP originals are committed with attribution and stored in R2.
- **Williams/ANTARES: local-only internal cross-check (Joan's decision, 2026-12-07).** Nothing from Williams is published: no raw files, no derived rows in the repo, no rows on a public MCP. The adapter stays in the code so `source_discrepancies` can be run locally against NABSA, but the cron never runs it (`ENABLED_SOURCES = "nabsa,magyp"`), so a deployed instance has no ANTARES rows to serve. Its parsed snapshots (`fixtures/derived/williams_*.json`) are git-ignored, and the cross-agency tests skip without them. Do not add `williams` to `ENABLED_SOURCES` on any public deployment unless Williams gives written permission (§5 forbids massive automated extraction, §6 restricts reproduction of their databases).
- **Williams' `ANTARES` sheet** is re-issued unchanged for about two days, and it lags NABSA by about two days. Versions are deduplicated by content, so a re-issue is not a new version.
- **Williams' `NABSA` sheet** is the previous business day's NABSA line-up, verified row by row against the PDFs. It is not ingested (it would duplicate NABSA and fake agreement in the discrepancy tool). Tests use it only as an oracle for the PDF parser.
- **MAGyP**: no licence text was found. We do not claim an open licence. We attribute "MAGyP – Subsecretaría de Mercados Agropecuarios, con datos de agencias marítimas" and link the source page.
- **Load on the sources**: one cron run per business day (`0 21 * * 1-5`). NABSA = 5 small PDFs, Williams = 1 to 7 requests walking back to the latest business day, MAGyP = 1 HTML page + 2 xlsx. Ingestion is idempotent by sha256, so re-runs store nothing new.

## Attribution string for any published output

> Line-up data: Agencia Marítima NABSA S.A. (nabsa.com.ar); MAGyP – Subsecretaría de Mercados Agropecuarios (magyp.gob.ar). Normalised by grain-lineups. No warranty; check with the agencies before operational use.

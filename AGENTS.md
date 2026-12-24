# grain-lineups

Goal: show commodity trading firms that Joan understands grain line-ups and builds tools that run on their own.

Check: `npm run check`. Code changes follow jdstack's `poteto-mode`. If `~/.agents/skills/poteto-mode/SKILL.md` is missing or has no `orca-harness` beside it, stop and send the person to https://github.com/JoanDuarte/jdstack#install.

- Williams/ANTARES and BCR stay out of everything deployed: both Workers and the AWS load. Never commit raw NABSA or Williams files, or ANTARES figures in tests or docs. Review a new source's terms in `docs/sources.md` before you add it.
- Never loosen the weekly-note validator (`src/note.ts`), the graders (`evals/grade.ts`) or `evals/golden.json` to make a note pass. Fix the prompt or the facts.
- CI skips the model smoke test when its token is not set, so a prompt change needs a local run (`docs/evals.md`).
- Merging deploys nothing. Production changes by hand: a Cloudflare or AWS deploy, a rollback, a secret, the weekday cron, a remote write or delete in D1, R2 or KV, or an admin tool on the live MCP (`run_ingest`, `generate_weekly_note`). Steps: `docs/deploy.md` for Cloudflare, `docs/proposals/aws-pasos.md` for AWS.

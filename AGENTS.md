North star: show commodity trading firms that Joan understands grain line-ups and builds tools that run on their own.

Commands: `npm run lint` · `npm run typecheck` · `npm test` · all of them plus the hook guard's test: `npm run check`

- Williams/ANTARES is an internal cross-check only and BCR is never ingested: do not wire either into the cron or the app (docs/sources.md).
- If the weekly note fails the number check, fix the prompt or the facts, never loosen the validator to make it pass.

Production (Cloudflare deploy, secrets, the weekly cron) needs a person's yes, every time.

For code changes, follow `jdstack` (`/poteto-mode` and its playbooks in `.agents/skills/poteto-mode/`).

When running inside Orca (`orca` CLI available), also follow `.agents/harness/orca.md` (vendored from `JoanDuarte/jdstack`, alongside `./claude-code.md` and `./antigravity.md`).

Agents never merge. A person merges in GitHub.

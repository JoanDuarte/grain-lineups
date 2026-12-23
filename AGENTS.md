North star: show commodity trading firms that Joan understands grain line-ups and builds tools that run on their own.

Check: `npm run check`

| Rule | Enforced by |
|---|---|
| Never wire Williams/ANTARES or BCR into deployed Workers or commit raw/Williams fixtures (`docs/sources.md`) | `scripts/invariants.check.mjs` (`npm run check`) |
| Never loosen the weekly-note validator to make a note pass; fix the prompt or facts instead | `test/note.test.ts`, `eval (code)`, `REVIEW.md` |
| Production (Cloudflare or AWS deploy, secrets, weekly cron) needs a person's yes | `scripts/hooks/guard.mjs`, `.claude/settings.json`, `scripts/invariants.check.mjs` |
| Agents never merge; a person merges in GitHub | `scripts/hooks/guard.mjs`, `.claude/settings.json` |

Code changes: follow `jdstack` (`/poteto-mode` and `.agents/skills/poteto-mode/`). Inside Orca (`orca` CLI available), also follow `.agents/skills/orca-harness/SKILL.md`.

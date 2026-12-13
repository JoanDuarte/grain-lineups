# KIT

Which base version each flow skill was copied from, and every change made on purpose to its base text (the text above `## This repo`). No session loads this file; the comparison script in the base repo reads it.

- Base: column holds the base version and the hash that `node scripts/compare.mjs --kit` prints in the base repo at copy time. Update it when you take a new base.
- Variant reason: empty while the text above `## This repo` equals the base. When you change that text on purpose, say why in one line.

| Skill | Base | Variant reason |
|---|---|---|
| change-flow | 0.1.0 cd3af2216f86 | Section 6: `/code-review --comment` posts nothing on a clean PR, so the reviewer itself posts `Clean review: no findings on <sha>`. |
| where-it-goes | 0.1.0 5cffa1e8aba9 | |
| write-agent-piece | 0.1.0 30a13fd2e17d | |
| agent-text-audit | 0.1.0 befa0a715fe5 | |

The skills' `evals/` are copies of the base's and run only in the base (`JoanDuarte/agent-kit`), where the skills load as the `agent-kit` plugin and the graders match `agent-kit:<skill>`. Here the skills load without that namespace, so a run here fails every `fires-*` grader and passes every `quiet-*` grader whatever fired: do not run them here or trust such a result. A copy whose text above `## This repo` equals the base inherits the base's result; a Noted variant has no eval result until the base takes the change.

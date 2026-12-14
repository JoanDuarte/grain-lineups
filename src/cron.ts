import { type Env, runAdapters } from "./ingest.ts";
import { generateWeeklyNote } from "./note.ts";
import { judgeLatestNote } from "./judge.ts";
import { nabsa } from "./adapters/nabsa.ts";
import { magyp } from "./adapters/magyp.ts";
import { cronSummary, log } from "./log.ts";

const SOURCES = [nabsa, magyp];
const FRIDAY_UTC = 5;

export default {
  async fetch() {
    return new Response("not found\n", { status: 404 });
  },
  async scheduled(ctrl, env, ctx) {
    ctx.waitUntil((async () => {
      const t0 = Date.now();
      const ingest = await runAdapters(env, SOURCES);
      log({ event: "cron", cron: ctrl.cron, ...cronSummary(ingest), ms: Date.now() - t0, ingest });
      if (new Date(ctrl.scheduledTime).getUTCDay() === FRIDAY_UTC || ctrl.cron === env.NOTE_CRON) {
        const note = await generateWeeklyNote(env.DB, { apiKey: env.AI_GATEWAY_API_KEY, modelId: env.NOTE_MODEL });
        log({ event: "note", outcome: "error" in note ? "error" : "ok", note });
      }
      const judged = await judgeLatestNote(env.DB, { apiKey: env.AI_GATEWAY_API_KEY });
      if (judged) log({ event: "note_judge", outcome: "error" in judged ? "error" : judged.verdict, ...judged });
    })());
  },
} satisfies ExportedHandler<Env & { NOTE_CRON?: string }>;

// The private, deployed Worker: it only runs the cron. No HTTP surface (every request is 404), no workers.dev,
// no routes, no preview URLs (wrangler.cron.jsonc). It accumulates the history NABSA does not keep online.
import { type Env, runAdapters } from "./ingest.ts";
import { generateWeeklyNote } from "./note.ts";
import { nabsa } from "./adapters/nabsa.ts";
import { magyp } from "./adapters/magyp.ts";

// Hard-coded on purpose: Williams/ANTARES and BCR must never run on Cloudflare, whatever a var says.
// Importing only these two keeps the Williams adapter out of the deployed bundle altogether.
const SOURCES = [nabsa, magyp];

export default {
  async fetch() {
    return new Response("not found\n", { status: 404 });
  },
  async scheduled(ctrl, env, ctx) {
    ctx.waitUntil((async () => {
      const ingest = await runAdapters(env, SOURCES);
      console.log(JSON.stringify({ cron: ctrl.cron, ingest }));
      // Friday's run (and any run on a "note" cron) writes the weekly note once the day's reports are in.
      if (new Date(ctrl.scheduledTime).getUTCDay() === 5 || ctrl.cron === env.NOTE_CRON) {
        const note = await generateWeeklyNote(env.DB, { apiKey: env.AI_GATEWAY_API_KEY, modelId: env.NOTE_MODEL });
        console.log(JSON.stringify({ note }));
      }
    })());
  },
} satisfies ExportedHandler<Env & { NOTE_CRON?: string }>;

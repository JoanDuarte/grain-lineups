// Local dev entry (`npm run dev`): the app with every adapter, including the local-only Williams/ANTARES cross-check.
// Never deployed: wrangler.jsonc's main is src/index.ts, which only knows NABSA and MAGyP.
import { makeApp } from "./index.ts";
import { ADAPTERS } from "./adapters/index.ts";

export default makeApp(ADAPTERS);

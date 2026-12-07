// All adapters, for the local app. The deployed cron (src/cron.ts) imports only nabsa and magyp, so the Williams
// adapter is not even in its bundle.
import type { Adapter } from "../core.ts";
import { nabsa } from "./nabsa.ts";
import { williams } from "./williams.ts";
import { magyp } from "./magyp.ts";

export const ADAPTERS: Record<string, Adapter> = { nabsa, williams, magyp };

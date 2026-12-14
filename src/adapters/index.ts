import type { Adapter } from "../core.ts";
import { nabsa } from "./nabsa.ts";
import { williams } from "./williams.ts";
import { magyp } from "./magyp.ts";

export const ADAPTERS: Record<string, Adapter> = { nabsa, williams, magyp };

import { execFile } from "node:child_process";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import { createAmazonBedrockAnthropic } from "@ai-sdk/amazon-bedrock/anthropic";
import { APICallError, type LanguageModel } from "ai";

const MODELS = {
  "claude-sonnet-5-5": { bedrockId: "global.anthropic.claude-sonnet-5-5", microUsdPerInputToken: 2, microUsdPerOutputToken: 10, callsPerMonth: 40 },
  "claude-opus-5-5": { bedrockId: "global.anthropic.claude-opus-5-5", microUsdPerInputToken: 4, microUsdPerOutputToken: 20, callsPerMonth: 20 },
} as const;
type ModelId = keyof typeof MODELS;
const REGION = "us-east-1", PROFILE = "grain-lineups-eval";
const MAX_OUTPUT_TOKENS = 5000;
// Input tokens the provider adds to what we send, such as the system prompt behind structured output.
const ADDED_INPUT_TOKENS = 2000;
const CAP_MICRO_USD = 5_000_000;
const LOGIN = `run \`aws login --profile ${PROFILE}\``;

export class EvalHaltError extends Error {}

function modelOf(id: string) {
  if (!Object.hasOwn(MODELS, id)) throw new Error(`${id} is not allowed on Bedrock; use ${Object.keys(MODELS).join(" or ")}.`);
  return MODELS[id as ModelId];
}

export function checkBedrockStart(ids: string[]) {
  ids.forEach(modelOf);
  if (process.env.AWS_BEARER_TOKEN_BEDROCK) throw new Error(`AWS_BEARER_TOKEN_BEDROCK is set and would replace the ${PROFILE} login. Unset it, then ${LOGIN}.`);
}

export function openLedger(home = homedir()): DatabaseSync {
  const dir = join(home, ".grain-lineups");
  mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(join(dir, "bedrock.sqlite"), { timeout: 10_000 });
  db.exec("CREATE TABLE IF NOT EXISTS calls (id INTEGER PRIMARY KEY, at TEXT NOT NULL, model TEXT NOT NULL, micro_usd INTEGER NOT NULL) STRICT");
  return db;
}

const usd = (micro: number) => `$${(micro / 1e6).toFixed(4)}`;

function monthUse(db: DatabaseSync, month: string) {
  const rows = db.prepare("SELECT model, COUNT(*) AS calls, SUM(micro_usd) AS micro FROM calls WHERE substr(at, 1, 7) = ? GROUP BY model").all(month) as { model: string; calls: number; micro: number }[];
  return { micro: rows.reduce((total, r) => total + r.micro, 0), calls: (id: string) => rows.find((r) => r.model === id)?.calls ?? 0 };
}

function reserve(db: DatabaseSync, id: string, micro: number): number | bigint {
  const { callsPerMonth } = modelOf(id);
  db.exec("BEGIN IMMEDIATE");
  try {
    const at = new Date().toISOString(), used = monthUse(db, at.slice(0, 7));
    if (used.calls(id) >= callsPerMonth) throw new EvalHaltError(`Bedrock call limit reached: ${callsPerMonth} calls to ${id} this month (UTC).`);
    if (used.micro + micro > CAP_MICRO_USD) throw new EvalHaltError(`Bedrock spend cap reached: ${usd(used.micro)} used this month (UTC), and this call could cost ${usd(micro)}, over the ${usd(CAP_MICRO_USD)} cap.`);
    const row = db.prepare("INSERT INTO calls (at, model, micro_usd) VALUES (?, ?, ?)").run(at, id, micro).lastInsertRowid;
    db.exec("COMMIT");
    return row;
  } catch (e) {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw e;
  }
}

async function credentials() {
  let c: { AccessKeyId?: string; SecretAccessKey?: string; SessionToken?: string };
  try {
    c = JSON.parse((await promisify(execFile)("aws", ["configure", "export-credentials", "--profile", PROFILE, "--format", "process"], { timeout: 60_000 })).stdout);
  } catch {
    // The cause can quote the credentials, so it is left out.
    throw new EvalHaltError(`the AWS CLI gave no credentials for ${PROFILE}: ${LOGIN}.`);
  }
  if (!c?.AccessKeyId || !c.SecretAccessKey || !c.SessionToken) throw new EvalHaltError(`${PROFILE} has no temporary credentials (long-lived keys are refused): ${LOGIN}.`);
  return { accessKeyId: c.AccessKeyId, secretAccessKey: c.SecretAccessKey, sessionToken: c.SessionToken };
}

// 408 and 424 come after the model started, so AWS may bill them.
const rejectedByAws = (e: unknown) => APICallError.isInstance(e) && e.statusCode !== undefined && e.statusCode >= 400 && e.statusCode < 500 && ![408, 424].includes(e.statusCode);

export type BedrockCall = { model: string; stop_reason: string; input_tokens: number; output_tokens: number };

export function bedrockModel(id: string, effort: string, countCall: (model: string) => void, calls: BedrockCall[] = []): LanguageModel {
  const { bedrockId, microUsdPerInputToken, microUsdPerOutputToken } = modelOf(id);
  return {
    specificationVersion: "v4", provider: "bedrock", modelId: id, supportedUrls: {},
    async doGenerate(o) {
      const model = createAmazonBedrockAnthropic({ region: REGION, ...(await credentials()) })(bedrockId);
      countCall(id);
      const db = openLedger();
      try {
        const inputBytes = Buffer.byteLength(JSON.stringify([o.prompt, o.responseFormat]));
        const row = reserve(db, id, (inputBytes + ADDED_INPUT_TOKENS) * microUsdPerInputToken + MAX_OUTPUT_TOKENS * microUsdPerOutputToken);
        try {
          const r = await model.doGenerate({ ...o, temperature: undefined, maxOutputTokens: MAX_OUTPUT_TOKENS, providerOptions: { anthropic: { effort } } });
          const input_tokens = r.usage.inputTokens.total, output_tokens = r.usage.outputTokens.total;
          if (input_tokens === undefined || output_tokens === undefined) throw new Error("Bedrock did not report the tokens used.");
          db.prepare("UPDATE calls SET micro_usd = ? WHERE id = ?").run(input_tokens * microUsdPerInputToken + output_tokens * microUsdPerOutputToken, row);
          calls.push({ model: id, stop_reason: String(r.finishReason.raw), input_tokens, output_tokens });
          return r;
        } catch (e) {
          if (rejectedByAws(e)) db.prepare("DELETE FROM calls WHERE id = ?").run(row);
          throw e;
        }
      } finally {
        db.close();
      }
    },
    doStream() { throw new Error("the eval does not stream"); },
  };
}

export function bedrockMonthSummary(): string {
  const db = openLedger(), month = new Date().toISOString().slice(0, 7), used = monthUse(db, month);
  db.close();
  const calls = Object.entries(MODELS).map(([id, m]) => `${id} ${used.calls(id)} of ${m.callsPerMonth} calls`).join(", ");
  return `Bedrock in ${month} (UTC): ${usd(used.micro)} of ${usd(CAP_MICRO_USD)}, ${calls}. Computed from tokens, not from the AWS bill; a call with no known cost counts at its maximum.`;
}

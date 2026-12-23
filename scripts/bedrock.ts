import { execFile } from "node:child_process";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import { createAmazonBedrock } from "@ai-sdk/amazon-bedrock";
import { APICallError, type LanguageModel } from "ai";

export const ERGO = "amazon.ergo-1.0";
const GLOBAL_PROFILE = `global.${ERGO}`;
// 1 micro-USD per token is USD 1 per million. Input is counted at the cache-write price, the highest: Bedrock caches by itself.
const MAX_MICRO_USD_PER_INPUT_TOKEN = 1.25, MICRO_USD_PER_OUTPUT_TOKEN = 3;
const REGION = "us-east-1", PROFILE = "grain-lineups-eval";
// Ergo always reasons, and its reasoning uses part of this limit.
const MAX_OUTPUT_TOKENS = 16_384;
// Input tokens the provider can add to the text we send.
const ADDED_INPUT_TOKENS = 2000;
const CAP_MICRO_USD = 5_000_000;
const LOGIN = `run \`aws login --profile ${PROFILE}\``;

export class EvalHaltError extends Error {}

export function checkBedrockStart() {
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
  return db.prepare("SELECT COUNT(*) AS calls, COALESCE(SUM(micro_usd), 0) AS micro FROM calls WHERE substr(at, 1, 7) = ?").get(month) as { calls: number; micro: number };
}

function reserve(db: DatabaseSync, micro: number): number | bigint {
  db.exec("BEGIN IMMEDIATE");
  try {
    const at = new Date().toISOString(), used = monthUse(db, at.slice(0, 7));
    if (used.micro + micro > CAP_MICRO_USD) throw new EvalHaltError(`Bedrock spend cap reached: ${usd(used.micro)} counted this month (UTC), and this call could cost ${usd(micro)}, over the ${usd(CAP_MICRO_USD)} cap.`);
    const row = db.prepare("INSERT INTO calls (at, model, micro_usd) VALUES (?, ?, ?)").run(at, ERGO, micro).lastInsertRowid;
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

export function ergoModel(countCall: (model: string) => void, calls: BedrockCall[] = []): LanguageModel {
  return {
    specificationVersion: "v4", provider: "bedrock", modelId: ERGO, supportedUrls: {},
    async doGenerate(o) {
      const model = createAmazonBedrock({ region: REGION, ...(await credentials()) })(GLOBAL_PROFILE);
      countCall(ERGO);
      const db = openLedger();
      try {
        const maxInputTokens = Buffer.byteLength(JSON.stringify(o.prompt)) + ADDED_INPUT_TOKENS;
        // The row keeps this maximum: AWS does not say whether the output tokens it reports include the reasoning.
        const row = reserve(db, Math.ceil(maxInputTokens * MAX_MICRO_USD_PER_INPUT_TOKEN + MAX_OUTPUT_TOKENS * MICRO_USD_PER_OUTPUT_TOKEN));
        try {
          const r = await model.doGenerate({ ...o, temperature: undefined, maxOutputTokens: MAX_OUTPUT_TOKENS });
          const input_tokens = r.usage.inputTokens.total, output_tokens = r.usage.outputTokens.total;
          if (input_tokens === undefined || output_tokens === undefined) throw new Error("Bedrock did not report the tokens used.");
          calls.push({ model: ERGO, stop_reason: String(r.finishReason.raw), input_tokens, output_tokens });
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
  return `Bedrock in ${month} (UTC): ${used.calls} calls, at most ${usd(used.micro)} of ${usd(CAP_MICRO_USD)}. Each call counts at the most it could cost; the AWS bill should be lower.`;
}

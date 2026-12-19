import { parseArgs } from "node:util";
import { readEvaluationFile } from "../src/server/evaluation/evaluation-archive.ts";
import { replayUltraSafe } from "./lib/ultra-safe-replay.mjs";

try {
  const { values } = parseArgs({ options: { bundle: { type: "string" }, hash: { type: "string" } } });
  if (!values.bundle || !/^[a-f0-9]{64}$/u.test(values.hash ?? "")) throw new Error("Missing archive or fingerprint");
  const archive = JSON.parse(await readEvaluationFile(values.bundle));
  const report = replayUltraSafe(archive, values.hash);
  process.stdout.write(JSON.stringify(report, null, 2) + "\n");
} catch {
  process.stderr.write("Ultra Safe replay refused. Check --bundle, --hash, the input schema and the date ranges.\n");
  process.exitCode = 1;
}

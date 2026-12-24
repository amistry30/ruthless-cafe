import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { allAgentFiles } from "../src/agents/templates.js";

/** Writes .claude/agents/*.md from src/agents/templates.ts. `--check` only reports stale files. */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = path.join(root, ".claude", "agents");
const check = process.argv.includes("--check");
fs.mkdirSync(dir, { recursive: true });
let stale = 0;
for (const [name, content] of Object.entries(allAgentFiles())) {
  const file = path.join(dir, name);
  const current = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  if (current === content) continue;
  stale++;
  if (check) console.error(`stale: .claude/agents/${name}`);
  else {
    fs.writeFileSync(file, content);
    console.log(`wrote .claude/agents/${name}`);
  }
}
if (check && stale) {
  console.error("Run `npm run agents:build` to regenerate.");
  process.exit(1);
}
if (!check && !stale) console.log("agents up to date");

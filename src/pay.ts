import fs from "node:fs";
import path from "node:path";
import { config } from "./config.js";

/**
 * What the agents' work is paid with: the person's Claude plan, or an API key of their own if they
 * choose that. The key stays in a file only their account on this computer can read, is handed to
 * nothing but the Claude Code they installed, and never goes back to the page.
 */
export interface Pay { with: "plan" | "key"; ending: string | null }
interface Saved { with: "plan" | "key"; key?: string }

export const KEY = /^sk-ant-[\w-]{20,300}$/;
/** The most one run may cost on a key. A normal run is around $1, so this only stops one that's gone wrong. */
export const MAX_RUN_USD = 5;
const file = () => path.join(config.dataDir, "pay.json");

function read(): Saved {
  try {
    const s = JSON.parse(fs.readFileSync(file(), "utf8")) as Saved;
    const key = typeof s.key === "string" && KEY.test(s.key) ? s.key : undefined;
    return { with: s.with === "key" && key ? "key" : "plan", key };
  } catch {
    return { with: "plan" };
  }
}
export const pay = (): Pay => { const s = read(); return { with: s.with, ending: s.key?.slice(-4) ?? null }; };
/** The key to use right now, or null when the plan pays. */
export const payingKey = (): string | null => { const s = read(); return s.with === "key" ? s.key! : null; };

/** No key given keeps the saved one. `forget` removes it, which also goes back to the plan. */
export function setPay(to: { with: "plan" | "key"; key?: string; forget?: boolean }): Pay {
  const key = to.forget ? undefined : to.key?.trim() || read().key;
  if (to.with === "key" && !to.forget && !key) throw new Error("Paste your API key first.");
  if (key && !KEY.test(key)) throw new Error("That doesn't look like an Anthropic API key. They start with sk-ant-.");
  fs.mkdirSync(config.dataDir, { recursive: true });
  // A new file each time, so it's private from the moment it exists
  const next = `${file()}.${process.pid}`;
  fs.rmSync(next, { force: true });
  fs.writeFileSync(next, JSON.stringify({ with: to.forget ? "plan" : to.with, key }), { mode: 0o600 });
  fs.renameSync(next, file());
  return pay();
}

import fs from "node:fs";
import path from "node:path";
import type { Severity } from "./types.js";

/** A quick re-check: which of an audit's problems are gone? It never has a score. */
export const RECHECK_LIMIT = 8;
export interface RecheckItem {
  key: string;
  title: string;
  severity: Severity;
  status: "fixed" | "partly" | "still-there" | "cant-tell";
  how: string;
  by: "check" | "visitor";
  evidence: string[];
  /** screenshot file in the re-check's folder */
  shot?: string;
}
export interface Recheck {
  id: string;
  auditId: string;
  auditDate: string;
  url: string;
  createdAt: string;
  items: RecheckItem[];
  /** automated checks that passed in the audit and fail now */
  broke: { id: string; title: string; plain: string }[];
  /** problems past the visitor's limit */
  notLooked: string[];
  limitations: string[];
}
const FILE = "recheck.json";
export const saveRecheck = (dir: string, r: Recheck): void => fs.writeFileSync(path.join(dir, FILE), JSON.stringify(r, null, 2));
export function readRecheck(dir: string): Recheck | null {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, FILE), "utf8"));
  } catch {
    return null;
  }
}

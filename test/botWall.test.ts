import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";

/** A bot check or error page is not the site, so it must never get a score. */
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ruthless-wall-"));
process.env.DATA_DIR = path.join(tmp, "data");
process.env.AI_PROVIDER = "none";
process.env.ALLOW_PRIVATE_HOSTS = "127.0.0.1:4230,127.0.0.1:4231";
process.env.TEST_ACCOUNTS_FILE = path.join(tmp, "none.json");

const { startSampleSite } = await import("./sample-site/serve.js");
const { botWallReason } = await import("../src/engine/botWall.js");
const { startAudit } = await import("../src/mcp/tools.js");
const { runAudit } = await import("../src/pipeline.js");
const db = await import("../src/db.js");
const servers = [await startSampleSite(4230, "wall"), await startSampleSite(4231, "down")];
after(() => servers.forEach((s) => s.close()));

test("recognizes bot checks but not real pages that mention them", () => {
  assert.ok(botWallReason({ title: "Just a moment...", text: "www.example.com Performing security verification" }));
  assert.ok(botWallReason({ title: "example.com", text: "Verify you are human by completing the action below." }));
  assert.ok(botWallReason({ title: "Shop", text: "", headers: { "cf-mitigated": "challenge" } }));
  assert.equal(botWallReason({ title: "Acme — invoices for freelancers", text: "Send invoices in seconds. Start free." }), null);
  assert.equal(botWallReason({ title: "How CAPTCHAs work", text: `Verify you are human. ${"A long article about bots. ".repeat(60)}` }), null);
});

for (const [url, reason] of [["http://127.0.0.1:4230/", /bot check instead of its page/], ["http://127.0.0.1:4231/", /HTTP 503/]] as const) {
  test(`no score for ${url} (${reason.source})`, { timeout: 120_000 }, async () => {
    await assert.rejects(startAudit({ url }), reason);
    const site = db.upsertSite(url, {});
    const id = randomUUID();
    db.createAudit(id, site.id, url);
    await assert.rejects(runAudit({ auditId: id, siteId: site.id, url, customTasks: [], competitorUrls: [] }, () => {}), reason);
    assert.equal(db.getAudit(id)!.combined_score, null);
  });
}

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Local sample website for end-to-end testing. v1 is deliberately flawed; v2 fixes most problems.
 * POST /__switch?v=v2 swaps versions (used by the e2e test to simulate "the owner improved the site").
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const types: Record<string, string> = { ".html": "text/html; charset=utf-8", ".svg": "image/svg+xml" };

export function startSampleSite(port = Number(process.env.SAMPLE_PORT ?? 4100), initial = process.env.SAMPLE_VERSION ?? "v1"): Promise<http.Server> {
  let version = initial;
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    if (url.pathname === "/__switch" && req.method === "POST") {
      version = url.searchParams.get("v") === "v2" ? "v2" : "v1";
      res.end(version);
      return;
    }
    if (url.pathname === "/__redirect-metadata") {
      res.writeHead(302, { location: "http://169.254.169.254/latest/meta-data/" }).end();
      return;
    }
    // "app" version: a tiny site with a real login (test account tester / s3cret-pass-123)
    const signedIn = /(?:^|;\s*)session=ok/.test(req.headers.cookie ?? "");
    if (url.pathname === "/api/login" && req.method === "POST") {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        const form = new URLSearchParams(body);
        if (form.get("username") === "tester" && form.get("password") === "s3cret-pass-123") {
          res.writeHead(303, { location: "/app/home.html", "set-cookie": "session=ok; Path=/; HttpOnly; SameSite=Lax" }).end();
        } else {
          res.writeHead(303, { location: "/login.html?error=1" }).end();
        }
      });
      return;
    }
    if (url.pathname.startsWith("/app/") && !signedIn) {
      res.writeHead(302, { location: "/login.html" }).end();
      return;
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      // If the auditor ever submits a form, the test notices
      fs.appendFileSync(path.join(here, ".posts.log"), `${new Date().toISOString()} ${req.method} ${url.pathname}\n`);
      res.writeHead(200).end("received");
      return;
    }
    // A bot check served instead of the page (whole site in "wall" version)
    if (version === "wall" || url.pathname === "/__wall") {
      res.writeHead(403, { "content-type": "text/html" }).end("<!doctype html><title>Just a moment...</title><h1>shop.example</h1><p>Performing security verification</p>");
      return;
    }
    if (version === "down") {
      res.writeHead(503, { "content-type": "text/html" }).end("<!doctype html><title>Service Unavailable</title><h1>Service Unavailable</h1>");
      return;
    }
    const file = path.join(here, version, url.pathname === "/" ? "index.html" : path.normalize(url.pathname).replace(/^(\.\.[/\\])+/, ""));
    if (!file.startsWith(path.join(here, version)) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404, { "content-type": "text/html" }).end("<!doctype html><title>404</title><p>Not found</p>");
      return;
    }
    res.writeHead(200, { "content-type": types[path.extname(file)] ?? "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve(server)));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  startSampleSite().then(() => console.log(`Sample site (${process.env.SAMPLE_VERSION ?? "v1"}) at http://127.0.0.1:${process.env.SAMPLE_PORT ?? 4100}`));
}

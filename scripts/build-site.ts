import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Puts the public website together: `npm run site` writes dist/site. It's only files, and works from any folder. */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BAR = `<p style="margin:0;padding:10px 5%;background:#ffe88f;color:#222;font:16px/1.4 sans-serif;text-align:left">This business is <b>made up</b>, and its website is bad on purpose. It's the example that <a href="../index.html" style="color:#1a4fbf">Ruthless Cafe</a> graded. Nothing you type here is sent anywhere. <a href="../report.html" style="color:#1a4fbf">See its report</a>.</p>`;

export function buildSite(out: string): void {
  fs.rmSync(out, { recursive: true, force: true });
  fs.cpSync(path.join(root, "site"), out, { recursive: true });
  fs.cpSync(path.join(root, "public"), path.join(out, "cafe"), { recursive: true, filter: (f) => path.basename(f) !== "index.html" });
  fs.copyFileSync(path.join(root, "docs/cafe.png"), path.join(out, "cafe.png"));
  fs.writeFileSync(path.join(out, ".nojekyll"), "");
  const example = path.join(out, "example");
  for (const f of fs.readdirSync(example).filter((x) => x.endsWith(".html"))) {
    const html = fs.readFileSync(path.join(example, f), "utf8");
    const labelled = html.replace("<head>", '<head><meta name="robots" content="noindex"><meta http-equiv="Content-Security-Policy" content="default-src \'self\'; style-src \'self\' \'unsafe-inline\'; form-action \'none\'">').replace("<body>", `<body>${BAR}`);
    if (!labelled.includes(BAR) || !labelled.includes("noindex")) throw new Error(`${f} couldn't be labelled as made up`);
    fs.writeFileSync(path.join(example, f), labelled);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const out = path.join(root, "dist/site");
  buildSite(out);
  console.log(`Built ${out}`);
}

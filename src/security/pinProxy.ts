import http from "node:http";
import net from "node:net";
import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { assertPublicUrl, BlockedUrlError, isDevAllowlisted, privateIpReason } from "./urlGuard.js";

/**
 * The audit browser's only way out. Without it Chromium looks names up itself, so a hostile site could
 * pass our check with a public address and then answer Chromium with one on the person's own network
 * (DNS rebinding). Here the address that's checked is the address that's connected to.
 */
type Done = (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;
export const publicLookup = (host: string, opts: { all?: boolean; family?: number | string }, done: Done): void => {
  dnsLookup(host, { all: true, verbatim: true }, (err, found) => {
    if (err) return done(err, "");
    const bad = found.map((a) => privateIpReason(a.address)).find(Boolean);
    if (bad || !found.length) return done(new Error(bad ?? "no address"), "");
    if (opts.all) done(null, found);
    else done(null, found[0].address, found[0].family);
  });
};

const HOP = ["proxy-connection", "proxy-authorization"];
let started: Promise<string> | null = null;

/** Starts it once for this process and gives its address. It lives as long as the process does. */
export function pinProxy(): Promise<string> {
  return (started ??= new Promise((resolve, reject) => {
    const route = async (url: string) => {
      const u = await assertPublicUrl(url);
      return { u, host: u.hostname.replace(/^\[|\]$/g, ""), lookup: isDevAllowlisted(u) ? undefined : (publicLookup as net.LookupFunction) };
    };
    // Plain http:// pages. A refused address gets a 403, which gotoSafe recognises by where the page ended up.
    // Any other failure closes the connection, so it isn't mistaken for an answer from the site.
    const server = http.createServer((req, res) => {
      route(req.url ?? "").then(({ u, host, lookup }) => {
        const headers = Object.fromEntries(Object.entries(req.headers).filter(([k]) => !HOP.includes(k)));
        const out = http.request({ host, port: u.port || 80, method: req.method, path: u.pathname + u.search, headers, lookup }, (r) => {
          res.writeHead(r.statusCode ?? 502, r.statusMessage, r.rawHeaders);
          r.on("error", () => res.destroy()).pipe(res);
        });
        out.on("error", () => res.destroy());
        res.on("close", () => out.destroy());
        req.pipe(out);
      }).catch((e) => (e instanceof BlockedUrlError ? res.writeHead(403).end() : res.destroy()));
    });
    // Everything else (https, live connections) goes through a tunnel we can't read
    server.on("connect", (req, client: net.Socket, head: Buffer) => {
      client.on("error", () => client.destroy());
      route(`https://${req.url}`).then(({ u, host, lookup }) => {
        const out = net.connect({ host, port: Number(u.port || 443), lookup });
        out.on("connect", () => {
          client.write("HTTP/1.1 200 OK\r\n\r\n");
          out.write(head);
          out.pipe(client).pipe(out);
        });
        out.on("error", () => client.destroy());
        out.on("close", () => client.destroy());
        client.on("close", () => out.destroy());
      }).catch(() => client.end("HTTP/1.1 403 Forbidden\r\n\r\n"));
    });
    server.on("clientError", (_e, s) => s.destroy());
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.unref();
      resolve(`http://127.0.0.1:${(server.address() as net.AddressInfo).port}`);
    });
  }));
}

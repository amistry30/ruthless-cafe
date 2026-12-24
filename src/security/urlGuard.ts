import dns from "node:dns/promises";
import net from "node:net";
import { config } from "../config.js";

/**
 * SSRF protection. Every URL the browser touches (initial navigation, redirects, sub-resources,
 * websockets) is checked here. Only public http(s) destinations are allowed.
 */

const blockV4 = new net.BlockList();
for (const [addr, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10], // carrier-grade NAT
  ["127.0.0.0", 8],
  ["169.254.0.0", 16], // link-local + cloud metadata (169.254.169.254)
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) blockV4.addSubnet(addr, prefix, "ipv4");

const blockV6 = new net.BlockList();
for (const [addr, prefix] of [
  ["::", 96], // unspecified, loopback and the old "IPv4-compatible" form
  ["64:ff9b:1::", 48], // NAT64 for local networks
  ["fc00::", 7], // unique local
  ["fe80::", 10], // link-local
  ["fec0::", 10],
  ["ff00::", 8], // multicast
  ["2001:db8::", 32],
  ["100::", 64],
  ["2002::", 16], // 6to4 can tunnel to private v4
  ["2001::", 32], // teredo
  ["fd00:ec2::", 32], // AWS IMDS v6 (covered by fc00::/7, explicit for clarity)
] as const) blockV6.addSubnet(addr, prefix, "ipv6");

const BLOCKED_HOST_SUFFIXES = [
  ".localhost",
  ".local",
  ".internal",
  ".intranet",
  ".lan",
  ".home",
  ".home.arpa",
  ".corp",
  ".svc",
  ".cluster.local",
];
const BLOCKED_HOSTS = new Set(["localhost", "metadata", "metadata.google.internal", "instance-data", "kubernetes.default"]);

export class BlockedUrlError extends Error {
  constructor(public readonly url: string, public readonly reason: string) {
    super(`Blocked ${url}: ${reason}`);
  }
}

/** Returns a reason string if the IP is not a public unicast address, else null. */
export function privateIpReason(ip: string): string | null {
  const family = net.isIP(ip);
  if (family === 4) return blockV4.check(ip, "ipv4") ? `private/reserved IPv4 address ${ip}` : null;
  if (family === 6) {
    const lower = ip.toLowerCase();
    // IPv4-mapped / IPv4-compatible / NAT64 — check the embedded IPv4 address
    const mapped = lower.match(/^(?:::ffff:|::|64:ff9b::)(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return privateIpReason(mapped[1]) ?? null;
    const hexMapped = lower.match(/^(?:::ffff:|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (hexMapped) {
      const hi = parseInt(hexMapped[1], 16);
      const lo = parseInt(hexMapped[2], 16);
      return privateIpReason(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
    }
    return blockV6.check(ip, "ipv6") ? `private/reserved IPv6 address ${ip}` : null;
  }
  return `not an IP address: ${ip}`;
}

function hostPortKey(u: URL): string {
  const port = u.port || (u.protocol === "https:" ? "443" : "80");
  return `${u.hostname.replace(/^\[|\]$/g, "").toLowerCase()}:${port}`;
}

export function isDevAllowlisted(u: URL): boolean {
  return config.security.allowPrivateHosts.includes(hostPortKey(u));
}

const dnsCache = new Map<string, { at: number; result: string | null }>();

/** Validates a URL. Resolves DNS and rejects any private destination. Returns the normalized URL. */
export async function assertPublicUrl(raw: string, opts: { allowWebsocket?: boolean } = {}): Promise<URL> {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new BlockedUrlError(raw, "not a valid URL");
  }
  const okProtocols = opts.allowWebsocket ? ["http:", "https:", "ws:", "wss:"] : ["http:", "https:"];
  if (!okProtocols.includes(u.protocol)) throw new BlockedUrlError(raw, `protocol ${u.protocol} is not allowed`);
  if (u.username || u.password) throw new BlockedUrlError(raw, "URLs containing credentials are not allowed");

  if (isDevAllowlisted(u)) return u; // explicit developer opt-in (never set in production)

  const port = u.port ? Number(u.port) : u.protocol === "https:" || u.protocol === "wss:" ? 443 : 80;
  if (!config.security.allowedPorts.includes(port)) throw new BlockedUrlError(raw, `port ${port} is not allowed`);

  const host = u.hostname.replace(/^\[|\]$/g, "").toLowerCase().replace(/\.$/, "");
  if (!host) throw new BlockedUrlError(raw, "missing host");

  if (net.isIP(host)) {
    const reason = privateIpReason(host);
    if (reason) throw new BlockedUrlError(raw, reason);
    return u;
  }
  if (BLOCKED_HOSTS.has(host) || BLOCKED_HOST_SUFFIXES.some((s) => host.endsWith(s))) {
    throw new BlockedUrlError(raw, `internal hostname ${host}`);
  }
  if (!host.includes(".")) throw new BlockedUrlError(raw, `single-label hostname ${host} looks internal`);

  const cached = dnsCache.get(host);
  if (cached && Date.now() - cached.at < 60_000) {
    if (cached.result) throw new BlockedUrlError(raw, cached.result);
    return u;
  }

  let result: string | null = null;
  try {
    const addrs = await dns.lookup(host, { all: true, verbatim: true });
    if (!addrs.length) result = "hostname did not resolve";
    for (const a of addrs) {
      const reason = privateIpReason(a.address);
      if (reason) {
        result = `${host} resolves to ${reason}`;
        break;
      }
    }
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code ?? "";
    const unresolvable = ["ENOTFOUND", "EAI_AGAIN", "ENODATA", "ESERVFAIL", "ECONNREFUSED"].includes(code);
    if (unresolvable && config.security.trustProxyDns && config.security.browserProxy) {
      result = null; // the egress proxy resolves and must enforce its own private-range block
    } else {
      result = `could not resolve ${host} (${code || "DNS error"})`;
    }
  }
  dnsCache.set(host, { at: Date.now(), result });
  if (result) throw new BlockedUrlError(raw, result);
  return u;
}

/** Cheap check for user input before queueing an audit. */
export async function validateAuditTarget(raw: string): Promise<string> {
  let input = raw.trim();
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(input)) input = `https://${input}`;
  const u = await assertPublicUrl(input);
  u.hash = "";
  return u.toString();
}

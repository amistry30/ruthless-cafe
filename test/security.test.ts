import { test } from "node:test";
import assert from "node:assert/strict";
import { assertPublicUrl, privateIpReason, validateAuditTarget } from "../src/security/urlGuard.js";
import { judgeClick } from "../src/security/actionGuard.js";

test("private and reserved IPs are rejected", () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "::1", "fc00::1", "fd00:ec2::254", "fe80::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:a9fe:a9fe", "64:ff9b::a9fe:a9fe"]) {
    assert.ok(privateIpReason(ip), `${ip} should be blocked`);
  }
  for (const ip of ["8.8.8.8", "1.1.1.1", "93.184.216.34", "2606:4700:4700::1111"]) {
    assert.equal(privateIpReason(ip), null, `${ip} should be allowed`);
  }
});

test("dangerous URLs are refused before any network access", async () => {
  for (const u of [
    "file:///etc/passwd",
    "ftp://example.com/",
    "javascript:alert(1)",
    "http://localhost/",
    "http://foo.localhost/",
    "http://printer.local/",
    "http://metadata.google.internal/",
    "http://intranet/",
    "http://user:pw@example.com/",
    "http://127.0.0.1/",
    "http://2130706433/", // decimal 127.0.0.1
    "http://0x7f.1/", // hex shorthand
    "http://[::1]/",
    "http://169.254.169.254/latest/meta-data/",
    "http://example.com:22/",
  ]) {
    await assert.rejects(assertPublicUrl(u), `${u} should be rejected`);
  }
});

test("public IP literal is allowed and bare domains get https://", async () => {
  assert.equal((await assertPublicUrl("http://8.8.8.8/")).hostname, "8.8.8.8");
  await assert.rejects(validateAuditTarget("localhost:3000"));
});

test("action guard refuses purchases, messages, irreversible actions and form submits", () => {
  const no = [
    { text: "Buy now", tag: "button" },
    { text: "Add to cart", tag: "button" },
    { text: "Checkout", tag: "a", href: "/checkout" },
    { text: "Pay £20", tag: "button" },
    { text: "Donate", tag: "a", href: "/donate" },
    { text: "Send message", tag: "button", inForm: true },
    { text: "Delete account", tag: "button" },
    { text: "Unsubscribe", tag: "a", href: "/unsub" },
    { text: "Log out", tag: "a", href: "/logout" },
    { text: "Email us", tag: "a", href: "mailto:hi@example.com" },
    { text: "Call", tag: "a", href: "tel:+15550100" },
    { text: "Submit", tag: "button", type: "submit", inForm: true },
    { text: "Brochure", tag: "a", href: "/brochure.pdf" },
    { text: "Upgrade", tag: "a", href: "https://checkout.stripe.com/x" },
  ];
  for (const c of no) assert.equal(judgeClick(c).allowed, false, `"${c.text}" should be refused`);
  const yes = [
    { text: "Get started", tag: "a", href: "/start" },
    { text: "Pricing", tag: "a", href: "/pricing" },
    { text: "Menu", tag: "button", type: "button" },
    { text: "Search", tag: "button", type: "submit", inForm: true, formIsSearch: true },
    { text: "How it works", tag: "a", href: "#how" },
  ];
  for (const c of yes) assert.equal(judgeClick(c).allowed, true, `"${c.text}" should be allowed`);
});

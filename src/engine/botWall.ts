/**
 * Recognizes a bot check ("Just a moment…", "Verify you are human") served instead of the real page,
 * so Ruthless never grades the wrong page. It only detects these checks; it never tries to pass them.
 */
const TITLE = /^(just a moment|attention required|access denied|are you a robot|robot check|security check(point)?|bot verification|verify(ing)? you are (a )?human|human verification|ddos-guard|one moment,? please|checking your browser|vercel security checkpoint|pardon our interruption)\b/i;
const TEXT = /performing security verification|verify(ing)? (that )?you are (a )?(human|not a (ro)?bot)|checking (if the site connection is secure|your browser before accessing)|needs to review the security of your connection|enable javascript and cookies to continue|sorry, you have been blocked|we('re| are) verifying your browser|press (and|&) hold to confirm you are|unusual traffic from your (computer )?network|complete the (security check|captcha) (below )?to (access|continue)/i;

export function botWallReason(p: { title: string; text: string; headers?: Record<string, string> }): string | null {
  const why = "The site showed our browser a bot check instead of its page";
  if (p.headers?.["cf-mitigated"] === "challenge") return `${why} (Cloudflare)`;
  // Bot checks are nearly empty pages. A long page that mentions these phrases is real content.
  const words = p.text.trim().split(/\s+/).filter(Boolean).length;
  if (words > 150) return null;
  const hit = TITLE.exec(p.title.trim())?.[0] ?? TEXT.exec(p.text)?.[0];
  return hit ? `${why} ("${hit}")` : null;
}

/** The site couldn't be graded because every visit gets a bot check. */
export class BotWallError extends Error {}

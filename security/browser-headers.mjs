import { createHash } from "node:crypto";

export function securityHeaders(html, {enforce=false, report=false} = {}) {
  const hashes = new Set();
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (/\bsrc\s*=/.test(match[1]) || !match[2].trim()) continue;
    const hash = createHash("sha256").update(match[2].replaceAll("\r\n","\n")).digest("base64");
    hashes.add("'sha256-" + hash + "'");
  }
  const policy = [
    "default-src 'self'",
    "script-src 'self' 'wasm-unsafe-eval' " + [...hashes].join(" "),
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    "connect-src 'self' https://qpaygnrzcwtrcbumfhvi.supabase.co",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(report ? ["report-uri /__security-csp-report"] : [])
  ].join("; ");
  const result = {
    [enforce ? "Content-Security-Policy" : "Content-Security-Policy-Report-Only"]:policy,
    "X-Content-Type-Options":"nosniff",
    "Referrer-Policy":"strict-origin-when-cross-origin",
    "Permissions-Policy":"camera=(), microphone=(), geolocation=(), bluetooth=(self)"
  };
  if(enforce) result["X-Frame-Options"]="DENY";
  return result;
}

// Candidate for static hosting. This applies policy only to content following the meta tag.
export function withStaticCsp(html) {
  const policy = securityHeaders(html, {enforce:true})["Content-Security-Policy"]
    .replace("; frame-ancestors 'none'", "");
  const meta = '<meta http-equiv="Content-Security-Policy" content="' + policy + '">';
  const charset = /<meta\s+charset=["']?utf-8["']?\s*\/?>/i;
  if (!charset.test(html)) throw new Error("Expected an explicit UTF-8 declaration.");
  return html.replace(charset, match => match + "\n" + meta);
}

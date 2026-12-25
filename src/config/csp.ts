/**
 * Content-Security-Policy for every response.
 *
 * Script and style sources keep 'unsafe-inline' on purpose. A nonce policy
 * needs every page rendered per request, which turns off the prerendered
 * shell (cacheComponents and partialPrefetching in next.config.ts), and
 * Next documents the nonce-free form for sites that stay static. What the
 * policy still blocks is the larger part of the risk: other origins for
 * scripts, fonts, images and requests, plugins, framing, and form posts or
 * <base> tags aimed elsewhere. Fonts are bundled by @fontsource, so nothing
 * loads from a third party.
 *
 * 'unsafe-eval' is development only: React uses eval there for debugging.
 */
export function contentSecurityPolicy(isDev: boolean): string {
  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    "script-src": ["'self'", "'unsafe-inline'", ...(isDev ? ["'unsafe-eval'"] : [])],
    "style-src": ["'self'", "'unsafe-inline'"],
    "img-src": ["'self'", "data:", "blob:"],
    "font-src": ["'self'"],
    "connect-src": ["'self'"],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
    "frame-ancestors": ["'none'"],
  };
  const policy = Object.entries(directives).map(([name, sources]) => `${name} ${sources.join(" ")}`);
  // upgrade-insecure-requests would break plain-http local previews of a production build.
  if (!isDev) policy.push("upgrade-insecure-requests");
  return policy.join("; ");
}

import { ACCESS_COOKIE, ACCESS_COOKIE_MAX_AGE, ACCESS_PARAM, accessCookieValue, carriesAccess, sameString } from "@hindsight-os/shared";

/**
 * The web app's half of the access token (`packages/shared/src/access-token.ts`). The API checks the same cookie.
 *
 * Answers null to let the page load, or the response to send instead: a redirect that sets the cookie and removes
 * the token from the address, or the page that asks for the token.
 */
export async function accessGateResponse(request: Request, token: string | undefined): Promise<Response | null> {
  if (!token) return null;
  const url = new URL(request.url);
  const given = url.searchParams.get(ACCESS_PARAM);
  if (given !== null) {
    url.searchParams.delete(ACCESS_PARAM);
    if (!sameString(given.trim(), token)) return askForToken(url, true);
    const secure = request.headers.get("x-forwarded-proto") === "https" || url.protocol === "https:";
    const cookie = [`${ACCESS_COOKIE}=${await accessCookieValue(token)}`, "Path=/", `Max-Age=${ACCESS_COOKIE_MAX_AGE}`, "HttpOnly", "SameSite=Lax", ...(secure ? ["Secure"] : [])].join("; ");
    // Next accepts only an absolute address here. Behind a proxy, the browser's host and scheme are in the forwarded headers.
    const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? url.host;
    const location = `${secure ? "https" : url.protocol.replace(/:$/, "")}://${host}${url.pathname}${url.search}`;
    return new Response(null, { status: 303, headers: { location, "set-cookie": cookie, "cache-control": "no-store" } });
  }
  if (await carriesAccess(token, { cookie: request.headers.get("cookie"), header: null })) return null;
  return askForToken(url, false);
}

const escape = (s: string) => s.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);

/** The page a browser with no token gets. Its form sends the token back to this same address. */
function askForToken(url: URL, wrong: boolean): Response {
  const action = escape(url.pathname);
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>Access token required · Hindsight OS</title>
<style>
/* The page loads none of the app's CSS, so it repeats the values of packages/ui/src/tokens.css. */
:root{color-scheme:light dark;--bg:#F3F5F9;--card:#FFFFFF;--fg:#0D1117;--muted:#525866;--line:rgba(0,0,0,0.08);--accent:#0068C2;--accent-fg:#FFFFFF;--bad:#B8122F} /* token-lint-ignore */
@media (prefers-color-scheme:dark){:root{--bg:#0A0A0B;--card:#141416;--fg:#F5F5F5;--muted:#A1A1AA;--line:rgba(255,255,255,0.12);--accent:#5BB0FF;--accent-fg:#0A0A0B;--bad:#F87171}} /* token-lint-ignore */
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;background:var(--bg);color:var(--fg);font:15px/1.5 Inter,system-ui,-apple-system,"Segoe UI",sans-serif}
main{width:100%;max-width:420px;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:28px}h1{font-size:20px;margin:0 0 8px}p{margin:0 0 20px;color:var(--muted)}
label{display:block;font-weight:600;margin-bottom:6px}input{width:100%;padding:10px 12px;border:1px solid var(--line);border-radius:8px;background:transparent;color:inherit;font:inherit}
input:focus-visible,button:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
button{margin-top:12px;width:100%;padding:10px 12px;border:0;border-radius:8px;background:var(--accent);color:var(--accent-fg);font:inherit;font-weight:600;cursor:pointer}
.bad{color:var(--bad);margin:8px 0 0}
</style></head>
<body><main>
<h1>This Hindsight OS needs an access token</h1>
<p>Open the link with the token that the person who runs it gave you. Or paste the token here.</p>
<form method="get" action="${action}">
<label for="token">Access token</label>
<input id="token" name="${ACCESS_PARAM}" type="password" autocomplete="off" required autofocus${wrong ? ' aria-describedby="wrong" aria-invalid="true"' : ""}>
${wrong ? '<p class="bad" id="wrong" role="alert">That token is not correct.</p>' : ""}
<button type="submit">Open Hindsight OS</button>
</form>
</main></body></html>`;
  return new Response(html, { status: 401, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
}

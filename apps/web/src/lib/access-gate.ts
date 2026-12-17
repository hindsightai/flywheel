import { ACCESS_COOKIE, ACCESS_COOKIE_MAX_AGE, ACCESS_PARAM, accessCookieValue, carriesAccess, sameString } from "@hindsightai/shared";
import messages from "@/messages/en.json";
import { THEME_INIT_SCRIPT } from "./theme-init-script";

/** The configured public origin survives an inner HTTP gateway overwriting the TLS proxy's headers. */
export function externalOrigin(request: Request, publicUrl?: string): URL {
  if (publicUrl) return new URL(publicUrl);
  const url = new URL(request.url);
  const scheme = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() === "https" ? "https:" : url.protocol;
  const host = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim() || request.headers.get("host") || url.host;
  return new URL(`${scheme}//${host}`);
}

/**
 * The web app's half of the access token (`packages/shared/src/access-token.ts`). The API checks the same cookie.
 *
 * Answers null to let the page load, or the response to send instead: a redirect that sets the cookie and removes
 * the token from the address, or the page that asks for the token.
 */
export async function accessGateResponse(request: Request, token: string | undefined, publicUrl?: string): Promise<Response | null> {
  if (!token) return null;
  const url = new URL(request.url);
  const given = url.searchParams.get(ACCESS_PARAM);
  if (given !== null) {
    url.searchParams.delete(ACCESS_PARAM);
    if (!sameString(given.trim(), token)) return askForToken(url, true);
    const origin = externalOrigin(request, publicUrl);
    const cookie = [`${ACCESS_COOKIE}=${await accessCookieValue(token)}`, "Path=/", `Max-Age=${ACCESS_COOKIE_MAX_AGE}`, "HttpOnly", "SameSite=Lax", ...(origin.protocol === "https:" ? ["Secure"] : [])].join("; ");
    const location = origin.origin + url.pathname + url.search;
    return new Response(null, { status: 303, headers: { location, "set-cookie": cookie, "cache-control": "no-store" } });
  }
  if (await carriesAccess(token, { cookie: request.headers.get("cookie"), header: null })) return null;
  return askForToken(url, false);
}

const escape = (s: string) => s.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);

/** The page a browser with no token gets. Its form sends the token back to this same address. */
function askForToken(url: URL, wrong: boolean): Response {
  const action = escape(url.pathname);
  const t = Object.fromEntries(Object.entries(messages.accessGate).map(([key, text]) => [key, escape(text)])) as typeof messages.accessGate;
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>${t.title}</title>
<link rel="icon" href="/favicon.png">
<link rel="preload" href="/fonts/inter-latin-wght-normal.woff2" as="font" type="font/woff2" crossorigin>
<style>
/* The page loads none of the app's CSS, so it repeats the values of packages/ui/src/tokens.css. The proxy lets a
   path with a dot through, so the font, the favicon and the wordmark load without the token. */
@font-face{font-family:Inter;src:url(/fonts/inter-latin-wght-normal.woff2) format("woff2");font-weight:100 900;font-display:swap}
:root{color-scheme:light;--bg:#F3F5F9;--card:#FFFFFF;--fg:#0D1117;--muted:#525866;--line:rgba(0,0,0,0.08);--field:#F7F8FB;--field-line:#8A909C;--accent:#0068C2;--accent-fg:#FFFFFF;--bad:#B8122F;--gradient:linear-gradient(135deg,#0074d9 0%,#009296 100%);--shadow:0 1px 3px hsl(0 0% 0% / 0.12),0 8px 24px -8px hsl(214 60% 30% / 0.18)} /* token-lint-ignore */
:root.dark{color-scheme:dark;--bg:#0A0A0B;--card:#141416;--fg:#F5F5F5;--muted:#A1A1AA;--line:rgba(255,255,255,0.08);--field:#1A1A1D;--field-line:#6B6B73;--accent:#5BB0FF;--accent-fg:#0A0A0B;--bad:#F87171;--shadow:0 1px 3px hsl(0 0% 0% / 0.5),0 8px 24px -8px hsl(0 0% 0% / 0.6)} /* token-lint-ignore */
*{box-sizing:border-box}
::selection{background:color-mix(in srgb,var(--accent) 28%,transparent)}
body{margin:0;min-height:100dvh;display:grid;place-content:center;justify-items:center;gap:28px;padding:48px 20px;background:var(--bg);color:var(--fg);font:15px/1.5 Inter,system-ui,-apple-system,"Segoe UI",sans-serif;-webkit-font-smoothing:antialiased}
.mark{display:block;height:32px;width:auto}
main{position:relative;width:min(100%,420px);overflow:hidden;background:var(--card);border:1px solid var(--line);border-radius:14px;box-shadow:var(--shadow);padding:32px 28px 28px}
main::before{content:"";position:absolute;inset:0 0 auto;height:3px;background:var(--gradient)}
h1{font-size:22px;line-height:1.25;font-weight:650;letter-spacing:-0.015em;margin:0 0 10px;text-wrap:balance}
.lead{margin:0 0 24px;color:var(--muted);text-wrap:pretty}
label{display:block;font-size:13px;font-weight:600;margin-bottom:6px}
.field{display:flex;align-items:center;min-height:46px;border:1px solid var(--field-line);border-radius:9px;background:var(--field);transition:border-color .15s,box-shadow .15s}
.field:focus-within{border-color:var(--accent);box-shadow:0 0 0 3px color-mix(in srgb,var(--accent) 22%,transparent)}
.field[data-wrong]{border-color:var(--bad)}
.field[data-wrong]:focus-within{box-shadow:0 0 0 3px color-mix(in srgb,var(--bad) 22%,transparent)}
input{flex:1;min-width:0;align-self:stretch;padding:0 12px;border:0;background:transparent;color:inherit;font:inherit;caret-color:var(--accent);outline:none}
.show{flex:none;margin:4px;min-height:36px;padding:0 12px;border:0;border-radius:6px;background:transparent;color:var(--accent);font:inherit;font-size:13px;font-weight:600;cursor:pointer}
.show:hover{background:color-mix(in srgb,var(--accent) 10%,transparent)}
.wrong{margin:8px 0 0;color:var(--bad);font-size:14px}
.submit{display:block;width:100%;min-height:46px;margin-top:16px;padding:0 16px;border:0;border-radius:9px;background:var(--accent);color:var(--accent-fg);font:inherit;font-weight:600;cursor:pointer;transition:background-color .15s,transform .1s}
.submit:hover{background:color-mix(in srgb,var(--accent) 86%,var(--fg))}
.submit:active{transform:translateY(1px)}
.show:focus-visible,.submit:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.hint{margin:20px 0 0;padding-top:16px;border-top:1px solid var(--line);color:var(--muted);font-size:13px}
@media (max-width:480px),(max-height:560px){body{place-content:start center;padding-top:32px}}
@media (prefers-reduced-motion:reduce){*{transition:none!important}}
</style></head>
<body>
<script>${THEME_INIT_SCRIPT}</script>
<img class="mark" src="/flywheel-wordmark.svg" alt="Flywheel" width="144" height="32">
<main>
<h1>${t.heading}</h1>
<p class="lead">${t.body}</p>
<form method="get" action="${action}">
<label for="token">${t.label}</label>
<div class="field"${wrong ? " data-wrong" : ""}>
<input id="token" name="${ACCESS_PARAM}" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" required autofocus${wrong ? ' aria-describedby="wrong" aria-invalid="true"' : ""}>
<button class="show" type="button" aria-pressed="false" aria-controls="token" hidden>${t.show}</button>
</div>
${wrong ? `<p class="wrong" id="wrong" role="alert">${t.wrong}</p>` : ""}
<button class="submit" type="submit">${t.submit}</button>
</form>
<p class="hint">${t.noLink}</p>
</main>
<script>
(function () {
  var input = document.getElementById("token"), show = document.querySelector(".show");
  show.hidden = false;
  show.addEventListener("click", function () {
    var shown = input.type === "password";
    input.type = shown ? "text" : "password";
    show.setAttribute("aria-pressed", String(shown));
    show.textContent = shown ? ${JSON.stringify(t.hide)} : ${JSON.stringify(t.show)};
    input.focus();
  });
})();
</script>
</body></html>`;
  return new Response(html, { status: 401, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
}

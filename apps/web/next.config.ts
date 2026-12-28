import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

const nextConfig: NextConfig = {
  transpilePackages: ["@hindsightai/ui", "@hindsightai/shared"],
  // The published CLI runs the standalone server out of its own bundle.
  output: "standalone",
  // The e2e stack builds into .next-e2e so it never collides with a running `next dev` in this directory.
  distDir: process.env.FLYWHEEL_NEXT_DIST_DIR ?? ".next",
  // The browser calls the API same-origin through src/app/api/[...path]/route.ts, which reads FLYWHEEL_API_URL per
  // request; a rewrite would bake the port into the build.
  //
  // `next dev` serves its own development resources only to origins it recognises, and it recognises the host it was
  // started with. The CLI starts it on `localhost` (see WEB_HOSTNAME in packages/cli/src/commands/start.ts, which
  // explains why that spelling and no other), so a browser pointed at `127.0.0.1` was refused every script on the
  // page: 200 for the document, 403 for its chunks, and therefore no hydration. What that looks like is a form you
  // can type into whose button never enables, with nothing on screen saying why. Both spellings of loopback are the
  // same machine and the same person, so both are named here. Development only; `next start` ignores it.
  allowedDevOrigins: ["127.0.0.1", "localhost", "[::1]"],
  // Only a page of the same origin may frame the web app, so a page on another site cannot trick a person into a
  // click here, such as an approval.
  async headers() {
    return [{ source: "/:path*", headers: [{ key: "Content-Security-Policy", value: "frame-ancestors 'self'" }, { key: "X-Frame-Options", value: "SAMEORIGIN" }] }];
  },
};

export default withNextIntl(nextConfig);

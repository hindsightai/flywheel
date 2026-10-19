import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

const nextConfig: NextConfig = {
  transpilePackages: ["@hindsight-os/ui", "@hindsight-os/shared"],
  // The published CLI runs the standalone server out of its own bundle.
  output: "standalone",
  // The e2e stack builds into .next-e2e so it never collides with a running `next dev` in this directory.
  distDir: process.env.HOS_NEXT_DIST_DIR ?? ".next",
  // The browser calls the API same-origin through src/app/api/[...path]/route.ts, which reads HOS_API_URL per
  // request; a rewrite would bake the port into the build.
};

export default withNextIntl(nextConfig);

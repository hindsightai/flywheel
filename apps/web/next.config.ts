import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

// Trailing slashes would produce `//api/...` in the rewrite destination.
const apiUrl = (process.env.HOS_API_URL ?? "http://localhost:4800").replace(/\/+$/, "");

const nextConfig: NextConfig = {
  transpilePackages: ["@hindsight-os/ui", "@hindsight-os/shared"],
  // The browser calls the API same-origin; Next proxies /api/* to the server, so no CORS is needed.
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${apiUrl}/api/:path*` }];
  },
};

export default withNextIntl(nextConfig);

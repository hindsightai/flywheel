import createMiddleware from "next-intl/middleware";
import type { NextRequest } from "next/server";
import { routing } from "@/i18n/routing";
import { accessGateResponse, externalOrigin } from "@/lib/access-gate";

const localize = createMiddleware(routing);

export default async function proxy(request: NextRequest) {
  const publicUrl = process.env.FLYWHEEL_PUBLIC_URL;
  const gate = await accessGateResponse(request, process.env.FLYWHEEL_ACCESS_TOKEN || undefined, publicUrl);
  if (gate) return gate;
  const response = localize(request);
  const location = response.headers.get("location");
  if (location) {
    const target = new URL(location, request.url);
    response.headers.set("location", externalOrigin(request, publicUrl).origin + target.pathname + target.search + target.hash);
  }
  return response;
}

export const config = {
  matcher: ["/((?!api|_next|_vercel|.*\\..*).*)"],
};

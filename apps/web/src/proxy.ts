import createMiddleware from "next-intl/middleware";
import type { NextRequest } from "next/server";
import { routing } from "@/i18n/routing";
import { accessGateResponse } from "@/lib/access-gate";

const localize = createMiddleware(routing);

export default async function proxy(request: NextRequest) {
  return (await accessGateResponse(request, process.env.FLYWHEEL_ACCESS_TOKEN || undefined)) ?? localize(request);
}

export const config = {
  matcher: ["/((?!api|_next|_vercel|.*\\..*).*)"],
};

import { notFound } from "next/navigation";
import { isDevelopment } from "@/lib/env";

/** The design showcase is a development aid (roadmap P0): outside `next dev` the whole /dev tree is a 404. */
export default function DevLayout({ children }: { children: React.ReactNode }) {
  if (!isDevelopment()) notFound();
  return children;
}

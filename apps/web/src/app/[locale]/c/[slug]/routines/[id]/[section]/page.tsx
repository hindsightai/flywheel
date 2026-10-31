import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { setRequestLocale } from "next-intl/server";
import { RoutinePage, type RoutineSection } from "@/components/routines/routine-page";
import { pageTitle } from "@/lib/page-title";

type Params = Promise<{ locale: string; slug: string; id: string; section: string }>;

const SECTIONS = ["overview", "triggers", "delivery", "runs", "history"] as const;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  return pageTitle(locale, "routines", "title");
}

export default async function Page({ params }: { params: Params }) {
  const { locale, id, section } = await params;
  setRequestLocale(locale);
  // A section nobody serves is a 404 rather than a page with nothing in it.
  if (!SECTIONS.includes(section as RoutineSection)) notFound();
  return <RoutinePage routineId={id} section={section as RoutineSection} />;
}

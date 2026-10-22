import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { SkillStudioPage } from "@/components/skills/skill-studio-page";
import { pageTitle } from "@/lib/page-title";

type Params = Promise<{ locale: string; slug: string; skillId: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  return pageTitle(locale, "skills", "studioPage.title");
}

export default async function Page({ params }: { params: Params }) {
  const { locale, skillId } = await params;
  setRequestLocale(locale);
  return <SkillStudioPage skillId={skillId} />;
}

import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { ProjectPage } from "@/components/projects/project-page";
import { pageTitle } from "@/lib/page-title";

type Params = Promise<{ locale: string; slug: string; projectId: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  return pageTitle(locale, "nav", "projects");
}

export default async function Page({ params }: { params: Params }) {
  const { locale, projectId } = await params;
  setRequestLocale(locale);
  return <ProjectPage projectId={projectId} />;
}

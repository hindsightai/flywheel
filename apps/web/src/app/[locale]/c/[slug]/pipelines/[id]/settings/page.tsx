import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { StagesPage } from "@/components/pipelines/stages/stages-page";
import { pageTitle } from "@/lib/page-title";

type Params = Promise<{ locale: string; slug: string; id: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  return pageTitle(locale, "pipelines", "stages");
}

export default async function Page({ params }: { params: Params }) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  return <StagesPage pipelineId={id} />;
}

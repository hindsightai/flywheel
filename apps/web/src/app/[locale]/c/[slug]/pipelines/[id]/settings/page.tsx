import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { PipelineSettingsPage } from "@/components/pipelines/pipeline-settings-page";
import { pageTitle } from "@/lib/page-title";

type Params = Promise<{ locale: string; slug: string; id: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  return pageTitle(locale, "pipelines", "settings");
}

export default async function Page({ params }: { params: Params }) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  return <PipelineSettingsPage pipelineId={id} />;
}

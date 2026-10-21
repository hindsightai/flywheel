import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { ConnectionDetail } from "@/components/connectors/connection-detail";
import { pageTitle } from "@/lib/page-title";

type Params = Promise<{ locale: string; slug: string; connectionId: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  return pageTitle(locale, "nav", "connectors");
}

export default async function Page({ params }: { params: Params }) {
  const { locale, connectionId } = await params;
  setRequestLocale(locale);
  return <ConnectionDetail connectionId={connectionId} />;
}

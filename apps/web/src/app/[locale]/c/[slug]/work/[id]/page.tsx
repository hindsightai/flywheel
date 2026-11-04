import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { WorkProductPage } from "@/components/work-products/work-product-page";
import { pageTitle } from "@/lib/page-title";

type Params = Promise<{ locale: string; slug: string; id: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  return pageTitle(locale, "workProduct", "work");
}

export default async function Page({ params }: { params: Params }) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  return <WorkProductPage workProductId={id} />;
}

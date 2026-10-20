import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { ApprovalDetailPage } from "@/components/approvals/approval-detail";
import { pageTitle } from "@/lib/page-title";

type Params = Promise<{ locale: string; slug: string; approvalId: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  return pageTitle(locale, "nav", "approvals");
}

export default async function Page({ params }: { params: Params }) {
  const { locale, approvalId } = await params;
  setRequestLocale(locale);
  return <ApprovalDetailPage approvalId={approvalId} />;
}

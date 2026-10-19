import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { TasksPage } from "@/components/tasks/tasks-page";
import { pageTitle } from "@/lib/page-title";

type Params = Promise<{ locale: string; slug: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  return pageTitle(locale, "nav", "tasks");
}

export default async function Page({ params }: { params: Params }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <TasksPage />;
}

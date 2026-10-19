import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { TaskPage } from "@/components/tasks/task-page";

type Params = Promise<{ locale: string; slug: string; identifier: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { identifier } = await params;
  return { title: decodeURIComponent(identifier) };
}

export default async function Page({ params }: { params: Params }) {
  const { locale, identifier } = await params;
  setRequestLocale(locale);
  return <TaskPage identifier={decodeURIComponent(identifier)} />;
}

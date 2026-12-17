import { getTranslations, setRequestLocale } from "next-intl/server";
import { Button } from "@hindsightai/ui";
import { Link } from "@/i18n/navigation";
import { PageContainer, PageHeader } from "@/components/app-shell";

export default async function Page({ params }: { params: Promise<{ locale: string; slug: string }> }) {
  const { locale, slug } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("retiredProjects");
  return (
    <PageContainer>
      <PageHeader title={t("title")} description={t("detail")} />
      <Button asChild className="self-start"><Link href={`/c/${slug}/tasks`}>{t("tasks")}</Link></Button>
    </PageContainer>
  );
}

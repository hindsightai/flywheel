import { useTranslations } from "next-intl";
import { Button } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { ThemeToggle } from "@/components/theme-toggle";

export default function HomePage() {
  const t = useTranslations("home");
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-[1024px] flex-col gap-6 px-6 py-16 xl:max-w-[1280px] 2xl:max-w-[1440px]">
      <div className="flex items-center justify-between">
        <h1 className="text-[18px] font-semibold leading-[22.5px] tracking-[-0.02em]">{t("title")}</h1>
        <ThemeToggle />
      </div>
      <p className="text-[13px] leading-[19px] text-muted-foreground">{t("subtitle")}</p>
      <div>
        <Button variant="gradient" asChild>
          <Link href="/dev/design">{t("designLink")}</Link>
        </Button>
      </div>
    </main>
  );
}

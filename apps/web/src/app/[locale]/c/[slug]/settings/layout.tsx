import { setRequestLocale } from "next-intl/server";
import { SettingsLayout } from "@/components/settings/settings-layout";

export default async function Layout({ children, params }: { children: React.ReactNode; params: Promise<{ locale: string; slug: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <SettingsLayout>{children}</SettingsLayout>;
}

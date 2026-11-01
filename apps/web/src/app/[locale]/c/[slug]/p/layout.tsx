import { setRequestLocale } from "next-intl/server";
import { SettingsLayout } from "@/components/settings/settings-layout";

/** A plugin page is in the settings nav, so the page draws that nav on its left. The route stays where it was. */
export default async function Layout({ children, params }: { children: React.ReactNode; params: Promise<{ locale: string; slug: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <SettingsLayout>{children}</SettingsLayout>;
}

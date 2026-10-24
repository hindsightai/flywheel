import type { Metadata } from "next";
import { Bricolage_Grotesque, Inter, JetBrains_Mono, Nunito } from "next/font/google";
import { NextIntlClientProvider, hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { TooltipProvider } from "@hindsight-os/ui";
import { routing } from "@/i18n/routing";
import { ThemeProvider } from "@/lib/theme-context";
import { THEME_INIT_SCRIPT } from "@/lib/theme-init-script";
import { QueryProvider } from "@/lib/query-provider";
import { ThemedToaster } from "@/components/themed-toaster";
import "../globals.css";

const inter = Inter({ subsets: ["latin"], weight: ["400", "500", "600", "700"], variable: "--font-sans", display: "swap" });
const mono = JetBrains_Mono({ subsets: ["latin"], weight: ["400", "500"], variable: "--font-mono", display: "swap" });
// P10a-ui: the game screen's faces. Loaded here with the others so the home never flashes a fallback.
const gameDisplay = Bricolage_Grotesque({ subsets: ["latin"], weight: ["600", "800"], variable: "--font-game-display", display: "swap" });
const gameBody = Nunito({ subsets: ["latin"], weight: ["500", "700", "800"], variable: "--font-game-body", display: "swap" });

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "app" });
  return { title: { default: t("name"), template: `%s · ${t("name")}` }, icons: { icon: "/favicon.png" } };
}

export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

export default async function LocaleLayout({ children, params }: { children: React.ReactNode; params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);

  return (
    <html lang={locale} className={`${inter.variable} ${mono.variable} ${gameDisplay.variable} ${gameBody.variable}`} suppressHydrationWarning>
      <body className="bg-background text-foreground">
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        <QueryProvider>
          <ThemeProvider>
            <TooltipProvider>
              <NextIntlClientProvider>{children}</NextIntlClientProvider>
            </TooltipProvider>
            <ThemedToaster />
          </ThemeProvider>
        </QueryProvider>
      </body>
    </html>
  );
}

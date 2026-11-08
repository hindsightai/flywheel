import type { Metadata } from "next";
import localFont from "next/font/local";
import { NextIntlClientProvider, hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { TooltipProvider } from "@hindsight-os/ui";
import { routing } from "@/i18n/routing";
import { ThemeProvider } from "@/lib/theme-context";
import { THEME_INIT_SCRIPT } from "@/lib/theme-init-script";
import { QueryProvider } from "@/lib/query-provider";
import { ThemedToaster } from "@/components/themed-toaster";
import { AgentCharacterLayer } from "@/components/agent-character/agent-character-layer";
import "../globals.css";

// The repository holds these two files, so a clean build needs no font download.
const inter = localFont({ src: "../fonts/inter-latin-wght-normal.woff2", weight: "100 900", variable: "--font-sans", display: "swap" });
const mono = localFont({ src: "../fonts/jetbrains-mono-latin-wght-normal.woff2", weight: "100 800", variable: "--font-mono", display: "swap" });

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
    <html lang={locale} className={`${inter.variable} ${mono.variable}`} suppressHydrationWarning>
      <body className="bg-background text-foreground">
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        <QueryProvider>
          <ThemeProvider>
            <TooltipProvider>
              <NextIntlClientProvider>{children}</NextIntlClientProvider>
            </TooltipProvider>
            <ThemedToaster />
            {/* The one WebGL canvas for every agent character. It loads three.js only on a page with a character. */}
            <AgentCharacterLayer />
          </ThemeProvider>
        </QueryProvider>
      </body>
    </html>
  );
}

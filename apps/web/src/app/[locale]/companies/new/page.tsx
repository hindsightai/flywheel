import { redirect } from "@/i18n/navigation";

/**
 * P9c: there is one way to start a company, the wizard, so a second one gets the same CEO, goal, project and first
 * task as the first. The old form made an empty company and left the operator on an empty dashboard.
 */
export default async function NewCompanyPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  redirect({ href: "/onboarding", locale });
}

import { redirect } from "next/navigation";
import { getFirstOrganizationSlug } from "@/lib/first-organization";

type Params = Promise<{ locale: string }>;

/** The catalog belongs to an organization. A link with none lands in the one this install starts with. */
export default async function Page({ params }: { params: Params }) {
  const { locale } = await params;
  redirect(`/${locale}/catalog/${await getFirstOrganizationSlug()}`);
}

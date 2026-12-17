import { redirect } from "next/navigation";
import { getFirstOrganizationSlug } from "@/lib/first-organization";

type Params = Promise<{ locale: string }>;

/** The answer comes from the API at request time. A build has no API to ask, so this page is never prerendered. */
export const dynamic = "force-dynamic";

/** The catalog belongs to an organization. A link with none lands in the one this install starts with. */
export default async function Page({ params }: { params: Params }) {
  const { locale } = await params;
  redirect(`/${locale}/catalog/${await getFirstOrganizationSlug()}`);
}

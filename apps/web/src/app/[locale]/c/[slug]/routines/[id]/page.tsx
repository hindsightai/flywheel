import { redirect } from "next/navigation";

type Params = Promise<{ locale: string; slug: string; id: string }>;

/** A routine's own URL opens its overview, which is the section somebody arriving means. */
export default async function Page({ params }: { params: Params }) {
  const { locale, slug, id } = await params;
  redirect(`/${locale}/c/${slug}/routines/${id}/overview`);
}

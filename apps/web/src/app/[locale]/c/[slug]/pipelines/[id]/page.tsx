import { redirect } from "next/navigation";

type Params = Promise<{ locale: string; slug: string; id: string }>;

/** A pipeline's own URL opens its settings, which is the only page it has. */
export default async function Page({ params }: { params: Params }) {
  const { locale, slug, id } = await params;
  redirect(`/${locale}/c/${slug}/pipelines/${id}/settings`);
}

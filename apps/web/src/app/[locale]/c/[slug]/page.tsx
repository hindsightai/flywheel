import { redirect } from "next/navigation";

type Params = Promise<{ locale: string; slug: string }>;

/**
 * The company root has no screen of its own. It held the Chief of Staff's conversation, which is gone, and the
 * solution catalog that replaces her is not built yet. Until it is, the company opens on its dashboard.
 */
export default async function Page({ params }: { params: Params }) {
  const { locale, slug } = await params;
  redirect(`/${locale}/c/${slug}/overview`);
}

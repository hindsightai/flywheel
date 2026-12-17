import { setRequestLocale } from "next-intl/server";
import { UserProfilePage } from "@/components/auth/user-profile-page";

type Params = Promise<{ locale: string; slug: string; userSlug: string }>;

export default async function Page({ params }: { params: Params }) {
  const { locale, userSlug } = await params;
  setRequestLocale(locale);
  return <UserProfilePage userSlug={userSlug} />;
}

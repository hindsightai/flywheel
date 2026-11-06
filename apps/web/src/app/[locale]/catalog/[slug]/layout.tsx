import { HarnessBanner } from "@/components/harness-banner";

/** The catalog has no company shell, and it is the first screen of a new install. It flags a missing sign-in too. */
export default async function CatalogLayout({ children, params }: { children: React.ReactNode; params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return (
    <>
      <HarnessBanner slug={slug} />
      {children}
    </>
  );
}

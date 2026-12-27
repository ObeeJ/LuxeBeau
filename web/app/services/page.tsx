import { Suspense } from "react";
import SiteShell, { Container } from "@/components/site/shell";
import { CardSkeletonGrid } from "@/components/site/states";
import { PageHeader } from "@/components/dashboard/widgets";
import { fetchArtisansServer, fetchedAtNow } from "@/lib/server-api";
import ServicesContent from "./services-content";

// Static, pre-built page: artisans are fetched here at build time.
// ?q= and ?city= in the address bar are handled in the browser.
export default async function ServicesPage() {
  const artisans = await fetchArtisansServer();
  return (
    <SiteShell>
      <Suspense
        fallback={
          <Container className="pt-8 md:pt-12">
            <PageHeader title="Book an artisan" />
            <CardSkeletonGrid className="mt-6" />
          </Container>
        }
      >
        <ServicesContent initialArtisans={artisans ?? undefined} fetchedAt={fetchedAtNow()} />
      </Suspense>
    </SiteShell>
  );
}

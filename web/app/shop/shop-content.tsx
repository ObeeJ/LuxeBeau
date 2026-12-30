"use client";

import { Dropdown } from "@/components/site/dropdown";
import { ArrowUpDown } from "@/components/icons";
import Link from "next/link";
import { useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Container } from "@/components/site/shell";
import { CategoryPill, ProductCard, SearchBar } from "@/components/site/catalog";
import { CardSkeletonGrid, EmptyState, LoadError } from "@/components/site/states";
import { Button } from "@/components/ui/button";
import { InviteButton } from "@/components/site/invite";
import { PageHeader } from "@/components/dashboard/widgets";
import { Cascade } from "@/components/motion/cascade";
import { allCategories } from "@/lib/categories";
import { useProducts } from "@/lib/queries";
import { type Product } from "@/lib/api";
import { useCart } from "@/lib/cart";

type Sort = "featured" | "price-asc" | "price-desc" | "rating";
type Audience = "Everyone" | "Her" | "Him";

interface Props {
  initialAll?: Product[];
  fetchedAt?: number;
}

export default function ShopContent({ initialAll, fetchedAt }: Props) {
  const searchParams = useSearchParams();
  const q = (searchParams.get("q") ?? "").trim();
  const [category, setCategory] = useState<string>(searchParams.get("category") ?? "All");
  const [audience, setAudience] = useState<Audience>("Everyone");
  const [sort, setSort] = useState<Sort>("featured");
  const { add } = useCart();

  // Seed React Query with server data so the first render is instant.
  // If the user types a new search, React Query fetches fresh results.
  const all = useProducts("", initialAll, fetchedAt);
  const results = useProducts(q, q ? undefined : initialAll, fetchedAt);

  const categories = useMemo(() => {
    const seen = new Map<string, string | undefined>();
    for (const p of all.data ?? []) {
      if (!seen.has(p.category) || (!seen.get(p.category) && p.imageUrl)) {
        seen.set(p.category, p.imageUrl);
      }
    }
    return allCategories([...seen].map(([name, image]) => ({ name, image })));
  }, [all.data]);

  const visible = useMemo(() => {
    const source = results.data ?? [];
    let list: Product[] =
      category === "All" ? source : source.filter((p) => p.category === category);

    if (audience === "Him") {
      list = list.filter(
        (p) =>
          p.category.toLowerCase().includes("grooming") ||
          p.name.toLowerCase().includes("beard") ||
          p.name.toLowerCase().includes("men") ||
          p.name.toLowerCase().includes("him") ||
          p.blurb.toLowerCase().includes("grooming"),
      );
    } else if (audience === "Her") {
      list = list.filter(
        (p) =>
          !p.category.toLowerCase().includes("grooming") &&
          !p.name.toLowerCase().includes("beard"),
      );
    }

    if (sort === "price-asc") list = [...list].sort((a, b) => a.priceNGN - b.priceNGN);
    if (sort === "price-desc") list = [...list].sort((a, b) => b.priceNGN - a.priceNGN);
    if (sort === "rating") list = [...list].sort((a, b) => b.rating - a.rating);
    return list;
  }, [results.data, category, audience, sort]);

  const noProducts = all.isSuccess && all.data.length === 0;
  const filtered = category !== "All" || audience !== "Everyone";

  return (
    <Container className="pt-8 md:pt-12">
      <PageHeader title={q ? `Results for "${q}"` : "Shop"} />

      {/* Nothing to search or filter in a shop with no products. */}
      {!noProducts && <>
      <div className="mt-6 flex flex-col gap-3 md:flex-row md:items-center">
        <SearchBar
          key={q}
          defaultValue={q}
          placeholder="Search products or brands"
          className="md:max-w-[480px]"
        />
        <div className="md:ml-auto">
          <Dropdown<Sort>
            label="Sort"
            icon={ArrowUpDown}
            value={sort}
            onChange={setSort}
            options={[
              { value: "featured", label: "Featured" },
              { value: "rating", label: "Top rated" },
              { value: "price-asc", label: "Price: low to high" },
              { value: "price-desc", label: "Price: high to low" },
            ]}
          />
        </div>
      </div>

      <div className="mt-5 flex items-center gap-2 border-b border-hairline pb-4">
        {(["Everyone", "Her", "Him"] as Audience[]).map((tab) => (
          <button
            key={tab}
            type="button"
            onClick={() => setAudience(tab)}
            className={`lb-press rounded-full px-4 py-1.5 text-[14px] font-semibold transition-all ${
              audience === tab
                ? "bg-ink text-surface shadow-soft"
                : "bg-surface text-muted hover:text-ink"
            }`}
          >
            {tab === "Everyone" ? "All for Everyone" : `For ${tab}`}
          </button>
        ))}
      </div>

      <div
        role="group"
        aria-label="Filter by category"
        className="no-scrollbar -mx-4 mt-4 flex gap-2 overflow-x-auto px-4 pb-2 sm:-mx-6 sm:px-6 lg:mx-0 lg:flex-wrap lg:px-0"
      >
        <CategoryPill
          label="All categories"
          active={category === "All"}
          onClick={() => setCategory("All")}
        />
        {categories.map((c) => (
          <CategoryPill
            key={c.name}
            label={c.name}
            image={c.image}
            active={category === c.name}
            onClick={() => setCategory(c.name)}
          />
        ))}
      </div>
      </>}

      <div className="mt-6 pb-16">
        {results.isLoading && !results.data ? (
          <CardSkeletonGrid />
        ) : results.isError ? (
          <LoadError
            onRetry={() => results.refetch()}
            message="We could not load the shelf. Please try again."
          />
        ) : visible.length === 0 ? (
          noProducts ? (
            <EmptyState
              size="page"
              art="shelf"
              title="The shelves are being filled"
              action={
                <>
                  <InviteButton to="seller">Open your shop</InviteButton>
                  <Button asChild size="lg" variant="outline"><Link href="/services">Find an artisan</Link></Button>
                </>
              }
            >
              Every seller is checked before they can list. The first products will appear here as soon as they are approved.
            </EmptyState>
          ) : (
            <EmptyState
              size="page"
              art="search"
              title={q ? `Nothing matches “${q}”` : "Nothing in this selection"}
              action={
                <>
                  {filtered && <Button onClick={() => { setCategory("All"); setAudience("Everyone"); }}>Clear filters</Button>}
                  {q && <Button asChild variant={filtered ? "outline" : "default"}><Link href="/shop">See all products</Link></Button>}
                </>
              }
            >
              {q ? "Check the spelling, or try a shorter word like “butter” or a brand name." : "Try another category, or show products for everyone."}
            </EmptyState>
          )
        ) : (
          <>
            <p
              className="mb-4 text-[13px] font-medium tracking-[-0.017em] text-muted"
              aria-live="polite"
            >
              {visible.length} product{visible.length === 1 ? "" : "s"}
            </p>
            <div className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 lg:grid-cols-4">
              {visible.map((p, idx) => (
                <Cascade key={p.id} index={idx}>
                  <ProductCard product={p} onAdd={add} />
                </Cascade>
              ))}
            </div>
          </>
        )}
      </div>
    </Container>
  );
}

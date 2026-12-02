"use client";

import Image from "next/image";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowLeft, ArrowRight, LayoutGrid, List, Package, Star } from "lucide-react";
import { CURATED_PRODUCT_LABEL } from "@/lib/curated-products";
import { CardChip, LinkButton, SectionHeading, ToggleChip, cardClasses, cn } from "@/components/ui";
import { useLocale, useT } from "@/lib/i18n-client";
import { editProductPath, productPath, type ProductRating } from "@/lib/post-types";

type ManagedProduct = {
  id: string;
  title: string | null;
  hidden: boolean;
  curated: boolean;
  cover?: string;
  rating: ProductRating;
  commentCount: number;
  latestComment?: string | null;
  viewCount: number | null;
};

export function AdminProductList({
  products,
  page,
  pages,
  viewsAvailable,
}: { products: ManagedProduct[]; page: number; pages: number; viewsAvailable: boolean }) {
  const tr = useT();
  const locale = useLocale();
  const grid = useSearchParams().get("view") === "grid";
  const editLabel = tr("Edit product");
  const reviewsLabel = tr("View reviews");
  const previous = tr("Previous");
  const next = tr("Next");

  function pageHref(target: number) {
    const params = new URLSearchParams();
    if (grid) params.set("view", "grid");
    if (target > 1) params.set("page", String(target));
    return `/admin/products${params.size ? `?${params}` : ""}`;
  }

  function selectView(nextGrid: boolean) {
    if (nextGrid === grid) return;
    const url = new URL(window.location.href);
    if (nextGrid) url.searchParams.set("view", "grid");
    else url.searchParams.delete("view");
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  }

  return (
    <section className="mt-8">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <SectionHeading title={tr("All products")} className="mb-0" />
        <div role="group" aria-label={tr("Product view")} className="flex items-center gap-2">
          <ToggleChip icon={List} selected={!grid} onClick={() => selectView(false)} className="min-h-11">
            {tr("List")}
          </ToggleChip>
          <ToggleChip icon={LayoutGrid} selected={grid} onClick={() => selectView(true)} className="min-h-11">
            {tr("Grid")}
          </ToggleChip>
        </div>
      </div>
      <p className="mb-4 text-sm text-ink-muted" role={viewsAvailable ? undefined : "status"}>
        {tr(viewsAvailable
          ? "Views count opens of published product details since tracking began."
          : "View counts are unavailable right now.")}
      </p>
      <div
        className={grid
          ? "grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3"
          : cardClasses({ padding: "none", className: "divide-y divide-line" })}
      >
        {products.map(({ id, title, hidden, curated, cover, rating, commentCount, latestComment, viewCount }) => {
          const name = title || tr("Untitled");
          const href = productPath(id);
          const hasReviews = commentCount > 0 || rating.count > 0;
          return (
            <article
              key={id}
              className={grid ? cardClasses({
                padding: "none", className: "flex min-w-0 flex-col overflow-hidden ring-1 ring-line",
              }) : undefined}
            >
              {grid && (
                <div className="relative grid aspect-video place-items-center bg-cream">
                  <Package className="size-8 text-ink-muted" strokeWidth={1.5} aria-hidden="true" />
                  {cover && (
                    <Image
                      key={cover}
                      src={cover}
                      alt=""
                      fill
                      unoptimized
                      sizes="(min-width: 1280px) 33vw, (min-width: 640px) 50vw, 100vw"
                      referrerPolicy="no-referrer"
                      onError={(event) => { event.currentTarget.hidden = true; }}
                      className="bg-cream object-contain"
                    />
                  )}
                </div>
              )}
              <div className={cn("flex gap-3 p-4", grid
                ? "flex-1 flex-col justify-between"
                : "flex-col lg:flex-row lg:items-start lg:justify-between sm:px-6")}>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                    <h3 className={cn("wrap-anywhere", grid ? "text-xl" : "text-base font-medium")}>
                      <Link href={href} prefetch={false} className="underline-offset-4 hover:underline">
                        {name}
                      </Link>
                    </h3>
                    {curated && <CardChip>{CURATED_PRODUCT_LABEL}</CardChip>}
                    {hidden && <CardChip>{tr("Hidden")}</CardChip>}
                  </div>
                  <dl className="mt-3 grid max-w-sm grid-cols-3 gap-2">
                    <Metric label={tr("Views")} count={viewCount} locale={locale} />
                    <Metric label={tr("Comments")} count={commentCount} locale={locale} />
                    <Metric label={tr("Ratings")} count={rating.count} locale={locale}>
                      {rating.average !== null && (
                        <span className="inline-flex items-center gap-0.5 text-xs font-normal text-ink-muted">
                          <Star className="size-3 shrink-0" fill="currentColor" aria-hidden="true" />
                          <span aria-hidden="true">{rating.average.toFixed(1)}</span>
                          <span className="sr-only">
                            {tr("{avg} out of 5").replace("{avg}", rating.average.toFixed(1))}
                          </span>
                        </span>
                      )}
                    </Metric>
                  </dl>
                  {latestComment && (
                    <blockquote className="mt-2 border-s-2 border-line ps-3 text-sm text-ink-muted">
                      <p className="line-clamp-2 wrap-anywhere">{latestComment}</p>
                    </blockquote>
                  )}
                </div>
                {(hasReviews || curated) && (
                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    {hasReviews && (
                      <LinkButton
                        href={commentCount > 0 ? `${href}#comments` : href}
                        prefetch={false}
                        variant="ghost"
                        size="sm"
                        aria-label={`${reviewsLabel} · ${name}`}
                        className="min-h-11"
                      >
                        {reviewsLabel}
                      </LinkButton>
                    )}
                    {curated && (
                      <LinkButton
                        href={editProductPath(id)}
                        prefetch={false}
                        variant="secondary"
                        size="sm"
                        aria-label={`${editLabel} · ${name}`}
                        className="min-h-11"
                      >
                        {editLabel}
                      </LinkButton>
                    )}
                  </div>
                )}
              </div>
            </article>
          );
        })}
      </div>
      {pages > 1 && (
        <nav aria-label={tr("Product pages")} className="mt-4 flex flex-wrap items-center justify-between gap-2">
          {page > 1 ? (
            <LinkButton href={pageHref(page - 1)} prefetch={false} variant="secondary" size="sm" className="min-h-11">
              <ArrowLeft className="size-4" aria-hidden="true" /> {previous}
            </LinkButton>
          ) : <span />}
          <span className="text-sm tabular-nums text-ink-muted">
            {tr("Page {page} of {total}").replace("{page}", String(page)).replace("{total}", String(pages))}
          </span>
          {page < pages ? (
            <LinkButton href={pageHref(page + 1)} prefetch={false} variant="secondary" size="sm" className="min-h-11">
              {next} <ArrowRight className="size-4" aria-hidden="true" />
            </LinkButton>
          ) : <span />}
        </nav>
      )}
    </section>
  );
}

function Metric({ label, count, locale, children }: {
  label: string;
  count: number | null;
  locale: string;
  children?: React.ReactNode;
}) {
  const tr = useT();
  return (
    <div className="min-w-0">
      <dt className="text-xs leading-snug text-ink-muted">{label}</dt>
      <dd className="mt-1 flex flex-wrap items-baseline gap-x-1.5 text-sm font-semibold tabular-nums text-ink">
        {count === null ? (
          <><span aria-hidden="true">—</span><span className="sr-only">{tr("Unavailable")}</span></>
        ) : <span className="wrap-anywhere">{count.toLocaleString(locale)}</span>}
        {children}
      </dd>
    </div>
  );
}

import { notFound, redirect } from "next/navigation";
import { AdminTabs } from "@/components/AdminTabs";
import { EmptyState, Section, SectionHeading } from "@/components/ui";
import { isAdminUser } from "@/lib/admin";
import { getBlockedIds } from "@/lib/blocking";
import { CURATED_PRODUCT_LABEL } from "@/lib/curated-products";
import { tServer } from "@/lib/i18n-server";
import { getProductRatings } from "@/lib/product-ratings";
import { UNRATED, postImages } from "@/lib/post-types";
import { PRODUCT_KIND } from "@/lib/public-post";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { webUrl } from "@/lib/web-url";
import { AdminProductList } from "./AdminProductList";
import { CuratedProductEditor } from "./CuratedProductEditor";

const PAGE_SIZE = 12;
export const maxDuration = 60;

export default async function AdminProductsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string | string[]; view?: string | string[] }>;
}) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user || !(await isAdminUser(supabase, user))) notFound();

  const [params, blocked] = await Promise.all([searchParams, getBlockedIds(user.id)]);
  const requestedPage = typeof params.page === "string" ? Number(params.page) : 1;
  const page = Number.isSafeInteger(requestedPage * PAGE_SIZE) && Number.isInteger(requestedPage) && requestedPage > 0
    ? requestedPage
    : 1;
  const start = (page - 1) * PAGE_SIZE;

  const admin = createAdminClient();
  const query = admin.from("forum_posts")
    .select(`
      id, title, hidden, image_url, image_urls,
      availability:products!products_listing_id_fkey!inner(is_curated),
      comment_stats:forum_comments(count),
      latest_comment:forum_comments(content)
    `, { count: "exact" })
    .eq("kind", PRODUCT_KIND)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .order("created_at", { referencedTable: "latest_comment", ascending: false })
    .order("id", { referencedTable: "latest_comment", ascending: false })
    .limit(1, { referencedTable: "latest_comment" })
    .range(start, start + PAGE_SIZE - 1);
  if (blocked.size) {
    query.not("latest_comment.author_id", "in", `(${[...blocked].join(",")})`);
  }

  const [{ data: products, error, count }, title, intro] = await Promise.all([
    query,
    tServer("Products"),
    tServer("List products made by other people. Review the details before publishing them on Cofoundee."),
  ]);
  if (page > 1 && (error?.code === "PGRST103" || (!error && !products?.length))) {
    redirect(params.view === "grid" ? "/admin/products?view=grid" : "/admin/products");
  }

  const ids = products?.map(({ id }) => id) ?? [];
  const [ratings, views] = await Promise.all([
    getProductRatings(ids),
    ids.length
      ? admin.from("product_view_stats").select("product_id, view_count").in("product_id", ids)
      : { data: [], error: null },
  ]);
  const viewCounts = new Map(views.data?.map((row) => [row.product_id, Number(row.view_count)]));
  if (views.error && views.error.code !== "PGRST205") {
    console.error("[admin.products.views]", views.error.code);
  }

  return (
    <Section>
      <AdminTabs />
      <h1 className="text-d2 mb-4">{title}</h1>
      <SectionHeading title={CURATED_PRODUCT_LABEL} className="mb-2" />
      <p className="mb-4 max-w-[640px] text-sm text-ink-muted">{intro}</p>
      <CuratedProductEditor />
      {error ? (
        <p role="alert" className="mt-8 text-sm text-danger-ink">
          {await tServer("Couldn’t load products. Refresh to try again.")}
        </p>
      ) : products?.length ? (
        <AdminProductList
          page={page}
          pages={Math.ceil((count ?? products.length) / PAGE_SIZE)}
          viewsAvailable={!views.error}
          products={products.map((row) => {
            // The unique listing_id relation is to one product.
            const availability = Array.isArray(row.availability) ? row.availability[0] : row.availability;
            return {
              id: row.id,
              title: row.title,
              hidden: row.hidden,
              curated: availability?.is_curated === true,
              cover: webUrl(postImages(row)[0])?.href,
              rating: ratings.get(row.id) ?? UNRATED,
              commentCount: row.comment_stats?.[0]?.count ?? 0,
              latestComment: row.latest_comment?.[0]?.content,
              viewCount: views.error ? null : viewCounts.get(row.id) ?? 0,
            };
          })}
        />
      ) : (
        <div className="mt-8">
          <SectionHeading title={await tServer("All products")} />
          <EmptyState dense description={await tServer("No products to display yet.")} />
        </div>
      )}
    </Section>
  );
}

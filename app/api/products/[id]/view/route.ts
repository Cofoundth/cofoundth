import { isUuid } from "@/lib/slug";
import { createAdminClient } from "@/lib/supabase/admin";

export async function POST(request: Request, { params }: RouteContext<"/api/products/[id]/view">) {
  const site = request.headers.get("sec-fetch-site");
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  // Next can normalize request.url to an internal hostname behind a proxy.
  const sameOrigin = site
    ? site === "same-origin"
    : !origin || origin === `https://${host}` || origin === `http://${host}`;
  if (!sameOrigin) return new Response(null, { status: 403 });

  const { id } = await params;
  const viewId = request.headers.get("x-product-view-id");
  if (!isUuid(id) || !viewId || !isUuid(viewId)) {
    return new Response(null, { status: 400 });
  }

  const { error } = await createAdminClient().rpc("record_product_view", {
    view_id: viewId,
    listing_id: id,
  });
  if (error) {
    return new Response(null, { status: 503 });
  }

  return new Response(null, { status: 204 });
}

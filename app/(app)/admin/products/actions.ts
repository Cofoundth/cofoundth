"use server";

import { revalidatePath } from "next/cache";
import { isAdminUser } from "@/lib/admin";
import {
  CURATED_SCREENSHOT_BYTES_ERROR,
  curatedScreenshotLinks,
  MAX_CURATED_PRODUCTS,
  PRODUCT_IMPORT_COLUMNS,
  validateCuratedProduct,
  type CuratedProductInput,
} from "@/lib/curated-products";
import { tServer } from "@/lib/i18n-server";
import { filesIn, removePostImages, uploadAll, uploadPostImage } from "@/lib/post-image-upload";
import { MAX_UPLOAD_IMAGE_BYTES, productPath } from "@/lib/post-types";
import { downloadScreenshot } from "@/lib/remote-screenshot";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SCREENSHOT_CONCURRENCY = 8;
const SCREENSHOT_BATCH_TIMEOUT_MS = 45_000;

type PublishResult =
  | { published: { id: string; title: string }[]; error?: undefined }
  | { error: string; published?: undefined };

function confirmPublished(published: { id: string; title: string }[]) {
  revalidatePath("/");
  revalidatePath("/products");
  revalidatePath("/admin/products");
  revalidatePath("/admin/posts");
  for (const { id } of published) revalidatePath(productPath(id));
  return { published };
}

export async function publishCuratedProducts(formData: FormData): Promise<PublishResult> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user || !(await isAdminUser(supabase, user))) return { error: "Not allowed." };
  let drafts: unknown;
  try {
    drafts = JSON.parse(String(formData.get("drafts")));
  } catch {
    return { error: "Invalid product preview. Try again." };
  }
  if (!Array.isArray(drafts) || drafts.length === 0 || drafts.length > MAX_CURATED_PRODUCTS)
    return { error: "Review up to 50 products at a time." };

  const ids = new Set<string>();
  const rows = [];
  for (const draft of drafts) {
    if (!draft || typeof draft.id !== "string" || !UUID.test(draft.id) || ids.has(draft.id) ||
        !draft.input || PRODUCT_IMPORT_COLUMNS.some((column) => typeof draft.input[column] !== "string"))
      return { error: "Invalid product preview. Try again." };
    const files = filesIn(formData, draft.id);
    const parsed = validateCuratedProduct(draft.input as CuratedProductInput, files.length);
    if (!parsed.entry) return { error: parsed.error };
    ids.add(draft.id);
    rows.push({
      entry: { id: draft.id as string, ...parsed.entry },
      files,
      links: curatedScreenshotLinks(draft.input.screenshots),
      savedLinks: new Array<string>(parsed.entry.image_urls.length),
    });
  }

  const files = rows.flatMap((row) => row.files);
  if (files.reduce((sum, file) => sum + file.size, 0) > MAX_UPLOAD_IMAGE_BYTES)
    return { error: CURATED_SCREENSHOT_BYTES_ERROR };

  const admin = createAdminClient();
  const published = rows.map(({ entry: { id, title } }) => ({ id, title }));
  // A confirmed retry must work even if the original screenshot hosts have since gone offline.
  const { data: existing } = await admin.from("products").select("id")
    .in("id", [...ids]).eq("owner_id", user.id).eq("is_curated", true).not("listing_id", "is", null);
  if (existing?.length === ids.size) return confirmPublished(published);

  const uploaded = await uploadAll(
    user.id, files, "curated-products.publish", "Couldn't upload the screenshots. No products were published.",
  );
  if (!uploaded.uploads) return { error: uploaded.error };
  const uploads = [...uploaded.uploads];

  const jobs = rows.flatMap(({ entry, links, savedLinks }) =>
    entry.image_urls.map((url, index) => ({
      url, index, title: entry.title, linkNumber: links.indexOf(url) + 1, savedLinks,
    })),
  );
  const signal = AbortSignal.timeout(SCREENSHOT_BATCH_TIMEOUT_MS);
  for (let start = 0; start < jobs.length; start += SCREENSHOT_CONCURRENCY) {
    const batch = jobs.slice(start, start + SCREENSHOT_CONCURRENCY);
    const results = await Promise.allSettled(batch.map(async ({ url, index, savedLinks }) => {
      const file = await downloadScreenshot(url, signal);
      const uploaded = await uploadPostImage(user.id, file);
      if (!uploaded.url) throw new Error("Screenshot storage upload failed.");
      uploads.push(uploaded);
      savedLinks[index] = uploaded.url;
    }));
    const failedIndex = results.findIndex((result) => result.status === "rejected");
    if (failedIndex >= 0) {
      await removePostImages(uploads);
      if (signal.aborted) {
        return { error: "Saving screenshot links took too long. Publish fewer products at a time." };
      }
      const { title, linkNumber } = batch[failedIndex];
      const message = await tServer("Couldn’t save screenshot {n} for “{name}”. Check the link or upload the image.");
      return { error: message.replace("{n}", String(linkNumber)).replace("{name}", () => title) };
    }
  }

  let last = 0;
  const entries = rows.map(({ entry, files, savedLinks }) => {
    const screenshots = uploaded.uploads.slice(last, last + files.length);
    last += files.length;
    return { ...entry, image_urls: [...savedLinks, ...screenshots.map(({ url }) => url)] };
  });
  const { error } = await admin.rpc("publish_curated_products", {
    publisher_id: user.id,
    entries,
  });
  if (error) {
    // A SQL error rolls back the batch. A lost response may have committed it.
    if (/^[A-Z0-9]{5}$/.test(error.code)) await removePostImages(uploads);
    if (error.message === "curated_product_publisher_unavailable")
      return { error: "Publish from an active founder admin account." };
    console.error("[curated-products.publish]", error.code);
    return { error: "Publication could not be confirmed. Retry the same preview." };
  }

  if (uploads.length) {
    // A retry can succeed with the previous rows. Clean up only this attempt's
    // uploads that the published listings reference nowhere.
    const { data: listings } = await admin.from("forum_posts").select("image_urls").in("id", [...ids]);
    if (listings) {
      const referenced = new Set(listings.flatMap(({ image_urls }) => image_urls ?? []));
      await removePostImages(uploads.filter(({ url }) => !referenced.has(url)));
    }
  }

  return confirmPublished(published);
}

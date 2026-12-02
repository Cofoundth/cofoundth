"use client";

import { useEffect, useRef } from "react";

export function ProductViewTracker({ productId }: { productId: string }) {
  const sent = useRef(false);

  useEffect(() => {
    function recordWhenVisible() {
      if (sent.current || document.visibilityState !== "visible") return;
      const viewId = globalThis.crypto?.randomUUID?.();
      if (!viewId) return;
      sent.current = true;
      void fetch(`/api/products/${productId}/view`, {
        method: "POST",
        headers: { "x-product-view-id": viewId },
        keepalive: true,
      }).catch(() => {
        // Analytics should never interrupt product browsing.
      });
    }

    recordWhenVisible();
    document.addEventListener("visibilitychange", recordWhenVisible);
    return () => document.removeEventListener("visibilitychange", recordWhenVisible);
  }, [productId]);

  return null;
}

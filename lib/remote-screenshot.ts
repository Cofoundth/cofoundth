import "server-only";

import type { LookupAddress } from "node:dns";
import { lookup } from "node:dns/promises";
import type { IncomingMessage } from "node:http";
import { request } from "node:https";
import { BlockList } from "node:net";
import { MAX_POST_IMAGE_BYTES } from "@/lib/post-types";
import { MAX_LINK_LENGTH } from "@/lib/write-limits";

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 3;
const DOWNLOAD_TIMEOUT_MS = 8_000;

const nonPublicAddresses = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24],
  ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16],
  ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24],
  ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) nonPublicAddresses.addSubnet(network, prefix);

const publicIpv6 = new BlockList();
publicIpv6.addSubnet("2000::", 3, "ipv6");
for (const [network, prefix] of [
  ["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20],
] as const) nonPublicAddresses.addSubnet(network, prefix, "ipv6");

function isPublicAddress({ address, family }: LookupAddress) {
  if (family === 4) return !nonPublicAddresses.check(address, "ipv4");
  return family === 6 && publicIpv6.check(address, "ipv6") &&
    !nonPublicAddresses.check(address, "ipv6");
}

async function publicAddress(url: URL, signal: AbortSignal) {
  signal.throwIfAborted();
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = await new Promise<LookupAddress[]>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    void lookup(host, { all: true }).then(resolve, reject).finally(() => {
      signal.removeEventListener("abort", onAbort);
    });
  });
  if (!addresses.length || !addresses.every(isPublicAddress)) {
    throw new Error("Screenshot host must resolve to public addresses.");
  }
  return addresses.find(({ family }) => family === 4) ?? addresses[0];
}

async function requestImage(url: URL, signal: AbortSignal) {
  if (url.protocol !== "https:" || url.username || url.password || url.href.length > MAX_LINK_LENGTH) {
    throw new Error("Invalid screenshot URL.");
  }
  // Pin the vetted IP while retaining the original hostname for TLS validation.
  const { address, family } = await publicAddress(url, signal);
  return new Promise<IncomingMessage>((resolve, reject) => {
    request(url, {
      agent: false,
      family,
      signal,
      headers: { Accept: "image/jpeg,image/png,image/webp,image/gif" },
      lookup: (_host, _options, callback) => callback(null, address, family),
    }, resolve).once("error", reject).end();
  });
}

function imageType(bytes: Buffer) {
  if (bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return "image/jpeg";
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  const signature = bytes.toString("ascii", 0, 6);
  if (signature === "GIF87a" || signature === "GIF89a") return "image/gif";
  if (bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  return null;
}

export async function downloadScreenshot(raw: string, batchSignal: AbortSignal): Promise<File> {
  const signal = AbortSignal.any([batchSignal, AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS)]);
  let url = new URL(raw);

  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
    const response = await requestImage(url, signal);
    if (REDIRECT_STATUSES.has(response.statusCode ?? 0) && response.headers.location) {
      response.destroy();
      url = new URL(response.headers.location, url);
      continue;
    }

    if (response.statusCode !== 200 || Number(response.headers["content-length"]) > MAX_POST_IMAGE_BYTES) {
      response.destroy();
      throw new Error("Screenshot is unavailable or exceeds 5 MB.");
    }

    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of response) {
      size += chunk.length;
      if (size > MAX_POST_IMAGE_BYTES) throw new Error("Screenshot exceeds 5 MB.");
      chunks.push(chunk);
    }
    const bytes = Buffer.concat(chunks, size);
    const type = imageType(bytes);
    if (!type) throw new Error("Screenshot must be a JPG, PNG, WebP, or GIF.");
    return new File([bytes], "screenshot", { type });
  }
  throw new Error("Too many screenshot redirects.");
}

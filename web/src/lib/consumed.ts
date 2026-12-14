import { promises as fs } from "fs";
import path from "path";

/**
 * Single-use receipts: each on-chain call id may unlock exactly ONE gateway call.
 *
 * - On Netlify (NETLIFY=true or NETLIFY_BLOBS_CONTEXT present) consumed call ids are
 *   recorded in the Netlify Blobs store "orbitpay-consumed" (strong consistency), so
 *   the record survives cold starts and is shared by every function instance.
 *   The claim is atomic: `set(key, ..., { onlyIfNew: true })` is a conditional write,
 *   so of two concurrent requests for the same receipt exactly one gets
 *   `modified: true` and the other is told the receipt is already used.
 * - Elsewhere (local dev, tests, next start) an exclusive-create file
 *   (`wx`) in ORBITPAY_CONSUMED_DIR (default /tmp/orbitpay-consumed) gives the same
 *   only-if-new semantics on one machine.
 *
 * Reliability (same pattern as kazora/src/lib/storage.ts):
 *  1. Blobs is called with the UNPATCHED global fetch. Next.js patches
 *     globalThis.fetch inside route handlers and the Netlify runtime stashes the
 *     original under Symbol.for("nf-not-patched-fetch"); the Blobs client would
 *     otherwise capture the patched fetch and its requests never settle.
 *  2. Every Blobs call has a hard deadline enforced with an AbortController.
 *
 * Fail closed: if the store cannot be reached on Netlify, the receipt is NOT
 * unlocked (the caller gets 503), because allowing it could permit reuse.
 */

export const CONSUMED_STORE_NAME = "orbitpay-consumed";
export const BLOBS_TIMEOUT_MS = Number(process.env.ORBITPAY_BLOBS_TIMEOUT_MS) || 4000;

export type ClaimResult = "claimed" | "already_used" | "unavailable";

export function consumedKey(callId: number): string {
  return `call-${callId}`;
}

export function isNetlifyEnvironment(env: Record<string, string | undefined> = process.env): boolean {
  if (env.ORBITPAY_FORCE_FS === "true") return false;
  return env.NETLIFY === "true" || Boolean(env.NETLIFY_BLOBS_CONTEXT);
}

type FetchFn = typeof globalThis.fetch;

export function getUnpatchedFetch(): FetchFn {
  const g = globalThis as unknown as Record<symbol, FetchFn | undefined> & {
    fetch: FetchFn & { _nextOriginalFetch?: FetchFn };
  };
  const stashed = g[Symbol.for("nf-not-patched-fetch")];
  if (typeof stashed === "function") return stashed;
  const base = g.fetch._nextOriginalFetch ?? g.fetch;
  return ((input, init) =>
    base(input, { ...init, next: { internal: true } } as RequestInit)) as FetchFn;
}

async function withDeadline<T>(op: (fetchImpl: FetchFn) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error(`Netlify Blobs timed out after ${BLOBS_TIMEOUT_MS}ms`));
    }, BLOBS_TIMEOUT_MS);
  });
  const base = getUnpatchedFetch();
  const signal = controller.signal;
  const fetchImpl = ((input, init) => {
    if (signal.aborted) return Promise.reject(new Error("Netlify Blobs request aborted (deadline)"));
    return base(input, { ...init, signal });
  }) as FetchFn;
  const work = op(fetchImpl);
  work.catch(() => {});
  try {
    return await Promise.race([work, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

async function claimInBlobs(callId: number): Promise<ClaimResult> {
  try {
    return await withDeadline(async (fetchImpl) => {
      const { getStore } = await import("@netlify/blobs");
      const store = getStore({ name: CONSUMED_STORE_NAME, consistency: "strong", fetch: fetchImpl });
      const res = await store.set(
        consumedKey(callId),
        JSON.stringify({ callId, consumedAt: new Date().toISOString() }),
        { onlyIfNew: true },
      );
      return res.modified ? "claimed" : "already_used";
    });
  } catch (err) {
    console.error(
      "[orbitpay] could not record receipt consumption in Netlify Blobs:",
      err instanceof Error ? err.message : String(err),
    );
    return "unavailable";
  }
}

function consumedDir(): string {
  return process.env.ORBITPAY_CONSUMED_DIR || path.join("/tmp", "orbitpay-consumed");
}

async function claimInFiles(callId: number): Promise<ClaimResult> {
  const dir = consumedDir();
  try {
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(
      path.join(dir, consumedKey(callId)),
      JSON.stringify({ callId, consumedAt: new Date().toISOString() }),
      { flag: "wx" },
    );
    return "claimed";
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "EEXIST") return "already_used";
    console.error("[orbitpay] could not record receipt consumption:", err);
    return "unavailable";
  }
}

/** Atomically mark a call id as used. Only the first caller gets "claimed". */
export async function claimReceipt(callId: number): Promise<ClaimResult> {
  if (isNetlifyEnvironment()) return claimInBlobs(callId);
  return claimInFiles(callId);
}

import { ORBITPAY } from "../config";

export type ToolResult = {
  tool: string;
  ok: true;
  data: Record<string, unknown>;
  fetchedAt: string;
};

export async function executeTool(
  slug: string,
  params: Record<string, string>,
): Promise<ToolResult> {
  switch (slug) {
    case "fx-live":
      return runFxLive(params);
    case "web-extract":
      return runWebExtract(params);
    case "tx-audit":
      return runTxAudit(params);
    default:
      throw new Error(`Unknown tool slug: ${slug}`);
  }
}

async function runFxLive(params: Record<string, string>): Promise<ToolResult> {
  const base = (params.base || "usd").toLowerCase();
  const symbols = (params.symbols || "xlm,btc,eth,ngn,zar,kes").toLowerCase();
  // CoinGecko simple/price — free public endpoint
  const idsMap: Record<string, string> = {
    xlm: "stellar",
    btc: "bitcoin",
    eth: "ethereum",
    usdc: "usd-coin",
    sol: "solana",
  };
  const vs = base === "usd" ? "usd" : base;
  const ids = symbols
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => idsMap[s] || s)
    .join(",");

  const url = `https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(ids)}&vs_currencies=${encodeURIComponent(vs)}`;
  const res = await fetch(url, { headers: { Accept: "application/json" }, next: { revalidate: 30 } });
  if (!res.ok) {
    throw new Error(`CoinGecko error ${res.status}`);
  }
  const prices = await res.json();

  // Also pull USD/ZMW-style fiat via exchangerate.host alternative: open.er-api.com free
  let fiat: Record<string, number> | null = null;
  try {
    const fxRes = await fetch("https://open.er-api.com/v6/latest/USD", {
      next: { revalidate: 60 },
    });
    if (fxRes.ok) {
      const fx = await fxRes.json();
      fiat = {
        ZMW: fx.rates?.ZMW,
        NGN: fx.rates?.NGN,
        KES: fx.rates?.KES,
        ZAR: fx.rates?.ZAR,
        GHS: fx.rates?.GHS,
        EUR: fx.rates?.EUR,
      };
    }
  } catch {
    fiat = null;
  }

  return {
    tool: "fx-live",
    ok: true,
    fetchedAt: new Date().toISOString(),
    data: {
      base: vs,
      crypto: prices,
      fiatUsdCross: fiat,
      source: ["coingecko", fiat ? "open.er-api.com" : null].filter(Boolean),
    },
  };
}

async function runWebExtract(params: Record<string, string>): Promise<ToolResult> {
  const target = params.url || "https://stellar.org";
  let parsed: URL;
  try {
    parsed = new URL(target);
  } catch {
    throw new Error("Invalid url parameter");
  }
  if (!["http:", "https:"].includes(parsed.protocol)) {
    throw new Error("Only http/https URLs allowed");
  }

  const res = await fetch(parsed.toString(), {
    headers: {
      "User-Agent": "OrbitPayBot/1.0 (+https://orbitpay.local; AI-agent micropayments demo)",
      Accept: "text/html,application/xhtml+xml",
    },
    signal: AbortSignal.timeout(12000),
  });
  const html = await res.text();
  const title =
    html.match(/<title[^>]*>([^<]{1,200})<\/title>/i)?.[1]?.trim() || null;
  const description =
    html.match(
      /<meta[^>]+name=["']description["'][^>]+content=["']([^"']{1,400})["']/i,
    )?.[1] ||
    html.match(
      /<meta[^>]+content=["']([^"']{1,400})["'][^>]+name=["']description["']/i,
    )?.[1] ||
    null;
  const ogImage =
    html.match(
      /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i,
    )?.[1] || null;

  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 500);

  return {
    tool: "web-extract",
    ok: true,
    fetchedAt: new Date().toISOString(),
    data: {
      url: parsed.toString(),
      status: res.status,
      title,
      description,
      ogImage,
      summary: text,
    },
  };
}

async function runTxAudit(params: Record<string, string>): Promise<ToolResult> {
  const id =
    params.account ||
    params.address ||
    params.contract ||
    ORBITPAY.agentAddress;

  if (id.startsWith("C") && id.length === 56) {
    // Contract — fetch from Horizon contract or RPC
    const horizon = await fetch(
      `${ORBITPAY.horizonUrl}/contracts/${id}`,
    ).catch(() => null);
    let horizonJson: unknown = null;
    if (horizon?.ok) horizonJson = await horizon.json();

    const rpcRes = await fetch(ORBITPAY.rpcUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "getLedgerEntries",
        params: {
          keys: [
            // Contract instance key is complex; provide getContractData via getLedgerEntries is hard.
            // Use getHealth + contract info via stellar expert pattern: just return horizon + rpc health.
          ],
        },
      }),
    }).catch(() => null);

    let rpcHealth: unknown = null;
    try {
      const h = await fetch(ORBITPAY.rpcUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getHealth" }),
      });
      rpcHealth = await h.json();
    } catch {
      rpcHealth = null;
    }

    return {
      tool: "tx-audit",
      ok: true,
      fetchedAt: new Date().toISOString(),
      data: {
        type: "contract",
        id,
        horizon: horizonJson,
        rpcHealth,
        explorer: `https://stellar.expert/explorer/testnet/contract/${id}`,
        note: rpcRes ? "RPC reachable" : "RPC probe skipped",
      },
    };
  }

  // Classic account
  const res = await fetch(`${ORBITPAY.horizonUrl}/accounts/${id}`);
  if (!res.ok) {
    throw new Error(`Horizon account lookup failed: ${res.status}`);
  }
  const account = await res.json();
  return {
    tool: "tx-audit",
    ok: true,
    fetchedAt: new Date().toISOString(),
    data: {
      type: "account",
      id,
      balances: account.balances,
      subentry_count: account.subentry_count,
      sequence: account.sequence,
      last_modified_time: account.last_modified_time,
      signers: account.signers,
      explorer: `https://stellar.expert/explorer/testnet/account/${id}`,
    },
  };
}

"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

type Tool = {
  id: number;
  slug: string;
  name: string;
  description: string;
  price_per_call: string;
  priceXlm: string;
  active: boolean;
  total_calls: number;
  total_earned: string;
  provider: string;
};

type StatsPayload = {
  stats: { total_tools: number; total_calls: number; total_volume: string; totalVolumeXlm: string };
  agentPolicy: {
    agent: string;
    max_per_call: string;
    daily_cap: string;
    spent_today: string;
    maxPerCallXlm: string;
    dailyCapXlm: string;
    spentTodayXlm: string;
    revoked: boolean;
  } | null;
  contractId: string;
};

type StepLog = {
  step: number;
  title: string;
  status: "pending" | "ok" | "fail" | "info";
  detail?: string;
  link?: string;
};

const SHORT = (s: string, n = 6) =>
  s.length > 14 ? `${s.slice(0, n)}…${s.slice(-n)}` : s;

type Props = {
  initialTools?: Tool[];
  initialStats?: StatsPayload | null;
};

export default function OrbitPayApp({ initialTools = [], initialStats = null }: Props) {
  const [tools, setTools] = useState<Tool[]>(initialTools);
  const [stats, setStats] = useState<StatsPayload | null>(initialStats);
  const [selected, setSelected] = useState<string>("fx-live");
  const [loading, setLoading] = useState(false);
  const [logs, setLogs] = useState<StepLog[]>([]);
  const [result, setResult] = useState<unknown>(null);
  const [error, setError] = useState<string | null>(null);
  const [paramUrl, setParamUrl] = useState("https://stellar.org");
  const [paramAccount, setParamAccount] = useState(
    "GCIJ3VFB3ZHZ6GEQ22TWXRGXOPCIODWLNQG7PE454EUM24CRBR2HYQ2M",
  );
  const [regSlug, setRegSlug] = useState("my-tool");
  const [regName, setRegName] = useState("My Agent Tool");
  const [regDesc, setRegDesc] = useState("Describe what this paid API does");
  const [regPrice, setRegPrice] = useState("0.05");
  const [regMsg, setRegMsg] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const [t, s] = await Promise.all([
      fetch("/api/tools").then((r) => r.json()),
      fetch("/api/stats").then((r) => r.json()),
    ]);
    if (t.tools) setTools(t.tools);
    if (s.stats) setStats(s);
  }, []);

  useEffect(() => {
    refresh().catch((e) => setError(String(e)));
  }, [refresh]);

  const selectedTool = useMemo(
    () => tools.find((t) => t.slug === selected) || null,
    [tools, selected],
  );

  async function runAgentFlow(opts?: { forceOverLimit?: boolean }) {
    if (!selectedTool) return;
    setLoading(true);
    setError(null);
    setResult(null);
    const steps: StepLog[] = [
      { step: 1, title: "HTTP 402 probe (unpaid)", status: "pending" },
      { step: 2, title: "On-chain pay_for_call (Testnet)", status: "pending" },
      { step: 3, title: "Verify CallReceipt", status: "pending" },
      { step: 4, title: "Fetch live tool output", status: "pending" },
    ];
    setLogs([...steps]);

    try {
      // Step 1: unpaid request → 402
      const unpaid = await fetch(`/api/gateway/${selectedTool.slug}`);
      const unpaidBody = await unpaid.json();
      steps[0] = {
        step: 1,
        title: "HTTP 402 probe (unpaid)",
        status: unpaid.status === 402 ? "ok" : "fail",
        detail: `HTTP ${unpaid.status} · price ${unpaidBody.priceXlm ?? "?"} XLM · toolId ${unpaidBody.toolId ?? "?"}`,
      };
      setLogs([...steps]);
      if (unpaid.status !== 402) throw new Error("Expected HTTP 402 without payment headers");

      if (opts?.forceOverLimit) {
        const over = await fetch("/api/agent/pay", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            toolId: selectedTool.id,
            forceOverLimit: true,
            requestedStroops: "2000000",
          }),
        });
        const overBody = await over.json();
        steps[1] = {
          step: 2,
          title: "Guardrail: over max_per_call",
          status: overBody.rejected ? "ok" : "fail",
          detail: overBody.message || JSON.stringify(overBody),
        };
        steps[2] = { step: 3, title: "Verify CallReceipt", status: "info", detail: "Skipped — payment rejected by policy" };
        steps[3] = { step: 4, title: "Fetch live tool output", status: "info", detail: "Skipped" };
        setLogs([...steps]);
        setResult(overBody);
        return;
      }

      // Step 2: real pay
      const payRes = await fetch("/api/agent/pay", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ toolId: selectedTool.id }),
      });
      const pay = await payRes.json();
      if (!payRes.ok || !pay.ok) {
        steps[1] = {
          step: 2,
          title: "On-chain pay_for_call (Testnet)",
          status: "fail",
          detail: pay.message || pay.error,
        };
        setLogs([...steps]);
        throw new Error(pay.message || "pay_for_call failed");
      }
      steps[1] = {
        step: 2,
        title: "On-chain pay_for_call (Testnet)",
        status: "ok",
        detail: `call_id=${pay.callId}`,
        link: pay.explorer,
      };
      setLogs([...steps]);

      // Step 3: verify receipt
      const recRes = await fetch(`/api/receipts/${pay.callId}`);
      const rec = await recRes.json();
      steps[2] = {
        step: 3,
        title: "Verify CallReceipt",
        status: recRes.ok ? "ok" : "fail",
        detail: recRes.ok
          ? `amount ${rec.receipt.amountXlm} XLM · tool #${rec.receipt.tool_id}`
          : rec.error,
      };
      setLogs([...steps]);

      // Step 4: paid gateway call
      const qs = new URLSearchParams();
      if (selectedTool.slug === "web-extract") qs.set("url", paramUrl);
      if (selectedTool.slug === "tx-audit") qs.set("account", paramAccount);
      if (selectedTool.slug === "fx-live") qs.set("symbols", "xlm,btc,eth");

      const paid = await fetch(`/api/gateway/${selectedTool.slug}?${qs.toString()}`, {
        headers: {
          "x-orbitpay-call-id": String(pay.callId),
          "x-orbitpay-tx-hash": pay.txHash,
        },
      });
      const paidBody = await paid.json();
      steps[3] = {
        step: 4,
        title: "Fetch live tool output",
        status: paid.ok ? "ok" : "fail",
        detail: paid.ok ? "Live data returned" : paidBody.message || paidBody.error,
        link: paidBody.explorer,
      };
      setLogs([...steps]);
      setResult(paidBody);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="grid-bg min-h-screen">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-6 py-6">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-cyan-400 font-bold text-slate-950">
            Ω
          </div>
          <div>
            <div className="text-lg font-semibold tracking-tight">OrbitPay</div>
            <div className="text-xs text-slate-400">
              Pay-per-call APIs for AI agents · Stellar Soroban
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="pill pill-live">● Testnet live</span>
          <a
            className="btn btn-ghost text-xs"
            href="https://stellar.expert/explorer/testnet/contract/CCIMBYWJ3LXZBICYDWLMXF4SQAGDWMRAPU6FCFEEGP7FQTQKA7PSPT3M"
            target="_blank"
            rel="noreferrer"
          >
            Contract ↗
          </a>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-6 pb-16">
        {/* Hero stats */}
        <section className="card p-6">
          <div className="mb-4 flex flex-wrap items-end justify-between gap-4">
            <div>
              <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">
                Micropayments that{" "}
                <span className="bg-gradient-to-r from-indigo-400 to-cyan-300 bg-clip-text text-transparent">
                  AI agents can actually pay
                </span>
              </h1>
              <p className="mt-2 max-w-2xl text-sm text-slate-400">
                Developers list tools priced per call. Agents hit HTTP 402, settle on Soroban in
                seconds, and unlock live API output — with on-chain spending guardrails.
              </p>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {[
              { label: "Tools", value: stats?.stats.total_tools ?? "—" },
              { label: "Calls", value: stats?.stats.total_calls ?? "—" },
              { label: "Volume", value: `${stats?.stats.totalVolumeXlm ?? "—"} XLM` },
              {
                label: "Agent spent today",
                value: `${stats?.agentPolicy?.spentTodayXlm ?? "—"} XLM`,
              },
            ].map((m) => (
              <div key={m.label} className="rounded-xl border border-slate-800 bg-slate-950/50 p-4">
                <div className="text-[11px] uppercase tracking-wider text-slate-500">{m.label}</div>
                <div className="mono mt-1 text-xl text-cyan-300">{m.value}</div>
              </div>
            ))}
          </div>
        </section>

        <div className="grid gap-6 lg:grid-cols-5">
          {/* Marketplace */}
          <section className="card p-5 lg:col-span-2">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-300">
                On-chain tool marketplace
              </h2>
              <button className="btn btn-ghost !px-2 !py-1 text-xs" onClick={() => refresh()}>
                Refresh
              </button>
            </div>
            <div className="space-y-3">
              {tools.map((t) => (
                <button
                  key={t.id}
                  onClick={() => setSelected(t.slug)}
                  className={`w-full rounded-xl border p-4 text-left transition ${
                    selected === t.slug
                      ? "border-cyan-500/50 bg-cyan-500/5"
                      : "border-slate-800 hover:border-slate-600"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-medium">{t.name}</div>
                      <div className="mono text-[11px] text-slate-500">{t.slug}</div>
                    </div>
                    <div className="mono text-sm text-indigo-300">{t.priceXlm} XLM</div>
                  </div>
                  <p className="mt-2 text-xs text-slate-400">{t.description}</p>
                  <div className="mt-2 flex gap-3 text-[11px] text-slate-500">
                    <span>calls {t.total_calls}</span>
                    <span className={t.active ? "text-emerald-400" : "text-rose-400"}>
                      {t.active ? "active" : "inactive"}
                    </span>
                  </div>
                </button>
              ))}
              {!tools.length && (
                <div className="text-sm text-slate-500">Loading live tools from Soroban…</div>
              )}
            </div>
          </section>

          {/* Agent console */}
          <section className="card p-5 lg:col-span-3">
            <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-slate-300">
              AI agent console
            </h2>
            {selectedTool && (
              <div className="mb-4 rounded-xl border border-slate-800 bg-slate-950/40 p-3 text-sm">
                Selected: <span className="font-medium text-cyan-300">{selectedTool.name}</span>
                <span className="mono ml-2 text-slate-500">#{selectedTool.id}</span>
              </div>
            )}

            {selected === "web-extract" && (
              <label className="mb-3 block text-xs text-slate-400">
                URL
                <input
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
                  value={paramUrl}
                  onChange={(e) => setParamUrl(e.target.value)}
                />
              </label>
            )}
            {selected === "tx-audit" && (
              <label className="mb-3 block text-xs text-slate-400">
                Account / Contract
                <input
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-slate-100"
                  value={paramAccount}
                  onChange={(e) => setParamAccount(e.target.value)}
                />
              </label>
            )}

            <div className="mb-4 flex flex-wrap gap-2">
              <button
                className="btn btn-primary"
                disabled={loading || !selectedTool}
                onClick={() => runAgentFlow()}
              >
                {loading ? "Running…" : "Run agent workflow"}
              </button>
              <button
                className="btn btn-danger"
                disabled={loading || !selectedTool}
                onClick={() => runAgentFlow({ forceOverLimit: true })}
              >
                Test guardrail (over-limit)
              </button>
            </div>

            <ol className="space-y-2">
              {logs.map((l) => (
                <li
                  key={l.step}
                  className="flex items-start gap-3 rounded-lg border border-slate-800 bg-slate-950/50 px-3 py-2"
                >
                  <span
                    className={`mt-0.5 mono text-xs ${
                      l.status === "ok"
                        ? "text-emerald-400"
                        : l.status === "fail"
                          ? "text-rose-400"
                          : l.status === "info"
                            ? "text-amber-300"
                            : "text-slate-500"
                    }`}
                  >
                    {l.status === "ok" ? "✓" : l.status === "fail" ? "✕" : l.status === "info" ? "·" : "…"}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium">
                      Step {l.step}: {l.title}
                    </div>
                    {l.detail && <div className="mono truncate text-xs text-slate-400">{l.detail}</div>}
                    {l.link && (
                      <a
                        className="text-xs text-cyan-400 hover:underline"
                        href={l.link}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Stellar Expert ↗
                      </a>
                    )}
                  </div>
                </li>
              ))}
            </ol>

            {error && (
              <div className="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-200">
                {error}
              </div>
            )}

            {result != null && (
              <pre className="mono mt-4 max-h-80 overflow-auto rounded-xl border border-slate-800 bg-black/40 p-3 text-[11px] leading-relaxed text-slate-300">
                {JSON.stringify(result, null, 2)}
              </pre>
            )}
          </section>
        </div>

        {/* Provider register */}
        <section className="card p-5">
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-slate-300">
            Provider dashboard · register a tool
          </h2>
          <p className="mb-3 text-xs text-slate-500">
            Demo signs with the Testnet provider key on the server. Production path: Freighter/Varial wallet signature.
          </p>
          <div className="grid gap-3 md:grid-cols-2">
            <label className="text-xs text-slate-400">Slug
              <input className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm" value={regSlug} onChange={(e)=>setRegSlug(e.target.value)} />
            </label>
            <label className="text-xs text-slate-400">Price (XLM)
              <input className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm" value={regPrice} onChange={(e)=>setRegPrice(e.target.value)} />
            </label>
            <label className="text-xs text-slate-400 md:col-span-2">Name
              <input className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm" value={regName} onChange={(e)=>setRegName(e.target.value)} />
            </label>
            <label className="text-xs text-slate-400 md:col-span-2">Description
              <input className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm" value={regDesc} onChange={(e)=>setRegDesc(e.target.value)} />
            </label>
          </div>
          <button
            className="btn btn-primary mt-3"
            disabled={loading}
            onClick={async () => {
              setRegMsg(null);
              const res = await fetch("/api/provider/register", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ slug: regSlug, name: regName, description: regDesc, priceXlm: Number(regPrice) }),
              });
              const body = await res.json();
              setRegMsg(res.ok ? `Registered tool #${body.toolId} · ${body.explorer}` : (body.message || body.error));
              if (res.ok) refresh();
            }}
          >
            Register on Testnet
          </button>
          {regMsg && <div className="mono mt-2 text-xs text-slate-400">{regMsg}</div>}
        </section>

        {/* Guardrails panel */}
        <section className="card p-5">
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-slate-300">
            Spending guardrails · demo agent
          </h2>
          {stats?.agentPolicy ? (
            <div className="grid gap-3 md:grid-cols-4">
              <div className="rounded-xl border border-slate-800 p-3">
                <div className="text-[11px] uppercase text-slate-500">Agent</div>
                <div className="mono mt-1 text-xs text-slate-300">
                  {SHORT(stats.agentPolicy.agent, 8)}
                </div>
              </div>
              <div className="rounded-xl border border-slate-800 p-3">
                <div className="text-[11px] uppercase text-slate-500">Max / call</div>
                <div className="mono mt-1 text-cyan-300">{stats.agentPolicy.maxPerCallXlm} XLM</div>
              </div>
              <div className="rounded-xl border border-slate-800 p-3">
                <div className="text-[11px] uppercase text-slate-500">Daily cap</div>
                <div className="mono mt-1 text-cyan-300">{stats.agentPolicy.dailyCapXlm} XLM</div>
              </div>
              <div className="rounded-xl border border-slate-800 p-3">
                <div className="text-[11px] uppercase text-slate-500">Status</div>
                <div className={`mt-1 text-sm ${stats.agentPolicy.revoked ? "text-rose-400" : "text-emerald-400"}`}>
                  {stats.agentPolicy.revoked ? "Revoked" : "Active"}
                </div>
              </div>
            </div>
          ) : (
            <div className="text-sm text-slate-500">Loading policy…</div>
          )}
          <p className="mt-3 text-xs text-slate-500">
            Contract{" "}
            <span className="mono text-slate-400">{stats?.contractId ?? "…"}</span>
          </p>
        </section>
      </main>
    </div>
  );
}

# OrbitPay — change list for Mwila approval

**Status:** Local only under `/workspace/orbitpay`. **Not pushed** to GitHub. **Not deployed** to Netlify/Vercel.

**Ask:** Approve before first GitHub push (recommended after **Mon 14 Dec 2026, 18:00 CAT** for DoraHacks scoring window) and before any public deploy.

---

## 1. Soroban contract (`contracts/orbitpay_registry`)
- Pay-per-call registry: `init`, `register_tool`, `update_tool`, `set_agent_policy`, `revoke_agent`, `pay_for_call`, read APIs
- 9/9 `cargo test` passing
- WASM built: `target/wasm32v1-none/release/orbitpay_registry.wasm` (12,759 bytes)

## 2. Stellar Testnet deployment (already live)
- **Contract ID:** `CCIMBYWJ3LXZBICYDWLMXF4SQAGDWMRAPU6FCFEEGP7FQTQKA7PSPT3M`
- Tools on-chain: `fx-live` (0.05 XLM), `web-extract` (0.08), `tx-audit` (0.10)
- Agent policy: max 0.15 XLM/call, 1.0 XLM/day
- Real `pay_for_call` txs:
  - https://stellar.expert/explorer/testnet/tx/d7677803a4660cd8e39d69e897a207fea579cf08d441e8606bcfd87b35a7651d
  - https://stellar.expert/explorer/testnet/tx/c8a72c287d30b0e085153aed98c728495cecddd9a47a5f68bbb910d6108bff3b
- Secrets only in `/home/box/.secrets/orbitpay-testnet.env` (not in repo)

## 3. Next.js 16 web app (`web/`)
- Dark midnight/indigo/cyan fintech UI (distinct from Kwacha Check / Lipila)
- Live marketplace + stats from Soroban RPC
- Real HTTP 402 gateway + on-chain receipt verification + live tool executors
- AI agent console (402 → pay → verify → result) + over-limit guardrail demo
- Provider register form (server-signed Testnet demo; Freighter note for prod)
- `npm test`: 6/6 · `npm run build`: clean
- Screenshot: `docs/desktop-preview.png`

## 4. Docs
- `README.md`, `DEPLOYMENT.md`, `web/.env.example` (no real secrets)

## Not done yet (after your OK)
- [ ] Create public GitHub repo + first scored commit (after Dec 14 18:00 CAT)
- [ ] Deploy web app to Netlify (or similar)
- [ ] Optional demo video + DoraHacks submission

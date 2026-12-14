# OrbitPay

**Pay-per-call micropayment marketplace & HTTP 402 metering gateway for AI agents on Stellar / Soroban.**

Built for [Stellar Hacks: Full Orbit](https://dorahacks.io/hackathon/stellar-hacks-full-orbit) (DoraHacks).

## Live Testnet deployment

| | |
|---|---|
| **Contract ID** | `CCIMBYWJ3LXZBICYDWLMXF4SQAGDWMRAPU6FCFEEGP7FQTQKA7PSPT3M` |
| **Network** | Stellar Testnet |
| **Native XLM SAC** | `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` |
| **Explorer** | https://stellar.expert/explorer/testnet/contract/CCIMBYWJ3LXZBICYDWLMXF4SQAGDWMRAPU6FCFEEGP7FQTQKA7PSPT3M |

### Sample transactions

- Init: https://stellar.expert/explorer/testnet/tx/0cb41a8c2248f7bbea3946f8387434bc2d5237d68e7ec297fccfd04c8c35f952
- Register `fx-live`: https://stellar.expert/explorer/testnet/tx/2a9ad57ee9ab920cb6c694dd4e725c8f1415f9b8cc327a38411544a4bf676438
- Register `web-extract`: https://stellar.expert/explorer/testnet/tx/3bca59ac838765aa1eb5cec3bf55e4b4f8b8cbfdf52883ba22508b2ce0e108d3
- Register `tx-audit`: https://stellar.expert/explorer/testnet/tx/812ce57c5dcae3dd337b2e6fa5d518e057c16a65bc436e3a04caa2e7d06f1d3c
- `set_agent_policy`: https://stellar.expert/explorer/testnet/tx/9294434b40eb96340b4e1dc82dc09ff5c689da2045e8a3f4d6d91e75bbc57b21
- `pay_for_call` #1: https://stellar.expert/explorer/testnet/tx/d7677803a4660cd8e39d69e897a207fea579cf08d441e8606bcfd87b35a7651d
- `pay_for_call` #2: https://stellar.expert/explorer/testnet/tx/c8a72c287d30b0e085153aed98c728495cecddd9a47a5f68bbb910d6108bff3b

## Architecture

```
AI Agent / UI
   │  GET /api/gateway/:slug          → HTTP 402 + price + contractId
   │  pay_for_call (Soroban Testnet)
   │  GET /api/gateway/:slug
   │     headers: x-orbitpay-call-id, x-orbitpay-tx-hash
   ▼
Next.js gateway verifies CallReceipt on-chain → executes live tool
   ├── fx-live      → CoinGecko + FX rates
   ├── web-extract  → live URL metadata
   └── tx-audit     → Horizon account / contract inspect
```

## How to run

```bash
# Contract unit tests
cargo test -p orbitpay_registry

# Web app
cd web
cp .env.example .env.local   # fill public contract id (see DEPLOYMENT.md)
# For server-side demo pays, export ORBITPAY_AGENT_SECRET from a local secrets file
# (never commit secrets)
npm install
npm test
npm run build
npm run dev
```

Open http://localhost:3000

## On-chain tools

| Slug | Price | Purpose |
|------|-------|---------|
| `fx-live` | 0.05 XLM | Live FX & crypto quotes |
| `web-extract` | 0.08 XLM | URL title / meta / summary |
| `tx-audit` | 0.10 XLM | Stellar account & contract inspector |

Demo agent policy: max **0.15 XLM / call**, **1.00 XLM / day**.

## Repo layout

- `contracts/orbitpay_registry` — Soroban smart contract
- `web` — Next.js 16 + TypeScript + Tailwind app
- `DEPLOYMENT.md` — Testnet addresses & tx links
- `docs/desktop-preview.png` — UI screenshot

## Secrets

Never commit secret keys. Local Testnet keys live only under `/home/box/.secrets/orbitpay-testnet.env` on the build machine.

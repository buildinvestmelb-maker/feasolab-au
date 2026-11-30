# Feaso.lab — Development Awareness. Lab (`feasolab-au`)

**Commercial Australia-Wide AI Property Development Feasibility Workstation** under [Development Awareness. Lab](https://development-awareness-website.vercel.app) — with 8-state Australian statutory tax parity, Build-to-Sell & Build-to-Rent/Hold modelling, zero-entry document extraction with page/cell citations, reverse-solve & Deal Rescue structuring, live lender credit covenant auditing, hidden-cost diagnostics, 10,000-run Monte Carlo Web Worker risk analysis, live-formula `.XLSX` + `.PDF` IC/Lender pack exports, automatic local persistence (zero required login), optional Cloud Sync, and native `@devaware/os-bridge` sync.

[![Import & Deploy on Vercel](https://vercel.com/button)](https://vercel.com/new/import?s=https://github.com/buildinvestmelb-maker/feasolab-au)

## Commercial Capabilities

- **Instant Local Workspace + Optional Cloud Sync (`src/data/cloudDealStore.ts`, `src/components/AuthScreen.tsx`)**
  - Opens directly into the full feasibility workstation with zero blocking sign-in wall.
  - Auto-provisions a device-local workspace (`local-guest-*`) backed by persistent IndexedDB for saved deals, private submarket comparables, and completed project post-mortems, plus debounced active draft auto-saving (`feasolab_draft_v1`).
  - Optional **Cloud Sync** modal enables multi-device Supabase Auth + Postgres Row-Level Security (`auth.uid() = user_id`) while preserving strict per-account private data isolation.
- **Enterprise Intelligence · Layer B (`06 Enterprise Intel` — `src/components/EnterpriseIntelView.tsx`, `api/{site-intel,rba-curve,market-telemetry}.ts`)**
  - **1. 8-State Cadastre, Planning & Overlay Intelligence Graph (`cadastrePlanning.ts`, `/api/site-intel`):** Queries official Australian Government GIS endpoints (`Spatial Services NSW`, `Vicmap WFS`, `QSpatial DCDB`, `Landgate SLIP`, `PlanSA`, `theLIST`, `ACTmapi`, `NT Cadastre`), evaluates zone FSR/height envelopes, and prices physical/statutory overlays (*Heritage*, *Flood LSIO*, *Bushfire BAL-29*, *Contamination EAO*, *Sewer Easement*, *Acoustic*) into exact dollar cost + state tribunal delay burn (`VCAT`, `NSW LEC`, `QLD P&E`, `WA SAT`, `SA ERDC`, `TASCAT`, `ACAT`, `NTCAT`).
  - **2. Submarket Comps, Valuation Ceiling Risk & Absorption Velocity (`submarketIntel.ts`, `/api/market-telemetry`):** Live ABS Building Approvals SDMX telemetry + Comparable Sales ledger (P25/Median/P75), bank settlement valuation haircut stress test, competing `3 km` pipeline absorption audit, and private account-scoped comparable storage.
  - **3. Live RBA / BBSY Forward Curve & 8-Desk AU Credit Matcher (`creditMarket.ts`, `/api/rba-curve`):** Fetches official RBA `F1.1` Cash Rate & 90-day BBSY, simulates 36-month floating carry across Base / `+100bps Hawkish` / `-75bps Dovish` regimes, and scores **8 Australian institutional credit desks** (*Big 4 Resi*, *Big 4 Commercial*, *Tier-2 Bank*, *Private Credit Stretch*, *Fast-Track Low Pre-Sale*, *Senior + Mezzanine 80% LTC*, *BTR Construction-to-Perm*, *Land Bridge*) with 1-click term-sheet application.
  - **4. Multi-Deal Portfolio Capital Allocation Optimizer (`portfolioAllocator.ts`):** Combinatorial optimizer across saved private deals under a shared House Equity Pool, single-state concentration cap, and optional staggered launch capital recycling — outputting monthly aggregate equity headroom S-curves and optimal `FUND / STAGGER / PASS` slates.
  - **5. Closed-Loop Post-Mortem Calibration (`postMortemEngine.ts`, `enterpriseIntelStore.ts`, `002_feasolab_v2_enterprise.sql`):** Private actuals-vs-feaso completed project vault (Supabase RLS `auth.uid() = user_id` + salted IndexedDB) computing empirical firm overrun/slippage/sales variance and injecting firm-calibrated contingency + Monte Carlo volatility bands in 1 click.
- **Decision Intelligence & AI Command Rail (`src/engine/palantirIntel.ts`, `src/components/IntelligenceDrawer.tsx`, `⌘K`)**
  - **Institutional Conviction Index (`0–100`, `AAA`–`CCC`):** Live 5-dimension deterministic deal grading (`COMMIT` / `RESTRUCTURE` / `PASS / RE-BID`) pinned in the top bar and KPI strip.
  - **Compound Multi-Lever Optimal Blueprint:** Chains physical Basement-Cliff Mix + Margin Scheme + 12-Month Put & Call + RLV Re-Bid + Credit Mandate Alignment in sequence with 1-click Execute or Clone to Arena.
  - **Deal Kill-Chain & Causal RLV Attribution Bridge:** Ranked existential threats with dollar exposure + 1-click remediation fixes, alongside a causal GRV → Costs → Taxes → Carry → RLV dollar waterfall.
  - **Multi-Variable AI Stress Console & Zero-Fluff IC Brief:** Natural-language compound stress tests (`+10% build, -5% sales, +150bps rate`) and 1-click Investment Committee executive brief copy.
- **48 Calibrated Australian Templates (`src/engine/presets.ts`) & Quick / Pro Terminal Mode**
  - Cascading **State (`NSW`..`NT`) → Focus (`Apartments`, `Townhouses`, `Land Subdivision`, `Build-to-Rent`, `Mixed-Use`, `Commercial / Industrial`)** selector calibrated to regional land prices, QS build rates, statutory levies, and exit yields.
  - **Pro Terminal Mode** displays live above-the-fold Unit Economics telemetry (`Land/unit`, `TDC/m² GFA`, `GRV/m² NSA`, `Delay Burn $/day`), inline Multi-Stage Delivery scheduling, custom Duty/Levy overrides, JV Promote Waterfall controls, editable Lender Mandate caps, and expanded institutional scenario metrics.
- **Zero-Entry Structured AI Document Extraction (`src/engines/ingest/documentParser.ts`, `api/ai-extract.ts`)**
  - Drop Information Memorandums (IM), Contracts of Sale, QS Cost Plans, Planning Reports, or Sales Price Lists (`.pdf`, `.xlsx`, `.xls`, `.csv`, `.docx`, `.json`, max `25 MB`), or trigger the 1-click **Test Sample IM / QS** extractor.
  - Extracts assumptions, GST Margin Scheme / Put & Call clauses, and DD red flags (contamination, heritage, easements, flood) into a **Cited Diff Table** with verbatim page/row proof excerpts and Accept/Reject controls.
- **Vendor Indifference Curve — Live Negotiation Table (`src/engine/vendorNegotiation.ts`)**
  - Solves exact equivalent land prices across **60-Day Cash**, **6-Month Standard**, **12-Month & 18-Month Put & Call Options**, and **Land-Contribution JV** holding Equity IRR % (or Dev Margin %) strictly constant — plus interactive Settlement & Option Fee sliders and 1-click Term Sheet copy.
- **Product-Mix & Basement-Cliff Arbitrage Solver (`src/engine/mixOptimizer.ts`)**
  - Granular typology mix schedule (`1-Bed / 2-Bed / 3-Bed / Penthouse` or lots/townhouses/industrial) plus a deterministic solver that eliminates basement excavation levels (`B2 → B1`) and maximises RLV inside the fixed GFA envelope.
- **AU QS Cost-Reality & Margin-of-Safety Guardrails (`src/engine/qsBenchmarks.ts`)**
  - Cross-checks build rates (`$/m²`), basement car bay rates, contingency, consultant fees, floorplate efficiency, and BTR opex against 8-state Australian Rawlinsons/AIQS benchmark bands.
- **Deterministic 8-State Australian Financial Core (`src/engine/`)**
  - **Universal 8-Jurisdiction Statutory Engine (`auStatutory.ts`):** Editable progressive Transfer Duty brackets + Foreign Purchaser Surcharge, Annual Land Tax + Absentee Surcharge, VIC GAIC & Windfall Gains Tax (WGT), ACT Lease Variation Charge (LVC), and state infrastructure levies (`NSW`, `VIC`, `QLD`, `WA`, `SA`, `TAS`, `ACT`, `NT`).
  - **ATO GST Engine (`gstEngine.ts`):** Margin Scheme (Div 75), Full GST (Div 9), GST-Free, plus automatic **Residential BTR Input-Tax-Credit (ITC) Disallowance** detection and Margin vs. Full GST net cash comparison.
  - **84-Month Multi-Stage Cashflow, BTR/Hold & Capital Stack (`cashflowEngine.ts`):** Put & Call deferred settlement options, normalised S-curve construction drawdowns, BTR stabilised NOI / Yield-on-Cost / Terminal Value / DSCR & ICR, Senior Debt (dual LTC & LVR caps), Mezzanine, Preferred Equity, and 2-Tier JV Promote Waterfall.
- **Reverse-Solve, Deal Rescue & Hidden-Cost Radar (`solvers.ts`, `dealRescue.ts`)**
  - Instant goal-seek for **Max Land Bid (RLV)**, **Required End Sale Price (`$/m²`)**, **Max Build Rate Ceiling (`$/m²`)**, and **Required BTR Weekly Rent**, plus ranked Deal Rescue restructures and exact `$/day` DA/VCAT delay burn clock.
- **Live Lender Credit Radar & 10,000-Run Monte Carlo (`lenderRadar.ts`, `sensitivity.ts`, `monteCarlo.worker.ts`)**
  - Evaluates live bankability against **Major Bank (Big 4)**, **Non-Bank / Private Credit**, and **Custom** credit mandates (LTC, LVR, Net Pre-Sale Debt Cover, Equity-In-First, Cost-to-Complete buffer, Sunset Clause headroom, BTR DSCR).
  - Exact Walk-Away Break-Even Limits, 5×5 Two-Way Sensitivity Heat Grid, and Web Worker 10,000-run Monte Carlo (`P10/P50/P90`, `P(Loss)`, `P(Covenant Breach)`, Histogram, and Deal-Breaker Tornado).
- **Commercial Deliverable Exports (`src/engines/export/`)**
  - **Investment Committee & Lender Credit PDF Pack** (with Vendor Indifference Ladder & QS Cost-Reality Check)
  - **Live-Formula 5-Sheet Excel Workbook (`.XLSX`)** (`exceljs` with real `SUM`, `MAX`, `IF`, and cross-sheet Excel formulas)
  - **Monthly Cashflow `.CSV`** & **`@devaware/os-bridge` `SiteProject` `.JSON`**
- **Private Cloud Vault & Strict Data Wall (`src/data/cloudDealStore.ts`, `supabase/migrations/001_feasolab_deals.sql`)**
  - Supabase Auth + Postgres Row-Level Security (`auth.uid() = user_id`) with automatic per-user salted IndexedDB vault fallback and strict single-execution idempotency.

## Vercel Environment Variables

Configure these Environment Variables in your Vercel project settings (see `.env.example` — never hardcode secrets in code):

| Variable Name | Scope | Required? | Purpose |
| :--- | :--- | :--- | :--- |
| `VITE_SUPABASE_URL` | Client + Server | Optional (Recommended for multi-device cloud sync) | Supabase project HTTPS URL (`https://<ref>.supabase.co`). Run `supabase/migrations/001_feasolab_deals.sql` and `002_feasolab_v2_enterprise.sql` in Supabase SQL Editor. |
| `VITE_SUPABASE_ANON_KEY` | Client + Server | Optional (Recommended with `VITE_SUPABASE_URL`) | Supabase public anon key (safe with Postgres RLS enabled). |
| `OPENAI_API_KEY` | Server Only (`/api/ai-deal-desk`, `/api/ai-extract`) | Optional | Enables OpenAI structured document extraction and Deal Desk synthesis. |
| `ANTHROPIC_API_KEY` | Server Only (`/api/ai-deal-desk`, `/api/ai-extract`) | Optional | Alternative server-side Anthropic Claude provider. |
| `GEMINI_API_KEY` | Server Only (`/api/ai-deal-desk`, `/api/ai-extract`) | Optional | Alternative server-side Google Gemini provider. |
| `AI_MODEL` | Server Only (`/api/ai-deal-desk`, `/api/ai-extract`) | Optional | Custom model override (e.g., `gpt-4o-mini` or `gemini-2.0-flash`). |
| `VITE_ALLOWED_ORIGIN_REGEX` | Client | Optional | Custom allowed host regex when embedded in a custom `devaware-os` deployment. |

> If optional Supabase or LLM keys are omitted, Feaso.lab runs locally with its persistent browser workspace, per-account salted IndexedDB vault, and 100% deterministic financial and Deal Desk solvers.

## Verification & Build Commands

```bash
npm install
npm run dev        # Local Vite dev server
npm run typecheck  # Strict TypeScript checks (src/ + tests/ + api/)
npm run lint       # Oxlint static analysis
npm run test       # Vitest financial, privacy wall, idempotency & export suite
npm run build      # Production build (tsc -b && vite build -> dist/)
```

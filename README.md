# LongTail Risk Radar
Solana liquidity-risk dashboard for CoinGecko API x Superteam Long Tail (Analytics, Data & Media), built 12 Dec 2026 in the 1-15 Dec window.
## What
Trending + new Solana pools scored 0-100 for liquidity risk (reserve depth, turnover, FDV/reserve, age, buy/sell imbalance, price extremity), reserve-depth-by-age cohorts, alert feed (thin reserve, extreme move, high 1h turnover proxy), watchlist, pool detail with factor breakdown, copyable Markdown report with headline insight.
## CoinGecko API role
Default live source: GeckoTerminal public API (CoinGecko team) `/networks/solana/trending_pools` + `new_pools`. Key-ready: paste CoinGecko Analyst/Pro key in Data settings (sessionStorage only, header only) to switch to CoinGecko Onchain `pro-api.coingecko.com/api/v3/onchain/networks/solana/...` same paths. SAMPLE fixture labelled everywhere if fetch fails.
## Solana role
Solana mainnet DEX pools, mints and reserves are the unit of analysis.
## Honesty
Risk weights are untested heuristics ("High" mostly = new, thin, volatile), not predictions or financial advice. Cohort view is a trending+new snapshot with survivorship/selection bias, not historical survival. Turnover alert is a reserve-stress proxy, not a measured reserve drop.
## Run
`python3 -m http.server` then open localhost. Tests: `node --test risk.test.mjs`.

## Live
https://coingecko-longtail.vercel.app

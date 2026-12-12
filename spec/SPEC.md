# LongTail Risk Radar — CoinGecko x Superteam Solana (Analytics, Data & Media)
Due 15 Dec 2026 23:59 UTC. USDC 1st $3,000 2nd $2,000 3rd $1,250 (+API plans). Lens: original accurate insight, shareable.
Registered idea: Solana token risk/alert dashboard. Angle: liquidity survival/decay, not price prediction.
## Product
Static web app (no build, no CDN): live Solana trending+new pools via GeckoTerminal public API (CoinGecko team) now; key-ready CoinGecko Pro onchain mode (user pastes Analyst key, sessionStorage only, x-cg-pro-api-key to pro-api.coingecko.com/api/v3/onchain/... same paths). Mock fallback labelled SAMPLE if fetch fails.
Features: risk score 0-100 per pool with factor breakdown (reserve depth, turnover vol/reserve, FDV/reserve, age, buy/sell imbalance, price-change extremity); survival cohort stats by age bucket (share with reserve>$10k etc, sample-labelled as trending+new snapshot, not universe); alert rules (reserve drop proxy: turnover spike, extreme move, thin reserve) with in-app alert feed; watchlist localStorage; search/filter/sort; detail panel; copy shareable Markdown report; methodology + honesty footer (not financial advice, snapshot bias).
## Verify
node --test risk engine; serve + curl markers; no key in code.

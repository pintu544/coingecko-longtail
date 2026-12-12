# Design

A dark, compact dashboard puts pool screening next to cohort and alert summaries. GeckoTerminal and DEX Screener both foreground pool names, age, liquidity, volume and price changes in a scannable table. LongTail keeps those metrics visible and adds the scored risks and the age-cohort comparison. Small screens stack the panels and keep the table horizontally navigable.

`index.html` and `styles.css` provide the dashboard and native dialogs. `app.js` fetches, renders and handles interaction. `risk.mjs` normalizes the provider payload and calculates risk, cohorts and alerts. Pool identity is the address within Solana. Sample IDs have their own namespace.

Two concurrent GETs to `/networks/solana/{trending_pools,new_pools}?include=base_token,quote_token,dex` use the selected API root. Each accepts JSON:API pool records and related entity metadata. Fetch errors and unusable snapshots select the fixture. Missing inputs, ambiguous reserve histories, and selection bias are visible in the interface and report. The test suite covers math and edge cases without network access.

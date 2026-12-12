# Build decisions

1. Ship a dependency-free static site served over HTTP, with no repository or hosting changes.
2. Read page one of the Solana trending and new feeds on load and on refresh.
3. Deduplicate by case-sensitive pool address. Retain membership in both feeds.
4. Require both feeds for a live snapshot. Label the bundled demonstration SAMPLE on failure.
5. Keep the optional CoinGecko Analyst key in sessionStorage and send it in the Pro API header.
6. Keep the watchlist in localStorage and show saved pools that are absent from the current snapshot.
7. Explain a six-factor pool-level heuristic and mark missing inputs as unavailable.
8. Measure current reserve coverage within age buckets using known reserve counts. Document selection bias.
9. Ship snapshot alerts and clipboard reports. Verify with Node tests and browser checks of both data paths.

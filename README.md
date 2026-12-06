# SolReceipt

**▶ Live Demo: https://bgbug22.github.io/solreceipt/** (interactive, snapshot of real Solana and CoinGecko API data for three example wallets, no API key needed)

**▶ Demo video (2:15): https://youtu.be/DP-gaZb1X-0**

**Your Solana wallet, printed as a receipt.** Paste any Solana wallet address and get a shop-style receipt of what is inside and what it is worth in **USD, EUR, IDR or JPY**, a **"What if?"** comparison for the last 30/60/90 days against holding only SOL or only SPYx, and a **share card** you can download as PNG or SVG.

Read-only. No wallet connection, no signature, no seed phrase. **Powered by CoinGecko API.**

Built for the CoinGecko API x Solana hackathon, track *Long Tail: Consumer Apps with CoinGecko Data*. Built during the hackathon (built since 1 Dec 2026: work started on 6 Dec 2026), written from scratch, no template.

| Receipt (phone) | What if? (phone) | Desktop | Share card |
|---|---|---|---|
| ![Receipt on a phone](docs/screenshots/01-receipt-mobile.png) | ![What if on a phone](docs/screenshots/02-what-if-mobile.png) | ![Desktop view](docs/screenshots/03-receipt-what-if-desktop.png) | ![Downloaded share card](docs/screenshots/04-share-card-download.png) |

## Run it (one command)

Needs Node.js 20 or newer. No install step, no dependencies.

```bash
git clone https://github.com/BGBug22/solreceipt.git && cd solreceipt
COINGECKO_API_KEY=<your-key> node bin/solreceipt.js serve     # http://127.0.0.1:8788
```

You can also copy `.env.example` to `.env`, put your key there, and run `npm start`. Live mode looks up **any** Solana wallet. It was built and tested on the CoinGecko Analyst plan (on-chain DEX endpoints and daily market charts are needed).

No key? `node bin/solreceipt.js serve` still starts in **demo mode**: it replays a recorded snapshot of real Solana and CoinGecko API responses (`data/snapshot.json`) for the three example wallets, and says so in a banner. Nothing in demo mode is made up.

### Live Demo (GitHub Pages)

https://bgbug22.github.io/solreceipt/ is the same page code served as static files from `docs/`. It reads pre-built receipt JSON generated from the recorded responses in `data/snapshot.json`, shows a "Snapshot data, captured ..." banner, and makes **no API calls and holds no API key in the browser**. Everything works there for the three example wallets: the receipt, the currency switch, What if for 30/60/90 days, privacy mode, PNG and SVG download, and the Evidence block. Rebuild it with `npm run demo`.

| Variable | Meaning |
|---|---|
| `COINGECKO_API_KEY` | Your CoinGecko API key. Read from the environment only. Never logged, cached or written. |
| `COINGECKO_BASE_URL` | Default `https://pro-api.coingecko.com/api/v3`. |
| `SOLANA_RPC_URL` | Default `https://api.mainnet-beta.solana.com` (the public Solana RPC). |
| `PORT` | Default `8788`. |

### Command line

```bash
node bin/solreceipt.js <wallet address> --currency idr --days 90
node bin/solreceipt.js <wallet address> --json
node bin/solreceipt.js examples
```

## What you get

1. **Receipt.** Up to 12 largest holdings, each with amount, unit price, value and share of the wallet; one summary line for small holdings and one for tokens without a price; a total; date; a receipt number derived from the address and time.
2. **Currency switch.** USD, EUR, IDR, JPY, each formatted the way that currency is written. Switching is instant because one receipt carries all four.
3. **What if?** Today's balances priced 30, 60 or 90 days ago versus today, next to "100% SOL" and "100% SPYx" (a token that follows the S&P 500), with a chart.
4. **Share card.** 1080 x 1350 PNG or SVG. Privacy mode hides the wallet address on the receipt and the card.
5. **Evidence.** Every receipt lists the CoinGecko endpoints and Solana calls behind its numbers, with timestamps and Solscan links.

## How Coingecko API is used

CoinGecko API is the only source of prices, names and history, and it is what turns a list of raw balances into a receipt. Per receipt (4 to 17 calls for the example wallets):

| Endpoint | Used for |
|---|---|
| `/simple/price` | SOL and SPYx price in USD, EUR, IDR, JPY |
| `/simple/token_price/solana` | Market price of the wallet's tokens in all four currencies (up to 100 addresses per call) |
| `/onchain/networks/solana/tokens/multi/{addresses}` | Token name, symbol, DEX price, pool size, largest pool (50 addresses per call, the API maximum) |
| `/onchain/simple/networks/solana/token_price/{addresses}` | Pre-ranking for wallets with more than 100 tokens |
| `/coins/solana/market_chart` | 90-day daily SOL price in each currency (also gives the exchange rate of each day) |
| `/coins/sp500-xstock/market_chart` | 90-day daily SPYx price |
| `/coins/solana/contract/{address}/market_chart` | 90-day daily price of each token on the receipt |
| `/onchain/networks/solana/pools/{pool}/ohlcv/day` | Daily price history for tokens that only trade on DEX pools |

Long-tail tokens are where this matters: a token that is not on CoinGecko's exchange list can still be priced from on-chain pools tracked by CoinGecko, but only when those pools hold at least $10,000. Such rows are marked "pool price".

## How Solana is used

Balances are read straight from the Solana network through JSON-RPC, three read-only calls per wallet: `getBalance`, and `getTokenAccountsByOwner` for the Token program and for the Token-2022 program (where tokenized stocks such as SPYx live). Empty accounts are dropped, several accounts of the same token are added up, and single-unit zero-decimal tokens are counted as collectibles and not valued. Every token links to Solscan.

The public Solana RPC refuses requests that come directly from a web page (HTTP 403 when an `Origin` header is present), so the small local server makes the calls.

## How "What if?" works

1. Take the balances the wallet holds **now**.
2. Price them on the start date (30, 60 or 90 days ago) and today, using CoinGecko daily prices. That gives "This wallet".
3. Take the start-date value and pretend all of it was SOL, then all of it was SPYx, and price those today. That gives "100% SOL" and "100% SPYx".
4. Other currencies use the SOL price of each day in that currency, so the exchange rate of each day is respected.

A token that has no price on the start date is left out of that period and named on screen with the date its history starts. The screen also shows what share of the priced value the comparison covers. In the demo, Example wallet B leaves out two tokens that are only a few weeks old, and in Example wallet C the largest holding is a token whose history starts on 2026-11-23, so its 90-day comparison covers only 19.0% of the wallet. That is shown, not hidden.

## Honest limits

- Not yet tried by real users on real phones: screens were tested in headless Chromium at 390 px and 1280 px.
- The Live Demo is a recording. Balances and prices of the example wallets have changed since it was captured.
- Many small or junk tokens end up "without a price", so a total can be lower than in apps that price illiquid tokens.
- EUR, IDR and JPY values for pool-priced tokens and for history come from CoinGecko's SOL price in each currency (a market cross rate), not from a bank rate.
- The $10,000 pool floor for trusting a DEX-only price is our own choice, not a standard.
- History is fetched only for the tokens printed on the receipt (up to 12).
- Tested with the CoinGecko Analyst plan and the public Solana RPC only.

## Honesty rules

- **No guessed numbers.** A token without a CoinGecko price, or whose pools are too small to trust, is listed as "without a price" and is not counted in the total. The reason is shown per token.
- **What if is not a profit/loss or tax record.** It uses the balances the wallet holds *now* and assumes they did not change. SolReceipt does not read transaction history.
- **Young tokens are left out, not back-filled.** If a token has no price on the start date (for example it is younger than 90 days), it is excluded from that period and named on screen with the date its history starts. The screen also shows what share of the wallet the comparison covers.
- **SPYx is a token price,** not the S&P 500 index itself.
- **Rate limits stop the app.** On HTTP 429 from CoinGecko or the Solana RPC, SolReceipt stops and says so. It does not retry or route around it.
- **Large wallets are capped.** Up to 500 tokens are checked and the 100 largest are looked up in full; the receipt says how many were not checked.

## Tests

```bash
npm test          # 31 unit and integration tests, offline (uses the recorded snapshot)
npm run smoke     # live test against the three example wallets (needs COINGECKO_API_KEY)
npm run scan      # secret scan of the working tree and git history
npm run snapshot  # re-record data/snapshot.json (needs COINGECKO_API_KEY)
npm run demo      # rebuild the static Live Demo in docs/ from data/snapshot.json
```

## Layout

```
bin/solreceipt.js      CLI entry
src/receipt.js         receipt engine (balances x prices x history)
src/coingecko.js       CoinGecko client (live and snapshot replay)
src/solana.js          Solana RPC client (live and snapshot replay)
src/server.js          HTTP server: /api/health, /api/receipt, static page
web/                   page (index.html, app.js, style.css) and lib.js, the shared pure logic
data/snapshot.json     recorded real responses for demo mode (no credentials)
docs/                  static Live Demo for GitHub Pages (built by scripts/build-demo.mjs) and screenshots
```

## Notes

The example wallets are ordinary public Solana addresses picked from recent small on-chain trades, each worth roughly $330 to $350 when the snapshot was recorded. SolReceipt does not know or claim who owns them.

Data by CoinGecko API. Not financial advice. MIT license.

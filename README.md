# STARCOIN

Python Cloudflare Worker and D1-backed demo exchange.

## Deploy

wrangler d1 migrations apply starcoin-db --remote
wrangler deploy

The Worker is configured to use `starcoin.trade` as a Cloudflare custom
domain. The domain's zone must be active in the Cloudflare account used by
Wrangler.

## Test

curl https://starcoin.trade/api/health
curl https://starcoin.trade/api/markets

## Important

This is a demo order queue and internal demo balance ledger.
It does not execute trades, custody assets, connect to a blockchain,
or support real deposits and withdrawals.
Do not use it for real customer funds.

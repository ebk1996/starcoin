# STARCOIN NFT Marketplace integration

Target:
- Website: https://starcoin.trade
- API: https://api.starcoin.trade
- Branch: feature/starcoin-nft-marketplace

Preservation requirements:
- Keep the existing STARCOIN Python Worker and D1 demo exchange.
- Keep existing STARCOIN registration, login, and bearer-token sessions.
- Marketplace is free for authenticated NOVA users.
- Do not introduce a Pro-plan or Stripe gate.
- Keep the existing Sepolia marketplace contract and royalty behavior.
- Do not deploy Ethereum mainnet.
- Do not copy local .env files or credentials into this repository.

Cloudflare implementation requirements:
- Adapt the Express API for the Workers runtime.
- Use the Cloudflare Node HTTP server adapter where appropriate.
- Keep MongoDB access and connection reuse inside a Durable Object.
- Validate the complete NOVA authentication handoff before enabling writes.
- Never trust a user ID supplied only by the browser.
- Keep API secrets in Wrangler secrets, not source files.
- Test preview routes before production DNS or deployment changes.

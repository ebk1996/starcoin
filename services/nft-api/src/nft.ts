import {
  listingConfirmationCount,
  isCanonicalBlockHash,
  canRetryListing,
  listingLedgerMatches
} from "./nft-verification.js";
import express from "express";
import mongoose, { Schema } from "mongoose";
import { randomBytes, createHash } from "node:crypto";
import {
  Contract,
  Interface,
  getAddress,
  JsonRpcProvider,
  verifyMessage
} from "ethers";
import {
  requireNovaSession,
  requireTrustedOrigin
} from "./identity-bridge.js";

const router = express.Router();

const WalletSchema = new Schema({
  userId: { type: String, required: true, unique: true },
  address: { type: String, required: true, unique: true },
  linkedAt: { type: Date, default: Date.now }
}, { versionKey: false });

const ChallengeSchema = new Schema({
  nonceHash: { type: String, required: true, unique: true },
  messageHash: { type: String, required: true },
  userId: { type: String, required: true, index: true },
  address: { type: String, required: true },
  expiresAt: { type: Date, required: true }
}, { versionKey: false });

ChallengeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const ItemSchema = new Schema({
  tokenKey: { type: String, required: true, unique: true },
  creatorId: { type: String, required: true, index: true },
  creatorWallet: { type: String, required: true },
  title: { type: String, required: true, maxlength: 100 },
  description: { type: String, required: true, maxlength: 2000 },
  imageUrl: { type: String, required: true, maxlength: 1000 },
  royaltyBps: { type: Number, default: 500, min: 0, max: 1000 },
  tokenId: { type: String, default: null },
  contractAddress: { type: String, default: null },
  chainId: { type: Number, required: true },
  priceWei: { type: String, default: null },
  sellerWallet: { type: String, default: null },
  status: {
    type: String,
    enum: ["draft", "listed", "sold", "cancelled"],
    default: "draft",
    index: true
  },
  txHash: { type: String, default: null },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now }
}, { versionKey: false });

ItemSchema.index(
  { txHash: 1 },
  {
    unique: true,
    partialFilterExpression: { txHash: { $type: "string" } }
  }
);

const NftTransactionSchema = new Schema({
  chainId: { type: Number, required: true, immutable: true },
  contractAddress: { type: String, required: true, immutable: true },
  txHash: { type: String, required: true, immutable: true },
  logIndex: { type: Number, required: true, min: 0, immutable: true },
  blockNumber: { type: Number, required: true, min: 0, immutable: true },
  blockHash: { type: String, required: true, immutable: true },
  tokenKey: { type: String, required: true, index: true, immutable: true },
  tokenId: { type: String, required: true, immutable: true },
  eventType: {
    type: String,
    enum: ["Minted", "Listed", "Sold", "ListingCancelled"],
    required: true,
    immutable: true
  },
  seller: { type: String, default: null, immutable: true },
  buyer: { type: String, default: null, immutable: true },
  priceWei: { type: String, default: null, immutable: true },
  createdAt: { type: Date, default: Date.now, immutable: true }
}, { versionKey: false });

NftTransactionSchema.index(
  { chainId: 1, contractAddress: 1, txHash: 1, logIndex: 1 },
  { unique: true }
);

const NftTransaction = mongoose.models.NovaNftTransaction ||
  mongoose.model("NovaNftTransaction", NftTransactionSchema);

const Wallet = mongoose.models.NovaNftWallet ||
  mongoose.model("NovaNftWallet", WalletSchema);

const Challenge = mongoose.models.NovaNftChallenge ||
  mongoose.model("NovaNftChallenge", ChallengeSchema);

const Item = mongoose.models.NovaNftItem ||
  mongoose.model("NovaNftItem", ItemSchema);

const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");

const configuredChainId = process.env.NOVA_NFT_CHAIN_ID;
const chainId = Number(
  configuredChainId ||
  (process.env.NODE_ENV === "production" ? 0 : 11155111)
);
const supportedChainIds = [1, 11155111];
const chainConfigured =
  Number.isSafeInteger(chainId) && supportedChainIds.includes(chainId);

if (configuredChainId && !chainConfigured) {
  throw new Error(
    "NOVA_NFT_CHAIN_ID must be 1 (Ethereum Mainnet) or 11155111 (Sepolia)"
  );
}

const chainName =
  chainId === 1
    ? "Ethereum Mainnet"
    : chainId === 11155111
      ? "Sepolia Testnet"
      : "Unconfigured";

const rpcUrl = String(process.env.ETHEREUM_RPC_URL || "");
const contractAddress = String(
  process.env.NOVA_NFT_MARKETPLACE_ADDRESS || ""
);
const requiredConfirmations = Number(
  process.env.NOVA_NFT_CONFIRMATIONS || 2
);

if (
  !Number.isSafeInteger(requiredConfirmations) ||
  requiredConfirmations < 1 ||
  requiredConfirmations > 100
) {
  throw new Error("Invalid NOVA_NFT_CONFIRMATIONS configuration");
}

const marketplaceInterface = new Interface([
  "event Minted(uint256 indexed tokenId,address indexed creator,string tokenURI)",
  "event Listed(uint256 indexed tokenId,address indexed seller,uint256 price)",
  "event Sold(uint256 indexed tokenId,address indexed seller,address indexed buyer,uint256 price,uint256 fee,uint256 royalty)",
  "event ListingCancelled(uint256 indexed tokenId)"
]);

const marketplaceAbi = [
  "function ownerOf(uint256 tokenId) view returns (address)",
  "function listings(uint256 tokenId) view returns (address seller,uint256 price,bool active)"
];

const escapeRegex = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

router.get("/config", (_req, res) => {
  res.json({
    chain_id: chainConfigured ? chainId : null,
    chain_name: chainName,
    chain_configured: chainConfigured,
    rpc_configured: Boolean(rpcUrl),
    contract_configured: Boolean(contractAddress),
    required_confirmations: requiredConfirmations,
    currency: "ETH",
    contract_address: contractAddress || null,
    mainnet_enabled: false,
    custody: "non-custodial"
  });
});

router.post(
  "/wallet/challenge",
  requireNovaSession,
  requireTrustedOrigin,
  async (req, res, next) => {
    try {
      if (!chainConfigured) {
        return res.status(503).json({
          error: "marketplace_chain_not_configured"
        });
      }

      let address: string;

      try {
        address = getAddress(String(req.body?.address || ""));
      } catch {
        return res.status(400).json({ error: "invalid_wallet_address" });
      }

      const nonce = randomBytes(32).toString("hex");
      const expiresAt = new Date(Date.now() + 300000);

      const appUrl = new URL(
        process.env.NOVA_PUBLIC_APP_URL ||
        "https://bidworld.novacode.win"
      );

      if (appUrl.protocol !== "https:") {
        return res.status(500).json({ error: "invalid_app_origin_config" });
      }

      const domain = appUrl.host;

      const message =
        `${domain} wants you to link this Ethereum account:\n` +
        `${address}\n\n` +
        `NOVA wallet linking request.\n` +
        `URI: ${appUrl.origin}\n` +
        `Version: 1\n` +
        `Chain ID: ${chainId}\n` +
        `Nonce: ${nonce}\n` +
        `Issued At: ${new Date().toISOString()}\n` +
        `Expiration Time: ${expiresAt.toISOString()}`;

      await Challenge.create({
        nonceHash: hash(nonce),
        messageHash: hash(message),
        userId: req.novaUserId,
        address,
        expiresAt
      });

      res.json({
        nonce,
        message,
        expires_at: expiresAt.toISOString()
      });
    } catch (e) {
      next(e);
    }
  }
);

router.post(
  "/wallet/verify",
  requireNovaSession,
  requireTrustedOrigin,
  async (req, res, next) => {
    try {
      const nonce = String(req.body?.nonce || "");
      const message = String(req.body?.message || "");
      const signature = String(req.body?.signature || "");

      if (
        nonce.length !== 64 ||
        !/^[a-f0-9]{64}$/i.test(nonce) ||
        !message ||
        message.length > 2000 ||
        !signature
      ) {
        return res.status(400).json({ error: "invalid_wallet_challenge" });
      }

      const challenge = await Challenge.findOne({
        nonceHash: hash(nonce),
        userId: req.novaUserId,
        expiresAt: { $gt: new Date() }
      });

      if (!challenge) {
        return res.status(401).json({
          error: "wallet_challenge_expired"
        });
      }

      if (hash(message) !== challenge.messageHash) {
        return res.status(401).json({
          error: "wallet_message_mismatch"
        });
      }

      let signer: string;

      try {
        signer = getAddress(verifyMessage(message, signature));
      } catch {
        return res.status(401).json({
          error: "wallet_signature_invalid"
        });
      }

      if (signer !== challenge.address) {
        return res.status(401).json({
          error: "wallet_signature_mismatch"
        });
      }

      // Atomically consume the challenge to prevent replay.
      const consumed = await Challenge.deleteOne({
        _id: challenge._id,
        nonceHash: hash(nonce),
        messageHash: hash(message),
        userId: req.novaUserId,
        expiresAt: { $gt: new Date() }
      });

      if (consumed.deletedCount !== 1) {
        return res.status(401).json({
          error: "wallet_challenge_already_used"
        });
      }

      try {
        await Wallet.findOneAndUpdate(
          { userId: req.novaUserId },
          {
            $set: {
              address: signer,
              linkedAt: new Date()
            }
          },
          { upsert: true, new: true }
        );
      } catch (e: any) {
        if (e?.code === 11000) {
          return res.status(409).json({
            error: "wallet_already_linked"
          });
        }
        throw e;
      }

      res.json({ linked: true, address: signer });
    } catch (e) {
      next(e);
    }
  }
);

router.get("/wallet", requireNovaSession, async (req, res, next) => {
  try {
    const wallet = await Wallet.findOne({
      userId: req.novaUserId
    }).lean() as any;

    res.json({
      linked: !!wallet,
      address: wallet?.address || null
    });
  } catch (e) {
    next(e);
  }
});

router.post(
  "/items",
  requireNovaSession,
  requireTrustedOrigin,
  async (req, res, next) => {
    try {
      if (!chainConfigured) {
        return res.status(503).json({
          error: "marketplace_chain_not_configured"
        });
      }

      const wallet = await Wallet.findOne({
        userId: req.novaUserId
      }).lean() as any;

      if (!wallet) {
        return res.status(409).json({ error: "link_wallet_first" });
      }

      const body = req.body || {};
      const title = String(body.title || "").trim();
      const description = String(body.description || "").trim();
      const imageUrl = String(body.image_url || "").trim();
      const royalty = Number(body.royalty_bps ?? 500);

      if (
        !title ||
        title.length > 100 ||
        description.length > 2000 ||
        !/^https:\/\//i.test(imageUrl) ||
        imageUrl.length > 1000 ||
        !Number.isInteger(royalty) ||
        royalty < 0 ||
        royalty > 1000
      ) {
        return res.status(400).json({
          error: "invalid_item_metadata"
        });
      }

      const item = await Item.create({
        tokenKey: randomBytes(16).toString("hex"),
        creatorId: req.novaUserId,
        creatorWallet: wallet.address,
        title,
        description,
        imageUrl,
        royaltyBps: royalty,
        chainId
      });

      res.status(201).json({
        item: {
          token_key: item.tokenKey,
          title: item.title,
          status: item.status
        }
      });
    } catch (e) {
      next(e);
    }
  }
);

router.get("/items", async (req, res, next) => {
  try {
    const filter: any = { status: "listed" };

    if (req.query.q) {
      const query = String(req.query.q).slice(0, 60);
      filter.title = {
        $regex: escapeRegex(query),
        $options: "i"
      };
    }

    const rows = await Item.find(filter)
      .sort({ createdAt: -1 })
      .limit(60)
      .lean();

    res.json({
      items: rows.map((item: any) => ({
        token_key: item.tokenKey,
        title: item.title,
        description: item.description,
        image_url: item.imageUrl,
        token_id: item.tokenId,
        price_wei: item.priceWei,
        chain_id: item.chainId
      }))
    });
  } catch (e) {
    next(e);
  }
});

router.get(
  "/items/mine",
  requireNovaSession,
  async (req, res, next) => {
    try {
      res.json({
        items: await Item.find({
          creatorId: req.novaUserId
        }).sort({ createdAt: -1 }).limit(100).lean()
      });
    } catch (e) {
      next(e);
    }
  }
);

router.post(
  "/items/:tokenKey/listed",
  requireNovaSession,
  requireTrustedOrigin,
  async (req, res, next) => {
    try {
      if (!chainConfigured) {
        return res.status(503).json({
          error: "marketplace_chain_not_configured"
        });
      }

      if (!rpcUrl || !contractAddress) {
        return res.status(503).json({
          error: "marketplace_chain_verification_unavailable"
        });
      }

      let normalizedContract: string;

      try {
        normalizedContract = getAddress(contractAddress);
      } catch {
        return res.status(503).json({
          error: "invalid_marketplace_contract_configuration"
        });
      }

      const item = await Item.findOne({
        tokenKey: req.params.tokenKey,
        creatorId: req.novaUserId,
        status: { $in: ["draft", "listed"] }
      });

      if (!item) {
        return res.status(404).json({ error: "draft_not_found" });
      }

      const txHash = String(req.body?.tx_hash || "").toLowerCase();
      const requestedTokenId = String(req.body?.token_id || "");
      const requestedPrice = String(req.body?.price_wei || "");

      if (
        !/^0x[a-fA-F0-9]{64}$/.test(txHash) ||
        !/^\d+$/.test(requestedTokenId) ||
        !/^\d+$/.test(requestedPrice) ||
        BigInt(requestedTokenId) <= 0n ||
        BigInt(requestedPrice) <= 0n
      ) {
        return res.status(400).json({
          error: "invalid_chain_listing"
        });
      }

      if (
        !canRetryListing(
          String(item.status),
          item.txHash,
          txHash
        )
      ) {
        return res.status(409).json({
          error: "item_already_listed_with_different_transaction"
        });
      }

      const duplicate = await Item.findOne({
        txHash,
        tokenKey: { $ne: item.tokenKey },
        status: { $in: ["listed", "sold"] }
      }).lean();

      if (duplicate) {
        return res.status(409).json({
          error: "listing_transaction_already_used"
        });
      }

      const provider = new JsonRpcProvider(rpcUrl, chainId);
      const network = await provider.getNetwork();

      if (network.chainId !== BigInt(chainId)) {
        return res.status(400).json({
          error: "rpc_chain_id_mismatch"
        });
      }

      const [receipt, transaction] = await Promise.all([
        provider.getTransactionReceipt(txHash),
        provider.getTransaction(txHash)
      ]);

      if (
        !receipt ||
        receipt.status !== 1 ||
        !transaction ||
        !receipt.to ||
        getAddress(receipt.to) !== normalizedContract ||
        !transaction.to ||
        getAddress(transaction.to) !== normalizedContract ||
        getAddress(transaction.from) !== getAddress(item.creatorWallet)
      ) {
        return res.status(400).json({
          error: "listing_receipt_invalid"
        });
      }

      const [latestBlock, canonicalBlock] = await Promise.all([
        provider.getBlockNumber(),
        provider.getBlock(receipt.blockNumber)
      ]);

      const actualConfirmations = listingConfirmationCount(
        latestBlock,
        receipt.blockNumber
      );

      if (actualConfirmations < requiredConfirmations) {
        return res.status(425).json({
          error: "listing_confirmations_pending",
          required_confirmations: requiredConfirmations,
          actual_confirmations: actualConfirmations
        });
      }

      if (
        !isCanonicalBlockHash(
          canonicalBlock?.hash,
          receipt.blockHash
        )
      ) {
        return res.status(409).json({
          error: "listing_block_not_canonical"
        });
      }

      // Decode the actual Listed event emitted by this contract.
      let verifiedEvent: any = null;

      for (const log of receipt.logs) {
        if (getAddress(log.address) !== normalizedContract) {
          continue;
        }

        try {
          const parsed = marketplaceInterface.parseLog({
            topics: [...log.topics],
            data: log.data
          });

          if (parsed?.name === "Listed") {
            const eventTokenId = parsed.args.tokenId.toString();
            const eventSeller = getAddress(parsed.args.seller);
            const eventPrice = parsed.args.price.toString();

            if (
              eventTokenId === requestedTokenId &&
              eventSeller === getAddress(item.creatorWallet) &&
              eventPrice === requestedPrice
            ) {
              verifiedEvent = {
                tokenId: eventTokenId,
                seller: eventSeller,
                price: eventPrice,
                logIndex: log.index
              };
              break;
            }
          }
        } catch {
          // Ignore unrelated contract logs.
        }
      }

      if (!verifiedEvent) {
        return res.status(400).json({
          error: "verified_listing_event_missing"
        });
      }

      const marketplace = new Contract(
        normalizedContract,
        marketplaceAbi,
        provider
      );

      const [owner, listing] = await Promise.all([
        marketplace.ownerOf(verifiedEvent.tokenId),
        marketplace.listings(verifiedEvent.tokenId)
      ]);

      const actualOwner = getAddress(String(owner));
      const actualSeller = getAddress(String(listing.seller));
      const actualPrice = BigInt(listing.price).toString();
      const active = Boolean(listing.active);

      if (
        actualOwner !== getAddress(item.creatorWallet) ||
        actualSeller !== getAddress(item.creatorWallet) ||
        actualPrice !== verifiedEvent.price ||
        !active
      ) {
        return res.status(400).json({
          error: "onchain_listing_state_mismatch"
        });
      }

      const ledgerKey = {
        chainId,
        contractAddress: normalizedContract,
        txHash,
        logIndex: verifiedEvent.logIndex
      };

      const expectedLedger = {
        blockNumber: receipt.blockNumber,
        blockHash: receipt.blockHash,
        tokenKey: String(item.tokenKey),
        tokenId: verifiedEvent.tokenId,
        eventType: "Listed",
        seller: actualSeller,
        priceWei: actualPrice
      };

      const session = await mongoose.startSession();

      try {
        await session.withTransaction(async () => {
          // Compare-and-set prevents concurrent requests from overwriting
          // an item whose state changed after blockchain verification.
          const updatedItem = await Item.findOneAndUpdate(
            {
              _id: item._id,
              status: item.status,
              txHash: item.txHash
            },
            {
              $set: {
                tokenId: verifiedEvent.tokenId,
                priceWei: actualPrice,
                contractAddress: normalizedContract,
                sellerWallet: actualSeller,
                txHash,
                chainId,
                status: "listed",
                updatedAt: new Date()
              }
            },
            {
              new: true,
              runValidators: true,
              session
            }
          );

          if (!updatedItem) {
            throw new Error("listing_item_state_conflict");
          }

          // The unique ledger index prevents duplicate event records.
          // Any mismatch throws and aborts both database writes.
          const ledgerRecord = await NftTransaction.findOneAndUpdate(
            ledgerKey,
            {
              $setOnInsert: {
                ...ledgerKey,
                blockNumber: receipt.blockNumber,
                blockHash: receipt.blockHash,
                tokenKey: String(item.tokenKey),
                tokenId: verifiedEvent.tokenId,
                eventType: "Listed",
                seller: actualSeller,
                buyer: null,
                priceWei: actualPrice,
                createdAt: new Date()
              }
            },
            {
              upsert: true,
              new: true,
              setDefaultsOnInsert: true,
              session
            }
          ).lean();

          if (!listingLedgerMatches(ledgerRecord, expectedLedger)) {
            throw new Error("listing_event_ledger_conflict");
          }
        });
      } catch (e: any) {
        if (e?.code === 11000) {
          return res.status(409).json({
            error: "listing_transaction_already_used"
          });
        }

        if (e?.message === "listing_event_ledger_conflict") {
          return res.status(409).json({
            error: "listing_event_ledger_conflict"
          });
        }

        if (e?.message === "listing_item_state_conflict") {
          return res.status(409).json({
            error: "listing_item_state_conflict"
          });
        }

        throw e;
      } finally {
        await session.endSession();
      }

      res.json({
        listed: true,
        confirmations: actualConfirmations,
        required_confirmations: requiredConfirmations,
        token_id: verifiedEvent.tokenId,
        price_wei: actualPrice,
        seller: actualSeller,
        contract_address: normalizedContract,
        chain_id: chainId,
        tx_hash: txHash
      });
    } catch (e) {
      next(e);
    }
  }
);

export { router as nftRouter };

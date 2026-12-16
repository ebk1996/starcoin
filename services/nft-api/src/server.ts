import "dotenv/config";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import mongoose from "mongoose";
import { nftRouter } from "./nft.js";

const app = express();
const port = Number(process.env.PORT || 4000);

const origins = (process.env.CORS_ORIGINS ||
  "https://starcoin.trade")
  .split(",")
  .map(value => value.trim())
  .filter(Boolean);

app.use(helmet());
app.use(cors({
  origin(origin, callback) {
    if (!origin || origins.includes(origin)) {
      return callback(null, true);
    }
    callback(new Error("origin_not_allowed"));
  },
  credentials: true,
  methods: ["GET", "POST", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"]
}));

app.use(express.json({ limit: "1mb" }));

app.get("/health", (_req, res) => {
  res.json({
    ok: true,
    service: "nova-collectibles-api",
    database: mongoose.connection.readyState === 1
      ? "connected" : "disconnected"
  });
});

app.use("/api/v1/nft", nftRouter);

app.use((err: any, _req: express.Request,
  res: express.Response, _next: express.NextFunction) => {
  console.error("NFT API request failed:", err?.message || "unknown");
  res.status(500).json({ error: "internal_server_error" });
});

async function start() {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    throw new Error("MONGODB_URI is required");
  }

  await mongoose.connect(uri);
  app.listen(port, "0.0.0.0", () => {
    console.log(`NOVA Collectibles API listening on ${port}`);
  });
}

start().catch(error => {
  console.error("API startup failed:", error.message);
  process.exit(1);
});

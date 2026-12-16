export function listingConfirmationCount(
  latestBlock: number,
  receiptBlock: number
): number {
  if (
    !Number.isSafeInteger(latestBlock) ||
    !Number.isSafeInteger(receiptBlock) ||
    latestBlock < 0 ||
    receiptBlock < 0 ||
    latestBlock < receiptBlock
  ) {
    return 0;
  }

  return latestBlock - receiptBlock + 1;
}

export function isCanonicalBlockHash(
  canonicalHash?: string | null,
  receiptHash?: string | null
): boolean {
  if (!canonicalHash || !receiptHash) return false;
  return canonicalHash.toLowerCase() === receiptHash.toLowerCase();
}

export function canRetryListing(
  status: string,
  existingTxHash: string | null | undefined,
  requestedTxHash: string
): boolean {
  return (
    status !== "listed" ||
    String(existingTxHash || "").toLowerCase() === requestedTxHash
  );
}

export function listingLedgerMatches(
  record: any,
  expected: {
    blockNumber: number;
    blockHash: string;
    tokenKey: string;
    tokenId: string;
    eventType: string;
    seller: string;
    priceWei: string;
  }
): boolean {
  if (!record || !record.blockHash || !expected.blockHash) return false;

  return (
    record.blockNumber === expected.blockNumber &&
    record.blockHash.toLowerCase() === expected.blockHash.toLowerCase() &&
    record.tokenKey === expected.tokenKey &&
    record.tokenId === expected.tokenId &&
    record.eventType === expected.eventType &&
    record.seller === expected.seller &&
    record.priceWei === expected.priceWei
  );
}

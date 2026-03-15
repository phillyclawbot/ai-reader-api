import { NextRequest, NextResponse } from "next/server";
import { getOrCreateUser, query, migrate } from "@/lib/db";

export const dynamic = "force-dynamic";

const PRODUCT_TIERS: Record<string, string> = {
  "com.aireader.pro.monthly": "pro",
  "com.aireader.unlimited.monthly": "unlimited",
};

async function verifyAppleReceipt(receiptData: string) {
  // Try production first, then sandbox
  let response = await fetch("https://buy.itunes.apple.com/verifyReceipt", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      "receipt-data": receiptData,
      password: process.env.APPLE_SHARED_SECRET,
      "exclude-old-transactions": true,
    }),
  });
  let result = await response.json();

  // Status 21007 means sandbox receipt sent to production — retry with sandbox
  if (result.status === 21007) {
    response = await fetch("https://sandbox.itunes.apple.com/verifyReceipt", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        "receipt-data": receiptData,
        password: process.env.APPLE_SHARED_SECRET,
        "exclude-old-transactions": true,
      }),
    });
    result = await response.json();
  }

  return result;
}

let migrated = false;

export async function POST(request: NextRequest) {
  try {
    if (!migrated) { await migrate(); migrated = true; }

    const { deviceId, receiptData, productId } = await request.json();
    if (!deviceId || !receiptData || !productId) {
      return NextResponse.json(
        { error: "deviceId, receiptData, and productId required" },
        { status: 400 }
      );
    }

    const user = await getOrCreateUser(deviceId);
    const appleResult = await verifyAppleReceipt(receiptData);

    if (appleResult.status !== 0) {
      return NextResponse.json(
        { error: "Invalid receipt", appleStatus: appleResult.status },
        { status: 400 }
      );
    }

    // Find the latest transaction for this product
    const latestInfo = appleResult.latest_receipt_info;
    const transaction = Array.isArray(latestInfo)
      ? latestInfo.find((t: any) => t.product_id === productId) || latestInfo[0]
      : latestInfo;

    if (!transaction) {
      return NextResponse.json({ error: "No transaction found" }, { status: 400 });
    }

    const expiresAt = transaction.expires_date_ms
      ? new Date(parseInt(transaction.expires_date_ms))
      : null;
    const isActive = expiresAt ? expiresAt > new Date() : true;
    const newTier = isActive ? (PRODUCT_TIERS[productId] || "pro") : "free";

    // Store subscription
    await query(
      `INSERT INTO ar_subscriptions (user_id, product_id, transaction_id, original_transaction_id, expires_at, is_active)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (transaction_id)
       DO UPDATE SET expires_at = $5, is_active = $6`,
      [user.id, productId, transaction.transaction_id, transaction.original_transaction_id, expiresAt, isActive]
    );

    // Update user tier
    await query("UPDATE ar_users SET tier = $1, updated_at = NOW() WHERE id = $2", [newTier, user.id]);

    return NextResponse.json({
      userId: user.id,
      tier: newTier,
      expiresAt,
      isActive,
    });
  } catch (error: any) {
    console.error("Verify receipt error:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

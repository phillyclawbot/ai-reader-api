import { NextRequest, NextResponse } from "next/server";
import { query, migrate } from "@/lib/db";

export const dynamic = "force-dynamic";

const PRODUCT_TIERS: Record<string, string> = {
  "com.aireader.pro.monthly": "pro",
  "com.aireader.unlimited.monthly": "unlimited",
};

let migrated = false;

export async function POST(request: NextRequest) {
  try {
    if (!migrated) { await migrate(); migrated = true; }

    const notification = await request.json();
    const { notification_type, unified_receipt } = notification;

    if (!unified_receipt?.latest_receipt_info) {
      return NextResponse.json({ success: true, message: "No receipt info" });
    }

    const latestReceipts = unified_receipt.latest_receipt_info;
    for (const receipt of latestReceipts) {
      const { product_id, transaction_id, original_transaction_id, expires_date_ms } = receipt;
      const expiresAt = expires_date_ms ? new Date(parseInt(expires_date_ms)) : null;

      // Find user by original_transaction_id in subscriptions
      const subResult = await query(
        "SELECT user_id FROM ar_subscriptions WHERE original_transaction_id = $1 LIMIT 1",
        [original_transaction_id]
      );

      if (subResult.rows.length === 0) continue;
      const userId = subResult.rows[0].user_id;

      const isRenewalOrActive = [
        "DID_RENEW",
        "SUBSCRIBED",
        "DID_CHANGE_RENEWAL_STATUS",
        "OFFER_REDEEMED",
      ].includes(notification_type);

      const isCancellation = [
        "DID_FAIL_TO_RENEW",
        "EXPIRED",
        "REFUND",
        "REVOKE",
      ].includes(notification_type);

      const isActive = isRenewalOrActive && expiresAt ? expiresAt > new Date() : !isCancellation;

      // Upsert subscription
      await query(
        `INSERT INTO ar_subscriptions (user_id, product_id, transaction_id, original_transaction_id, expires_at, is_active)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (transaction_id)
         DO UPDATE SET expires_at = $5, is_active = $6`,
        [userId, product_id, transaction_id, original_transaction_id, expiresAt, isActive]
      );

      // Update user tier
      if (isCancellation || !isActive) {
        // Check if user has any other active subscriptions
        const activeSubResult = await query(
          "SELECT product_id FROM ar_subscriptions WHERE user_id = $1 AND is_active = true ORDER BY expires_at DESC LIMIT 1",
          [userId]
        );
        const newTier = activeSubResult.rows.length > 0
          ? (PRODUCT_TIERS[activeSubResult.rows[0].product_id] || "free")
          : "free";
        await query("UPDATE ar_users SET tier = $1, updated_at = NOW() WHERE id = $2", [newTier, userId]);
      } else {
        const newTier = PRODUCT_TIERS[product_id] || "pro";
        await query("UPDATE ar_users SET tier = $1, updated_at = NOW() WHERE id = $2", [newTier, userId]);
      }
    }

    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error("Apple webhook error:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

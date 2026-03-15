import { NextRequest, NextResponse } from "next/server";
import { getOrCreateUser, getTodayUsage, migrate } from "@/lib/db";

export const dynamic = "force-dynamic";

const LIMITS: Record<string, number> = { free: 5, pro: 50, unlimited: Infinity };

let migrated = false;

export async function GET(request: NextRequest) {
  try {
    if (!migrated) { await migrate(); migrated = true; }

    const deviceId = request.nextUrl.searchParams.get("deviceId");
    if (!deviceId) {
      return NextResponse.json({ error: "deviceId query parameter required" }, { status: 400 });
    }

    const user = await getOrCreateUser(deviceId);
    const usedToday = await getTodayUsage(user.id);
    const limit = LIMITS[user.tier] ?? LIMITS.free;
    const percentUsed = limit === Infinity ? 0 : Math.round((usedToday / limit) * 100);

    return NextResponse.json({
      queriesUsedToday: usedToday,
      dailyLimit: limit === Infinity ? null : limit,
      tier: user.tier,
      percentUsed,
    });
  } catch (error: any) {
    console.error("Usage error:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

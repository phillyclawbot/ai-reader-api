import { NextRequest, NextResponse } from "next/server";
import { getOrCreateUser, getTodayUsage, migrate } from "@/lib/db";

export const dynamic = "force-dynamic";

const LIMITS: Record<string, number> = { free: 5, pro: 50, unlimited: Infinity };

let migrated = false;

export async function POST(request: NextRequest) {
  try {
    if (!migrated) { await migrate(); migrated = true; }

    const { deviceId } = await request.json();
    if (!deviceId) {
      return NextResponse.json({ error: "deviceId required" }, { status: 400 });
    }

    const user = await getOrCreateUser(deviceId);
    const usedToday = await getTodayUsage(user.id);
    const limit = LIMITS[user.tier] ?? LIMITS.free;

    return NextResponse.json({
      userId: user.id,
      tier: user.tier,
      queriesUsedToday: usedToday,
      dailyLimit: limit === Infinity ? null : limit,
    });
  } catch (error: any) {
    console.error("Register error:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

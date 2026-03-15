import { NextResponse } from "next/server";
import { migrate } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function POST() {
  try {
    await migrate();
    return NextResponse.json({ success: true, message: "Migration complete" });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

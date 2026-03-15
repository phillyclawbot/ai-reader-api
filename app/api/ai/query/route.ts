import { NextRequest, NextResponse } from "next/server";
import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { getOrCreateUser, getTodayUsage, incrementUsage, logQuery, migrate } from "@/lib/db";

export const dynamic = "force-dynamic";

const LIMITS: Record<string, number> = { free: 5, pro: 50, unlimited: Infinity };

let migrated = false;
async function ensureMigrated() {
  if (!migrated) {
    await migrate();
    migrated = true;
  }
}

function buildPrompt(queryType: string, payload: any): string {
  const { question, highlightedText, chapterText, bookTitle } = payload;

  switch (queryType) {
    case "highlight":
      return `You are a literary assistant. The user highlighted the following passage from "${bookTitle || "a book"}":\n\n"${highlightedText}"\n\nTheir question: ${question}\n\nProvide a clear, insightful response.`;
    case "summary":
      return `You are a literary assistant. Summarize the following chapter from "${bookTitle || "a book"}":\n\n${chapterText}\n\nProvide a concise but thorough summary capturing key events, themes, and character developments.`;
    case "catchup":
      return `You are a literary assistant. The user wants to catch up on "${bookTitle || "a book"}". Here is the chapter text:\n\n${chapterText}\n\nProvide a brief recap of what happened, key plot points, and important details to remember.`;
    case "discussion":
      return `You are a literary assistant helping discuss "${bookTitle || "a book"}".\n\n${chapterText ? `Context from the book:\n${chapterText}\n\n` : ""}User's question: ${question}\n\nProvide a thoughtful, engaging response that encourages deeper thinking about the text.`;
    default:
      return question || "Hello";
  }
}

async function callClaude(prompt: string) {
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  const message = await client.messages.create({
    model: "claude-sonnet-4-20250514",
    max_tokens: 1024,
    messages: [{ role: "user", content: prompt }],
  });
  const textBlock = message.content.find((b: any) => b.type === "text") as any;
  return {
    response: textBlock?.text || "",
    tokensIn: message.usage.input_tokens,
    tokensOut: message.usage.output_tokens,
  };
}

async function callOpenAI(prompt: string) {
  const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  const completion = await client.chat.completions.create({
    model: "gpt-4o-mini",
    messages: [{ role: "user", content: prompt }],
    max_tokens: 1024,
  });
  return {
    response: completion.choices[0]?.message?.content || "",
    tokensIn: completion.usage?.prompt_tokens ?? 0,
    tokensOut: completion.usage?.completion_tokens ?? 0,
  };
}

export async function POST(request: NextRequest) {
  try {
    await ensureMigrated();

    const body = await request.json();
    const { deviceId, queryType, provider, payload } = body;

    if (!deviceId || !queryType || !provider || !payload) {
      return NextResponse.json(
        { error: "Missing required fields: deviceId, queryType, provider, payload" },
        { status: 400 }
      );
    }

    // 1. Look up or create user
    const user = await getOrCreateUser(deviceId);
    const tier = user.tier as string;
    const limit = LIMITS[tier] ?? LIMITS.free;

    // 2. Check daily usage
    const usedToday = await getTodayUsage(user.id);
    if (usedToday >= limit) {
      return NextResponse.json(
        {
          error: "daily_limit_reached",
          limit,
          used: usedToday,
          tier,
          message: tier === "free"
            ? "You've used all 5 free AI queries for today. Upgrade to Pro for 50/day or Unlimited for no cap!"
            : `You've reached your daily limit of ${limit} queries on the ${tier} plan.`,
        },
        { status: 429 }
      );
    }

    // 3. Build prompt and call AI
    const prompt = buildPrompt(queryType, payload);
    let result;
    if (provider === "openai") {
      result = await callOpenAI(prompt);
    } else {
      result = await callClaude(prompt);
    }

    // 4. Increment usage and log
    const newCount = await incrementUsage(user.id);
    await logQuery(user.id, queryType, provider, result.tokensIn, result.tokensOut);

    // 5. Return response
    return NextResponse.json({
      response: result.response,
      usage: {
        queriesUsedToday: newCount,
        dailyLimit: limit === Infinity ? null : limit,
        tier,
      },
    });
  } catch (error: any) {
    console.error("AI query error:", error);
    return NextResponse.json(
      { error: "Internal server error", details: error.message },
      { status: 500 }
    );
  }
}

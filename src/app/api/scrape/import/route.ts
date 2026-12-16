import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { parseBulkPosts, ExtractedPost } from "@/lib/bulkParser";
import { GoogleGenerativeAI } from "@google/generative-ai";

const importBulkSchema = z.object({
  title: z.string().optional().or(z.literal("")),
  sourceUrl: z.string().url("Invalid URL").optional().or(z.literal("")),
  rawText: z.string().min(1, "Please paste posts or JSON data to import."),
  useGemini: z.boolean().optional().default(false),
  aiModel: z.string().optional().default("gemini-1.5-pro"),
  secretKey: z.string(),
});

function extractJsonArrayText(text: string): string {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fenced?.[1]) return fenced[1].trim();
  const firstBracket = text.indexOf("[");
  const lastBracket = text.lastIndexOf("]");
  if (firstBracket !== -1 && lastBracket > firstBracket) {
    return text.slice(firstBracket, lastBracket + 1);
  }
  return text.trim();
}

async function structureWithGemini(
  rawText: string,
  sourceUrl: string,
  aiModel: string
): Promise<ExtractedPost[]> {
  const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY!);
  const model = genAI.getGenerativeModel({ model: aiModel });
  const nowBangkok = new Date().toLocaleString("en-GB", {
    timeZone: "Asia/Bangkok",
    dateStyle: "full",
    timeStyle: "short",
  });

  const prompt = `You are a data extraction assistant. Convert the following raw copy-pasted Facebook group text into a strict JSON array.

Current reference date/time (Asia/Bangkok, UTC+7): ${nowBangkok}
Default sourceUrl: "${sourceUrl}"

Requirements:
1. Return ONLY a valid JSON array (no markdown prose) matching this exact schema:
[
  {
    "date": "YYYY-MM-DD HH:mm or YYYY-MM-DD (resolve relative times like '2h', '3d', 'Yesterday at 14:00' using the reference date/time above; if no date is found, use 'Unknown Date')",
    "postUrl": "direct post URL if present in the text, otherwise '${sourceUrl}'",
    "postText": "clean post body text ONLY — remove the post owner's/author's name, role badges (Admin, Moderator, Top contributor), reaction counts, and Facebook UI labels (Like, Comment, Share, See more)",
    "comments": [
      {
        "date": "YYYY-MM-DD HH:mm, YYYY-MM-DD, or 'Unknown Date'",
        "text": "clean comment text ONLY — remove the commenter's name and UI labels (Like, Reply)"
      }
    ]
  }
]
2. Preserve the original language of the posts and comments (e.g., Thai, English) without translating.
3. Exclude empty posts or pure UI noise.

Raw pasted text:
---
${rawText}
---`;

  const result = await model.generateContent(prompt);
  const responseText = result.response.text();
  const jsonText = extractJsonArrayText(responseText);
  return parseBulkPosts(jsonText, sourceUrl);
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = importBulkSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.format() }, { status: 400 });
    }

    const { title, sourceUrl, rawText, useGemini, aiModel, secretKey } = parsed.data;

    if (secretKey !== process.env.ICIT_SECRET) {
      return NextResponse.json({ error: "Invalid secret key. Access denied." }, { status: 403 });
    }

    const extractedPosts = useGemini
      ? await structureWithGemini(rawText, sourceUrl || "", aiModel)
      : parseBulkPosts(rawText, sourceUrl || "");

    if (extractedPosts.length === 0) {
      return NextResponse.json(
        { error: "No valid posts could be parsed from the pasted content." },
        { status: 400 }
      );
    }

    const dateStr = new Date().toLocaleString("en-GB", { timeZone: "Asia/Bangkok" });
    const label = title?.trim() ? title.trim() : sourceUrl?.trim() ? sourceUrl.trim() : "Manual";
    const modeLabel = useGemini ? "Bulk Import + AI" : "Bulk Import";
    const jobTitle = `[${label}] ${modeLabel} (${extractedPosts.length} posts) ${dateStr}`;

    const job = await prisma.job.create({
      data: {
        title: jobTitle,
        type: "SCRAPE",
        url: sourceUrl || null,
        aiModel: useGemini ? aiModel : null,
        status: "COMPLETED",
        rawScrapeData: JSON.stringify(extractedPosts, null, 2),
      },
    });

    return NextResponse.json({
      jobId: job.id,
      status: "success",
      postCount: extractedPosts.length,
      job,
    });
  } catch (error: unknown) {
    console.error("Bulk Import Error:", error);
    const message = error instanceof Error ? error.message : "Internal Server Error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

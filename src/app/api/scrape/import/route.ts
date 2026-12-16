import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { parseBulkPosts } from "@/lib/bulkParser";

const importBulkSchema = z.object({
  title: z.string().optional().or(z.literal("")),
  sourceUrl: z.string().url("Invalid URL").optional().or(z.literal("")),
  rawText: z.string().min(1, "Please paste posts or JSON data to import."),
  secretKey: z.string(),
});

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = importBulkSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.format() }, { status: 400 });
    }

    const { title, sourceUrl, rawText, secretKey } = parsed.data;

    if (secretKey !== process.env.ICIT_SECRET) {
      return NextResponse.json({ error: "Invalid secret key. Access denied." }, { status: 403 });
    }

    const extractedPosts = parseBulkPosts(rawText, sourceUrl || "");
    if (extractedPosts.length === 0) {
      return NextResponse.json(
        { error: "No valid posts could be parsed from the pasted content." },
        { status: 400 }
      );
    }

    const dateStr = new Date().toLocaleString("en-GB", { timeZone: "Asia/Bangkok" });
    const label = title?.trim() ? title.trim() : sourceUrl?.trim() ? sourceUrl.trim() : "Manual";
    const jobTitle = `[${label}] Bulk Import (${extractedPosts.length} posts) ${dateStr}`;

    const job = await prisma.job.create({
      data: {
        title: jobTitle,
        type: "SCRAPE",
        url: sourceUrl || null,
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
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}

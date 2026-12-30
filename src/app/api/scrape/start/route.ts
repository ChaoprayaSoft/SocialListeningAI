import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { ApifyClient } from "apify-client";
import { GoogleGenerativeAI } from "@google/generative-ai";

const startScrapeSchema = z.object({
  type: z.enum(["SCRAPE", "ANALYZE", "SCRAPE_AND_ANALYZE"]).default("SCRAPE_AND_ANALYZE"),
  url: z.string().url("Invalid URL").optional().or(z.literal("")),
  urlTitle: z.string().optional(),
  promptContent: z.string().optional().or(z.literal("")),
  aiModel: z.string().default("gemini-1.5-pro"),
  sourceJobIds: z.array(z.string()).optional(),
  resultsLimit: z.number().min(1).max(100).default(20),
  viewOption: z.string().default("CHRONOLOGICAL"),
  secretKey: z.string(),
});

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = startScrapeSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.format() }, { status: 400 });
    }

    const { type, url, urlTitle, promptContent, aiModel, sourceJobIds, resultsLimit, viewOption, secretKey } = parsed.data;

    if (secretKey !== process.env.ICIT_SECRET) {
      return NextResponse.json({ error: "Invalid secret key. Access denied." }, { status: 403 });
    }

    let title = "";
    const dateStr = new Date().toLocaleString('en-GB', { timeZone: 'Asia/Bangkok' });

    if (type === "ANALYZE") {
      if (!sourceJobIds || sourceJobIds.length === 0) {
        return NextResponse.json({ error: "Missing source jobs for analysis" }, { status: 400 });
      }

      // Fetch raw data and previous reports from selected jobs
      const sourceJobs = await prisma.job.findMany({
        where: { id: { in: sourceJobIds } }
      });

      const groupLabels = Array.from(
        new Set(
          sourceJobs
            .map((j) => {
              const titleMatch = j.title?.match(/^\[([^\]]+)\]/);
              if (titleMatch?.[1]) return titleMatch[1].trim();
              if (j.url) return j.url.replace(/\/+$/, "");
              return null;
            })
            .filter((label): label is string => Boolean(label))
        )
      );

      if (groupLabels.length === 0) {
        title = `Analysis ${dateStr}`;
      } else if (groupLabels.length <= 3) {
        title = `[${groupLabels.join(", ")}] Analysis ${dateStr}`;
      } else {
        title = `[${groupLabels.slice(0, 3).join(", ")} +${groupLabels.length - 3} more] Analysis ${dateStr}`;
      }

      const uniqueSourceUrls = Array.from(
        new Set(sourceJobs.map((j) => j.url).filter((u): u is string => Boolean(u)))
      );

      const job = await prisma.job.create({
        data: {
          title,
          type,
          url: uniqueSourceUrls.length === 1 ? uniqueSourceUrls[0] : null,
          promptContent: promptContent || null,
          aiModel,
          sourceJobIds,
          status: "ANALYZING",
        },
      });
      
      const combinedRawData = sourceJobs
        .filter(j => j.rawScrapeData)
        .map(j => JSON.parse(j.rawScrapeData!))
        .flat();

      const previousReports = sourceJobs
        .filter(j => j.resultReport)
        .map(j => `Title: ${j.title}\nReport:\n${j.resultReport}`)
        .join("\n\n---\n\n");

      if (combinedRawData.length === 0 && !previousReports) {
        await prisma.job.update({ where: { id: job.id }, data: { status: "FAILED", resultReport: "No raw data or previous reports found in selected jobs." }});
        return NextResponse.json({ jobId: job.id, status: "success" });
      }

      // Do not await the analysis to prevent Vercel timeout - run it asynchronously if possible
      // In standard Node (local), this works. On Vercel, it might get killed after response.
      // But we will try to run it inline and just return the result because returning a response kills the lambda.
      // We will await it inline.
      const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY!);
      const model = genAI.getGenerativeModel({ model: aiModel });

      let contextSection = "";
      if (combinedRawData.length > 0) {
        contextSection += `\nRaw Scraped Data (JSON):\n---\n${JSON.stringify(combinedRawData, null, 2)}\n---\n`;
      }
      if (previousReports) {
        contextSection += `\nPrevious AI Analysis Reports:\n---\n${previousReports}\n---\n`;
      }

      const promptText = `
        You are an AI Social Listening Analyst.
        User Prompt/Instructions: ${promptContent}
        
        Analyze the following provided context data and generate a detailed Markdown report:
        ${contextSection}
      `;

      try {
        const result = await model.generateContent(promptText);
        const reportMarkdown = result.response.text();
        await prisma.job.update({
          where: { id: job.id },
          data: { status: "COMPLETED", resultReport: reportMarkdown },
        });
      } catch (aiError: any) {
        console.error("Gemini Error:", aiError);
        await prisma.job.update({
          where: { id: job.id },
          data: { status: "FAILED", resultReport: `AI Analysis failed: ${aiError.message || "Unknown Error"}` },
        });
      }
      
      return NextResponse.json({ jobId: job.id, status: "success" });
    }

    // For SCRAPE and SCRAPE_AND_ANALYZE, create Job and trigger Apify
    const prefix = type === "SCRAPE_AND_ANALYZE" ? "Scrape & Analyze" : "Scrape";
    const name = urlTitle ? urlTitle : url ? url : "Unknown URL";
    title = `[${name}] ${prefix} ${dateStr}`;

    const job = await prisma.job.create({
      data: {
        title,
        type,
        url: url || null,
        promptContent: promptContent || null,
        aiModel,
        sourceJobIds: sourceJobIds || [],
        status: "SCRAPING",
      },
    });

    const apifyClient = new ApifyClient({ token: process.env.APIFY_API_TOKEN });
    const actorId = process.env.APIFY_ACTOR_ID || "apify/facebook-groups-scraper";
    
    let baseUrl = process.env.NEXT_PUBLIC_APP_URL || (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "http://localhost:3000");
    if (!baseUrl.startsWith("http://") && !baseUrl.startsWith("https://")) {
      baseUrl = `https://${baseUrl}`;
    }
    const webhookUrl = `${baseUrl}/api/scrape/webhook`;

    const run = await apifyClient.actor(actorId).start(
      {
        startUrls: [{ url, method: "GET" }],
        resultsLimit,
        viewOption,
      },
      {
        webhooks: [
          {
            eventTypes: ["ACTOR.RUN.SUCCEEDED"],
            requestUrl: webhookUrl,
            payloadTemplate: `{"runId": "{{resource.id}}", "jobId": "${job.id}", "secret": "${process.env.WEBHOOK_SECRET}"}`,
            shouldInterpolateStrings: true,
          },
        ],
      }
    );

    await prisma.job.update({
      where: { id: job.id },
      data: { apifyRunId: run.id },
    });

    return NextResponse.json({ jobId: job.id, status: "success" });
  } catch (error: any) {
    console.error("Start Scrape Error:", error);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}

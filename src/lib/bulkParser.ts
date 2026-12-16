export interface ExtractedComment {
  date: string;
  text: string;
}

export interface ExtractedPost {
  date: string;
  postUrl: string;
  postText: string;
  comments: ExtractedComment[];
}

const FB_UI_NOISE_LINES = new Set([
  "like",
  "comment",
  "share",
  "send",
  "follow",
  "join",
  "see more",
  "see less",
  "all reactions:",
  "most relevant",
  "newest",
  "all comments",
  "top comments",
  "write a comment...",
  "write a comment…",
  "write a public comment...",
  "write a public comment…",
  "press enter to post.",
  "view more comments",
  "top contributor",
  "admin",
  "moderator",
  "group expert",
  "·",
  "•",
]);

const FB_POST_BOUNDARY_RE =
  /^(?:write a(?: public)? comment(?:\.\.\.|…)?|press enter to post\.)$/i;

const EXPLICIT_SEPARATOR_RE = /^\s*(?:-{3,}|={3,})\s*$/;

const DATE_HINT_RE =
  /^(?:\d+\s*(?:s|m|h|d|w|y|min|mins|hr|hrs|day|days|wk|wks)|just now|yesterday(?:\s+at\s+.*)?|\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*(?:\s+\d{4})?(?:\s+at\s+.*)?|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{1,2}(?:,\s*\d{4})?(?:\s+at\s+.*)?|\d{4}-\d{2}-\d{2}(?:[T\s]\d{2}:\d{2}(?::\d{2})?)?)$/i;

function isNoiseLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return true;
  if (FB_UI_NOISE_LINES.has(trimmed.toLowerCase())) return true;
  if (/^\d+\s*(?:comments?|shares?|likes?|reactions?)$/i.test(trimmed)) return true;
  if (/^(?:like|reply|hide|report)$/i.test(trimmed)) return true;
  return false;
}

function normalizeJsonItem(item: Record<string, unknown>, defaultUrl: string): ExtractedPost {
  const rawComments = Array.isArray(item.comments) ? item.comments : [];
  const comments: ExtractedComment[] = rawComments
    .map((c) => {
      if (typeof c === "string") {
        return { date: "Imported", text: c.trim() };
      }
      if (c && typeof c === "object") {
        const obj = c as Record<string, unknown>;
        return {
          date: String(obj.date || obj.createdAt || obj.timestamp || obj.time || "Imported"),
          text: String(obj.text || obj.message || obj.comment || "").trim(),
        };
      }
      return null;
    })
    .filter((c): c is ExtractedComment => Boolean(c && c.text));

  return {
    date: String(item.date || item.createdAt || item.timestamp || item.time || "Imported"),
    postUrl: String(item.postUrl || item.url || defaultUrl || ""),
    postText: String(item.postText || item.text || item.message || item.content || "").trim(),
    comments,
  };
}

function parseTextBlock(block: string, defaultUrl: string): ExtractedPost | null {
  const rawLines = block.split(/\r?\n/);
  let detectedDate = "Imported";
  let detectedUrl = defaultUrl;
  const keptLines: string[] = [];

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      if (keptLines.length > 0 && keptLines[keptLines.length - 1] !== "") {
        keptLines.push("");
      }
      continue;
    }

    if (detectedUrl === defaultUrl && /^https?:\/\/(?:www\.|m\.)?facebook\.com\/groups\/.*\/posts\//i.test(trimmed)) {
      detectedUrl = trimmed;
      continue;
    }

    if (detectedDate === "Imported" && DATE_HINT_RE.test(trimmed)) {
      detectedDate = trimmed;
      continue;
    }

    if (isNoiseLine(trimmed)) continue;
    keptLines.push(trimmed);
  }

  const postText = keptLines.join("\n").trim();
  if (!postText) return null;

  return {
    date: detectedDate,
    postUrl: detectedUrl,
    postText,
    comments: [],
  };
}

/**
 * Parses bulk-pasted JSON or plain/Facebook-copied text into the app's standard
 * ExtractedPost[] format for storage in Job.rawScrapeData.
 */
export function parseBulkPosts(rawInput: string, defaultUrl = ""): ExtractedPost[] {
  const trimmed = rawInput.trim();
  if (!trimmed) return [];

  // 1. Try JSON array or object first
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      const items = Array.isArray(parsed) ? parsed : [parsed];
      const normalized = items
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
        .map((item) => normalizeJsonItem(item, defaultUrl))
        .filter((item) => item.postText.length > 0 || item.comments.length > 0);
      if (normalized.length > 0) return normalized;
    } catch {
      // Fall through to plain-text parsing if not valid JSON
    }
  }

  const lines = trimmed.split(/\r?\n/);

  // 2. Explicit separator mode (--- or ===)
  if (lines.some((line) => EXPLICIT_SEPARATOR_RE.test(line))) {
    const blocks = trimmed.split(/\r?\n\s*(?:-{3,}|={3,})\s*\r?\n/);
    return blocks
      .map((b) => parseTextBlock(b, defaultUrl))
      .filter((p): p is ExtractedPost => p !== null);
  }

  // 3. Facebook feed copy-paste boundary mode ("Write a comment...")
  if (lines.some((line) => FB_POST_BOUNDARY_RE.test(line.trim()))) {
    const blocks: string[] = [];
    let current: string[] = [];
    for (const line of lines) {
      if (FB_POST_BOUNDARY_RE.test(line.trim())) {
        if (current.length > 0) {
          blocks.push(current.join("\n"));
          current = [];
        }
      } else {
        current.push(line);
      }
    }
    if (current.length > 0) {
      blocks.push(current.join("\n"));
    }
    const parsed = blocks
      .map((b) => parseTextBlock(b, defaultUrl))
      .filter((p): p is ExtractedPost => p !== null);
    if (parsed.length > 0) return parsed;
  }

  // 4. Fallback: split on 2+ consecutive blank lines, or treat as single post
  const paragraphBlocks = trimmed.split(/\r?\n(?:\s*\r?\n){2,}/);
  return paragraphBlocks
    .map((b) => parseTextBlock(b, defaultUrl))
    .filter((p): p is ExtractedPost => p !== null);
}

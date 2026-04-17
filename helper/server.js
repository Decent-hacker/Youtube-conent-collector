"use strict";

const http = require("http");
const os = require("os");
const path = require("path");
const fs = require("fs");
const { URL } = require("url");
const { spawn } = require("child_process");

const VERSION = "1.0.0";
const HOST = "127.0.0.1";
const PORT = 9863;
const VIDEO_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/;
const SAFE_TITLE_REGEX = /[^a-zA-Z0-9 _.\-()[\]]/g;
const MAX_CONCURRENT_DOWNLOADS = 3;
const DOWNLOADS_DIR = path.join(os.homedir(), "Downloads", "YT-Vault");

/** @type {Map<string, {percent: number, status: string, error: string, updatedAt: number}>} */
const progressMap = new Map();
let activeDownloads = 0;

fs.mkdirSync(DOWNLOADS_DIR, { recursive: true });

/**
 * Sends JSON response.
 * @param {http.ServerResponse} res - HTTP response.
 * @param {number} statusCode - HTTP status code.
 * @param {object} payload - JSON payload.
 * @param {string | null} corsOrigin - Allowed CORS origin.
 * @returns {void}
 */
function sendJson(res, statusCode, payload, corsOrigin) {
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type"
  };
  if (corsOrigin) {
    headers["Access-Control-Allow-Origin"] = corsOrigin;
    headers.Vary = "Origin";
  }
  res.writeHead(statusCode, headers);
  res.end(JSON.stringify(payload));
}

/**
 * Validates and returns allowed CORS origin.
 * @param {http.IncomingMessage} req - HTTP request.
 * @returns {string | null}
 */
function getAllowedOrigin(req) {
  const origin = String(req.headers.origin || "");
  if (!origin) {
    return null;
  }
  if (origin.startsWith("chrome-extension://")) {
    return origin;
  }
  return "";
}

/**
 * Validates YouTube video ID.
 * @param {string} videoId - Candidate ID.
 * @returns {boolean}
 */
function isValidVideoId(videoId) {
  return VIDEO_ID_REGEX.test(videoId);
}

/**
 * Sanitizes title for filesystem-safe filename.
 * @param {string} title - Raw title.
 * @returns {string}
 */
function sanitizeTitle(title) {
  const cleaned = String(title || "")
    .replace(SAFE_TITLE_REGEX, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200)
    .trim();
  return cleaned || "youtube_video";
}

/**
 * Parses incoming JSON body.
 * @param {http.IncomingMessage} req - HTTP request.
 * @returns {Promise<any>}
 */
function parseJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk.toString("utf8");
      if (raw.length > 1024 * 1024) {
        reject(new Error("Request body too large."));
      }
    });
    req.on("end", () => {
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error("Invalid JSON payload."));
      }
    });
    req.on("error", () => {
      reject(new Error("Unable to read request body."));
    });
  });
}

/**
 * Converts yt-dlp errors into user-facing text.
 * @param {string} stderrText - Combined stderr text.
 * @returns {string}
 */
function normalizeYtDlpError(stderrText) {
  const message = String(stderrText || "").trim();
  const lower = message.toLowerCase();
  if (lower.includes("live stream")) {
    return "Live streams not supported.";
  }
  if (lower.includes("sign in") || lower.includes("login") || lower.includes("age-restricted")) {
    return "Age-restricted videos are not supported without authentication.";
  }
  if (lower.includes("private video")) {
    return "Private video cannot be downloaded.";
  }
  if (lower.includes("video unavailable")) {
    return "Video unavailable.";
  }
  if (lower.includes("ffmpeg is not installed")) {
    return "ffmpeg is required for merging streams.";
  }
  if (lower.includes("no such file or directory") && lower.includes("yt-dlp")) {
    return "yt-dlp not found. Install yt-dlp first.";
  }

  const firstLine = message.split("\n").map((line) => line.trim()).find(Boolean);
  return firstLine || "yt-dlp failed.";
}

/**
 * Parses yt-dlp progress output and updates progress map.
 * @param {string} videoId - Video ID key.
 * @param {string} line - stderr line.
 * @returns {void}
 */
function parseProgressLine(videoId, line) {
  const current = progressMap.get(videoId) || {
    percent: 0,
    status: "starting",
    error: "",
    updatedAt: Date.now()
  };

  const percentMatch = line.match(/(\d{1,3}(?:\.\d+)?)%/);
  if (percentMatch) {
    current.percent = Math.max(0, Math.min(100, Math.floor(Number(percentMatch[1]))));
    current.status = "downloading";
    current.error = "";
  } else if (line.includes("Merging formats")) {
    current.status = "merging";
  } else if (line.includes("Destination")) {
    current.status = "downloading";
  } else if (line.includes("ERROR:")) {
    current.status = "error";
    current.error = normalizeYtDlpError(line);
  }

  current.updatedAt = Date.now();
  progressMap.set(videoId, current);
}

/**
 * Runs yt-dlp dump command and returns parsed JSON.
 * @param {string} videoId - Valid video ID.
 * @returns {Promise<any>}
 */
function runYtDlpDump(videoId) {
  return new Promise((resolve, reject) => {
    const url = `https://youtube.com/watch?v=${videoId}`;
    const args = ["--dump-single-json", "--no-warnings", "--no-playlist", url];
    const child = spawn("yt-dlp", args, { shell: false, windowsHide: true });

    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString("utf8");
    });

    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
    });

    child.on("error", (error) => {
      reject(new Error(`Failed to start yt-dlp: ${error.message}`));
    });

    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(normalizeYtDlpError(stderr || stdout)));
        return;
      }
      try {
        const parsed = JSON.parse(stdout);
        resolve(parsed);
      } catch {
        reject(new Error("Unable to parse yt-dlp format metadata."));
      }
    });
  });
}

/**
 * Builds format list for frontend selector.
 * @param {any} info - yt-dlp JSON payload.
 * @returns {Array<{quality: string, format: string, filesize: number, codec: string}>}
 */
function buildFormats(info) {
  const deduped = new Map();
  const source = Array.isArray(info.formats) ? info.formats : [];

  for (const format of source) {
    if (!Number.isFinite(format.height) || format.height <= 0) {
      continue;
    }
    const quality = `${format.height}p`;
    const ext = String(format.ext || "unknown").toUpperCase();
    const filesize = Number(format.filesize || format.filesize_approx || 0);
    const codec = [format.vcodec, format.acodec].filter(Boolean).join(" / ") || "unknown";
    const key = `${quality}|${ext}`;
    const existing = deduped.get(key);
    if (!existing || filesize > existing.filesize) {
      deduped.set(key, { quality, format: ext, filesize, codec, height: format.height });
    }
  }

  const sorted = Array.from(deduped.values()).sort((a, b) => {
    if (b.height !== a.height) {
      return b.height - a.height;
    }
    return b.filesize - a.filesize;
  });

  const output = [
    {
      quality: "best",
      format: String(info.ext || "ORIGINAL").toUpperCase(),
      filesize: 0,
      codec: "best available"
    }
  ];

  for (const item of sorted) {
    output.push({
      quality: item.quality,
      format: item.format,
      filesize: item.filesize,
      codec: item.codec
    });
  }

  return output;
}

/**
 * Parses quality value for yt-dlp selector.
 * @param {string} quality - Quality from client.
 * @returns {number | null}
 */
function parseQualityLimit(quality) {
  if (quality === "best") {
    return null;
  }
  const match = String(quality).match(/(\d{3,4})/);
  if (!match) {
    return null;
  }
  return Number(match[1]);
}

/**
 * Builds yt-dlp format selector argument.
 * @param {string} quality - Quality selector value.
 * @returns {string}
 */
function buildFormatSelector(quality) {
  const limit = parseQualityLimit(quality);
  if (!limit) {
    return "bestvideo+bestaudio/best";
  }
  return `bestvideo[height<=${limit}]+bestaudio/best[height<=${limit}]`;
}

/**
 * Starts yt-dlp download in a child process.
 * @param {{videoId: string, quality: string, format: string, title: string}} task - Download task payload.
 * @returns {void}
 */
function startDownload(task) {
  const videoId = task.videoId;
  const safeTitle = sanitizeTitle(task.title);
  const format = String(task.format || "original").toLowerCase();
  const outputTemplate = path.join(DOWNLOADS_DIR, `${safeTitle}.%(ext)s`);
  const videoUrl = `https://youtube.com/watch?v=${videoId}`;

  const args = [
    "-f",
    buildFormatSelector(task.quality),
    "--no-playlist",
    "-o",
    outputTemplate
  ];

  if (format !== "original") {
    args.push("--merge-output-format", format);
  }
  args.push(videoUrl);

  progressMap.set(videoId, {
    percent: 0,
    status: "starting",
    error: "",
    updatedAt: Date.now()
  });
  activeDownloads += 1;

  const child = spawn("yt-dlp", args, { shell: false, windowsHide: true });
  let stderrBuffer = "";

  child.stderr.on("data", (chunk) => {
    const text = chunk.toString("utf8");
    stderrBuffer += text;
    const lines = text.split(/\r?\n/);
    for (const line of lines) {
      if (line.trim()) {
        parseProgressLine(videoId, line.trim());
      }
    }
  });

  child.on("error", (error) => {
    activeDownloads = Math.max(0, activeDownloads - 1);
    progressMap.set(videoId, {
      percent: 0,
      status: "error",
      error: `Failed to start yt-dlp: ${error.message}`,
      updatedAt: Date.now()
    });
  });

  child.on("close", (code) => {
    activeDownloads = Math.max(0, activeDownloads - 1);
    if (code === 0) {
      progressMap.set(videoId, {
        percent: 100,
        status: "completed",
        error: "",
        updatedAt: Date.now()
      });
      return;
    }
    progressMap.set(videoId, {
      percent: 0,
      status: "error",
      error: normalizeYtDlpError(stderrBuffer),
      updatedAt: Date.now()
    });
  });
}

/**
 * Handles /formats route.
 * @param {http.ServerResponse} res - HTTP response.
 * @param {string} videoId - Candidate video ID.
 * @param {string | null} corsOrigin - Allowed CORS origin.
 * @returns {Promise<void>}
 */
async function handleFormats(res, videoId, corsOrigin) {
  if (!isValidVideoId(videoId)) {
    sendJson(res, 400, { error: "Invalid videoId." }, corsOrigin);
    return;
  }

  try {
    const info = await runYtDlpDump(videoId);
    if (info.is_live) {
      sendJson(res, 400, { error: "Live streams not supported." }, corsOrigin);
      return;
    }
    const formats = buildFormats(info);
    sendJson(res, 200, { formats }, corsOrigin);
  } catch (error) {
    sendJson(res, 500, { error: error.message }, corsOrigin);
  }
}

/**
 * Handles /download route.
 * @param {http.IncomingMessage} req - HTTP request.
 * @param {http.ServerResponse} res - HTTP response.
 * @param {string | null} corsOrigin - Allowed CORS origin.
 * @returns {Promise<void>}
 */
async function handleDownload(req, res, corsOrigin) {
  if (activeDownloads >= MAX_CONCURRENT_DOWNLOADS) {
    sendJson(res, 429, { error: "Too many concurrent downloads (max 3)." }, corsOrigin);
    return;
  }

  let body;
  try {
    body = await parseJsonBody(req);
  } catch (error) {
    sendJson(res, 400, { error: error.message }, corsOrigin);
    return;
  }

  const videoId = String(body.videoId || "");
  const quality = String(body.quality || "best").toLowerCase();
  const format = String(body.format || "original").toLowerCase();
  const title = sanitizeTitle(String(body.title || "youtube_video"));
  const allowedFormats = new Set(["original", "mp4", "webm", "mkv"]);

  if (!isValidVideoId(videoId)) {
    sendJson(res, 400, { error: "Invalid videoId." }, corsOrigin);
    return;
  }
  if (!(quality === "best" || /^\d{3,4}p$/.test(quality))) {
    sendJson(res, 400, { error: "Invalid quality value." }, corsOrigin);
    return;
  }
  if (!allowedFormats.has(format)) {
    sendJson(res, 400, { error: "Invalid format value." }, corsOrigin);
    return;
  }

  startDownload({ videoId, quality, format, title });
  sendJson(res, 200, { status: "started", videoId }, corsOrigin);
}

/**
 * Handles /progress route.
 * @param {http.ServerResponse} res - HTTP response.
 * @param {string} videoId - Candidate video ID.
 * @param {string | null} corsOrigin - Allowed CORS origin.
 * @returns {void}
 */
function handleProgress(res, videoId, corsOrigin) {
  if (!isValidVideoId(videoId)) {
    sendJson(res, 400, { error: "Invalid videoId." }, corsOrigin);
    return;
  }
  const current = progressMap.get(videoId) || {
    percent: 0,
    status: "idle",
    error: "",
    updatedAt: Date.now()
  };
  sendJson(
    res,
    200,
    {
      percent: current.percent,
      status: current.status,
      error: current.error
    },
    corsOrigin
  );
}

/**
 * Handles incoming HTTP requests.
 * @param {http.IncomingMessage} req - HTTP request.
 * @param {http.ServerResponse} res - HTTP response.
 * @returns {Promise<void>}
 */
async function requestHandler(req, res) {
  const corsOrigin = getAllowedOrigin(req);
  if (corsOrigin === "") {
    sendJson(res, 403, { error: "Forbidden origin." }, null);
    return;
  }

  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": corsOrigin || "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type"
    });
    res.end();
    return;
  }

  const parsed = new URL(req.url || "/", `http://${HOST}:${PORT}`);

  if (req.method === "GET" && parsed.pathname === "/ping") {
    sendJson(res, 200, { status: "ok", version: VERSION }, corsOrigin);
    return;
  }

  if (req.method === "GET" && parsed.pathname === "/formats") {
    await handleFormats(res, String(parsed.searchParams.get("videoId") || ""), corsOrigin);
    return;
  }

  if (req.method === "POST" && parsed.pathname === "/download") {
    await handleDownload(req, res, corsOrigin);
    return;
  }

  if (req.method === "GET" && parsed.pathname === "/progress") {
    handleProgress(res, String(parsed.searchParams.get("videoId") || ""), corsOrigin);
    return;
  }

  sendJson(res, 404, { error: "Route not found." }, corsOrigin);
}

/**
 * Removes stale progress records.
 * @returns {void}
 */
function pruneProgressMap() {
  const now = Date.now();
  for (const [videoId, state] of progressMap.entries()) {
    const age = now - state.updatedAt;
    if (age > 15 * 60 * 1000 && (state.status === "completed" || state.status === "error")) {
      progressMap.delete(videoId);
    }
  }
}

setInterval(pruneProgressMap, 60 * 1000);

const server = http.createServer((req, res) => {
  void requestHandler(req, res).catch((error) => {
    sendJson(res, 500, { error: error.message || "Internal server error." }, null);
  });
});

server.listen(PORT, HOST, () => {
  console.log(`YT Vault helper v${VERSION} listening on http://${HOST}:${PORT}`);
  console.log(`Output directory: ${DOWNLOADS_DIR}`);
});

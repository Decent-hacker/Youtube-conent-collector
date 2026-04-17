/* global chrome */

/**
 * @typedef {Object} VideoContext
 * @property {string} videoId
 * @property {string} title
 */

/**
 * @typedef {Object} PanelElements
 * @property {HTMLSpanElement} titleValue
 * @property {HTMLImageElement} thumbnailImage
 * @property {HTMLButtonElement} downloadVideoButton
 * @property {HTMLButtonElement} downloadThumbnailButton
 * @property {HTMLSelectElement} qualitySelect
 * @property {HTMLSelectElement} formatSelect
 * @property {HTMLDivElement} progressBar
 * @property {HTMLSpanElement} progressLabel
 * @property {HTMLDivElement} statusText
 */

const PANEL_HOST_ID = "yt-vault-panel-host";
const VIDEO_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/;
const DEFAULT_SETTINGS = {
  defaultQuality: "best",
  defaultFormat: "original"
};

let panelHost = null;
let currentVideoId = "";
let currentTitle = "";
let panelElements = null;
let panelCssText = "";
let refreshTimer = 0;
let lastHref = location.href;

/**
 * Validates YouTube video ID format.
 * @param {string | null} videoId - Candidate video ID.
 * @returns {boolean}
 */
function isValidVideoId(videoId) {
  return Boolean(videoId && VIDEO_ID_REGEX.test(videoId));
}

/**
 * Sanitizes video title for filesystem-safe filenames.
 * @param {string} rawTitle - Title from page.
 * @returns {string}
 */
function sanitizeTitle(rawTitle) {
  const replaced = String(rawTitle || "")
    .replace(/[\/\\:*?"<>|]/g, "_")
    .replace(/\s+/g, " ")
    .trim();
  const clipped = replaced.slice(0, 200).trim();
  return clipped || "youtube_video";
}

/**
 * Extracts current page context for YouTube watch pages.
 * @returns {VideoContext | null}
 */
function getVideoContext() {
  if (!location.href.includes("watch?v=")) {
    return null;
  }

  const params = new URLSearchParams(location.search);
  const videoId = params.get("v");
  if (!isValidVideoId(videoId)) {
    return null;
  }

  const titleElement = document.querySelector(
    "h1.ytd-watch-metadata yt-formatted-string"
  );
  const metaTitle = document.querySelector('meta[name="title"]');
  const titleText = titleElement?.textContent || metaTitle?.getAttribute("content") || "youtube_video";
  return {
    videoId,
    title: sanitizeTitle(titleText)
  };
}

/**
 * Loads content.css text once and caches it.
 * @returns {Promise<string>}
 */
async function getPanelCssText() {
  if (panelCssText) {
    return panelCssText;
  }

  const cssUrl = chrome.runtime.getURL("content.css");
  const response = await fetch(cssUrl);
  if (!response.ok) {
    throw new Error("Unable to load panel styles.");
  }
  panelCssText = await response.text();
  return panelCssText;
}

/**
 * Sends a message to background script and returns a promise response.
 * @param {object} payload - Message payload.
 * @returns {Promise<any>}
 */
function sendRuntimeMessage(payload) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(payload, (response) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      resolve(response);
    });
  });
}

/**
 * Removes currently injected panel.
 * @returns {void}
 */
function removePanel() {
  if (panelHost && panelHost.isConnected) {
    panelHost.remove();
  }
  panelHost = null;
  panelElements = null;
  currentVideoId = "";
  currentTitle = "";
}

/**
 * Finds insertion point below player and above description.
 * @returns {Element | null}
 */
function getInjectionTarget() {
  return (
    document.querySelector("ytd-watch-flexy #below") ||
    document.querySelector("#below") ||
    document.querySelector("ytd-watch-metadata")
  );
}

/**
 * Creates an option element.
 * @param {string} value - Option value.
 * @param {string} label - Option label.
 * @returns {HTMLOptionElement}
 */
function createOption(value, label) {
  const option = document.createElement("option");
  option.value = value;
  option.textContent = label;
  return option;
}

/**
 * Constructs thumbnail URL using validated video ID.
 * @param {string} videoId - Valid YouTube video ID.
 * @param {boolean} fallback - Whether to use fallback thumbnail.
 * @returns {string}
 */
function buildThumbnailUrl(videoId, fallback) {
  const file = fallback ? "hqdefault.jpg" : "maxresdefault.jpg";
  return `https://i.ytimg.com/vi/${videoId}/${file}`;
}

/**
 * Sets status text in panel.
 * @param {string} text - Status message.
 * @param {"idle" | "ok" | "error"} variant - Style variant.
 * @returns {void}
 */
function setStatus(text, variant) {
  if (!panelElements) {
    return;
  }
  panelElements.statusText.textContent = text;
  panelElements.statusText.dataset.variant = variant;
}

/**
 * Updates progress bar and label.
 * @param {number} percent - Progress percentage.
 * @returns {void}
 */
function setProgress(percent) {
  if (!panelElements) {
    return;
  }
  const clamped = Math.max(0, Math.min(100, Math.floor(percent)));
  panelElements.progressBar.style.width = `${clamped}%`;
  panelElements.progressLabel.textContent = `${clamped}%`;
}

/**
 * Fetches settings from background.
 * @returns {Promise<{defaultQuality: string, defaultFormat: string}>}
 */
async function getSettings() {
  try {
    const response = await sendRuntimeMessage({ type: "GET_SETTINGS" });
    if (response?.success && response.settings) {
      return {
        defaultQuality: response.settings.defaultQuality || DEFAULT_SETTINGS.defaultQuality,
        defaultFormat: response.settings.defaultFormat || DEFAULT_SETTINGS.defaultFormat
      };
    }
  } catch (error) {
    console.warn("YT Vault: settings unavailable", error);
  }
  return { ...DEFAULT_SETTINGS };
}

/**
 * Populates quality selector from helper formats.
 * @param {string} videoId - Valid YouTube video ID.
 * @param {string} defaultQuality - Selected default quality.
 * @returns {Promise<void>}
 */
async function loadFormats(videoId, defaultQuality) {
  if (!panelElements) {
    return;
  }

  panelElements.qualitySelect.replaceChildren();
  panelElements.qualitySelect.appendChild(createOption("best", "Best (original)"));
  setStatus("Fetching formats...", "idle");

  try {
    const response = await sendRuntimeMessage({
      type: "GET_FORMATS",
      videoId
    });

    if (!response?.success) {
      throw new Error(response?.error || "Unable to fetch formats.");
    }

    const seen = new Set(["best"]);
    const formats = Array.isArray(response.formats) ? response.formats : [];
    for (const item of formats) {
      const value = String(item.quality || "").toLowerCase();
      const label = String(item.quality || "");
      if (!value || seen.has(value)) {
        continue;
      }
      seen.add(value);
      panelElements.qualitySelect.appendChild(createOption(value, label));
    }

    if (defaultQuality && seen.has(defaultQuality.toLowerCase())) {
      panelElements.qualitySelect.value = defaultQuality.toLowerCase();
    } else {
      panelElements.qualitySelect.value = "best";
    }

    setStatus("Ready", "ok");
  } catch (error) {
    console.error("YT Vault: format fetch error", error);
    setStatus(
      error.message.includes("helper")
        ? "Start the helper first (cd helper && node server.js)"
        : error.message,
      "error"
    );
  }
}

/**
 * Handles thumbnail download action.
 * @param {VideoContext} context - Current video context.
 * @returns {Promise<void>}
 */
async function handleThumbnailDownload(context) {
  setStatus("Downloading thumbnail...", "idle");
  try {
    const response = await sendRuntimeMessage({
      type: "DOWNLOAD_THUMBNAIL",
      videoId: context.videoId,
      title: context.title
    });
    if (!response?.success) {
      throw new Error(response?.error || "Thumbnail download failed.");
    }
    setStatus("Thumbnail download started", "ok");
  } catch (error) {
    setStatus(error.message, "error");
  }
}

/**
 * Handles video download action.
 * @param {VideoContext} context - Current video context.
 * @returns {Promise<void>}
 */
async function handleVideoDownload(context) {
  if (!panelElements) {
    return;
  }

  const quality = panelElements.qualitySelect.value || "best";
  const format = panelElements.formatSelect.value || "original";
  panelElements.downloadVideoButton.disabled = true;
  setProgress(0);
  setStatus("Starting download...", "idle");

  try {
    const response = await sendRuntimeMessage({
      type: "START_DOWNLOAD",
      videoId: context.videoId,
      quality,
      format,
      title: context.title
    });

    if (!response?.success) {
      throw new Error(response?.error || "Download request failed.");
    }

    setStatus("Downloading...", "idle");
  } catch (error) {
    setStatus(error.message, "error");
    panelElements.downloadVideoButton.disabled = false;
  }
}

/**
 * Requests popup open from background.
 * @returns {Promise<void>}
 */
async function openPopup() {
  try {
    await sendRuntimeMessage({ type: "OPEN_POPUP" });
  } catch {
    setStatus("Unable to open popup from page context.", "error");
  }
}

/**
 * Builds panel UI and injects it into the YouTube page.
 * @param {VideoContext} context - Current video context.
 * @returns {Promise<void>}
 */
async function injectPanel(context) {
  removePanel();
  const target = getInjectionTarget();
  if (!target) {
    return;
  }

  const host = document.createElement("div");
  host.id = PANEL_HOST_ID;
  host.setAttribute("data-video-id", context.videoId);
  target.insertBefore(host, target.firstChild);

  const shadowRoot = host.attachShadow({ mode: "closed" });
  const styleElement = document.createElement("style");
  styleElement.textContent = await getPanelCssText();
  shadowRoot.appendChild(styleElement);

  const panel = document.createElement("section");
  panel.className = "yt-vault-panel";

  const header = document.createElement("div");
  header.className = "yt-vault-header";
  const logo = document.createElement("span");
  logo.className = "yt-vault-logo";
  logo.textContent = "YT Vault";
  const settingsButton = document.createElement("button");
  settingsButton.type = "button";
  settingsButton.className = "yt-vault-gear";
  settingsButton.textContent = "\u2699";
  settingsButton.setAttribute("aria-label", "Open YT Vault settings");
  header.appendChild(logo);
  header.appendChild(settingsButton);

  const titleRow = document.createElement("div");
  titleRow.className = "yt-vault-title-row";
  const titleLabel = document.createElement("span");
  titleLabel.className = "yt-vault-title-label";
  titleLabel.textContent = "Video:";
  const titleValue = document.createElement("span");
  titleValue.className = "yt-vault-title-value";
  titleValue.textContent = context.title;
  titleValue.title = context.title;
  titleRow.appendChild(titleLabel);
  titleRow.appendChild(titleValue);

  const body = document.createElement("div");
  body.className = "yt-vault-body";
  const thumbnailImage = document.createElement("img");
  thumbnailImage.className = "yt-vault-thumb";
  thumbnailImage.alt = "YouTube thumbnail preview";
  thumbnailImage.loading = "lazy";
  thumbnailImage.src = buildThumbnailUrl(context.videoId, false);
  thumbnailImage.addEventListener("error", () => {
    if (!thumbnailImage.dataset.fallback) {
      thumbnailImage.dataset.fallback = "1";
      thumbnailImage.src = buildThumbnailUrl(context.videoId, true);
    }
  });

  const controls = document.createElement("div");
  controls.className = "yt-vault-controls";

  const qualityWrap = document.createElement("label");
  qualityWrap.className = "yt-vault-control";
  qualityWrap.textContent = "Quality";
  const qualitySelect = document.createElement("select");
  qualitySelect.className = "yt-vault-select";
  qualitySelect.appendChild(createOption("best", "Best (original)"));
  qualityWrap.appendChild(qualitySelect);

  const formatWrap = document.createElement("label");
  formatWrap.className = "yt-vault-control";
  formatWrap.textContent = "Format";
  const formatSelect = document.createElement("select");
  formatSelect.className = "yt-vault-select";
  formatSelect.appendChild(createOption("original", "Best (original)"));
  formatSelect.appendChild(createOption("mp4", "MP4"));
  formatSelect.appendChild(createOption("webm", "WebM"));
  formatSelect.appendChild(createOption("mkv", "MKV"));
  formatWrap.appendChild(formatSelect);

  const downloadThumbnailButton = document.createElement("button");
  downloadThumbnailButton.type = "button";
  downloadThumbnailButton.className = "yt-vault-btn yt-vault-btn-secondary";
  downloadThumbnailButton.textContent = "Download Thumbnail";

  const downloadVideoButton = document.createElement("button");
  downloadVideoButton.type = "button";
  downloadVideoButton.className = "yt-vault-btn yt-vault-btn-primary";
  downloadVideoButton.textContent = "Download Video";

  controls.appendChild(qualityWrap);
  controls.appendChild(formatWrap);
  controls.appendChild(downloadThumbnailButton);
  controls.appendChild(downloadVideoButton);

  body.appendChild(thumbnailImage);
  body.appendChild(controls);

  const progressSection = document.createElement("div");
  progressSection.className = "yt-vault-progress-section";
  const progressTrack = document.createElement("div");
  progressTrack.className = "yt-vault-progress-track";
  const progressBar = document.createElement("div");
  progressBar.className = "yt-vault-progress-bar";
  const progressLabel = document.createElement("span");
  progressLabel.className = "yt-vault-progress-label";
  progressLabel.textContent = "0%";
  progressTrack.appendChild(progressBar);
  progressSection.appendChild(progressTrack);
  progressSection.appendChild(progressLabel);

  const statusText = document.createElement("div");
  statusText.className = "yt-vault-status";
  statusText.dataset.variant = "idle";
  statusText.textContent = "Initializing...";

  panel.appendChild(header);
  panel.appendChild(titleRow);
  panel.appendChild(body);
  panel.appendChild(progressSection);
  panel.appendChild(statusText);
  shadowRoot.appendChild(panel);

  panelHost = host;
  currentVideoId = context.videoId;
  currentTitle = context.title;
  panelElements = {
    titleValue,
    thumbnailImage,
    downloadVideoButton,
    downloadThumbnailButton,
    qualitySelect,
    formatSelect,
    progressBar,
    progressLabel,
    statusText
  };

  settingsButton.addEventListener("click", openPopup);
  downloadThumbnailButton.addEventListener("click", () => {
    void handleThumbnailDownload(context);
  });
  downloadVideoButton.addEventListener("click", () => {
    void handleVideoDownload(context);
  });

  const settings = await getSettings();
  if (settings.defaultFormat) {
    formatSelect.value = settings.defaultFormat;
  }
  await loadFormats(context.videoId, settings.defaultQuality);
}

/**
 * Syncs panel state with current URL/video.
 * @returns {Promise<void>}
 */
async function refreshPanel() {
  const context = getVideoContext();
  if (!context) {
    removePanel();
    return;
  }

  if (!panelHost || currentVideoId !== context.videoId) {
    await injectPanel(context);
    return;
  }

  if (panelElements && currentTitle !== context.title) {
    currentTitle = context.title;
    panelElements.titleValue.textContent = context.title;
    panelElements.titleValue.title = context.title;
  }
}

/**
 * Debounced refresh scheduler.
 * @returns {void}
 */
function scheduleRefresh() {
  window.clearTimeout(refreshTimer);
  refreshTimer = window.setTimeout(() => {
    void refreshPanel();
  }, 120);
}

/**
 * Handles progress updates from background worker.
 * @param {any} message - Runtime message.
 * @returns {void}
 */
function handleBackgroundMessage(message) {
  if (!message || message.type !== "PROGRESS_UPDATE") {
    return;
  }
  if (message.videoId !== currentVideoId || !panelElements) {
    return;
  }

  setProgress(Number(message.percent || 0));
  if (message.status === "completed") {
    setStatus("Download completed", "ok");
    panelElements.downloadVideoButton.disabled = false;
    return;
  }

  if (message.status === "error") {
    setStatus(message.error || "Download failed", "error");
    panelElements.downloadVideoButton.disabled = false;
    return;
  }

  setStatus(message.status || "Downloading...", "idle");
}

/**
 * Starts URL watcher for YouTube SPA transitions.
 * @returns {void}
 */
function startUrlWatcher() {
  window.setInterval(() => {
    if (location.href !== lastHref) {
      lastHref = location.href;
      scheduleRefresh();
    }
  }, 1000);
}

/**
 * Registers page lifecycle and navigation listeners.
 * @returns {void}
 */
function registerListeners() {
  window.addEventListener("yt-navigate-finish", scheduleRefresh, true);
  window.addEventListener("yt-page-data-updated", scheduleRefresh, true);
  window.addEventListener("popstate", scheduleRefresh, true);
  document.addEventListener("visibilitychange", scheduleRefresh, true);
  chrome.runtime.onMessage.addListener((message) => {
    handleBackgroundMessage(message);
  });
}

registerListeners();
startUrlWatcher();
scheduleRefresh();

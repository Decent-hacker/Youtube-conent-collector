/* global chrome */

const HELPER_BASE_URL = "http://localhost:9863";
const VIDEO_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/;
const DEFAULT_SETTINGS = {
  downloadDirectory: "YT-Vault",
  defaultQuality: "best",
  defaultFormat: "original"
};

/** @type {Map<string, number>} */
const pollers = new Map();

/**
 * Validates video ID.
 * @param {string | undefined} videoId - Candidate video ID.
 * @returns {boolean}
 */
function isValidVideoId(videoId) {
  return Boolean(videoId && VIDEO_ID_REGEX.test(videoId));
}

/**
 * Sanitizes title for filenames.
 * @param {string} rawTitle - Raw title.
 * @returns {string}
 */
function sanitizeTitle(rawTitle) {
  const cleaned = String(rawTitle || "")
    .replace(/[\/\\:*?"<>|]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200)
    .trim();
  return cleaned || "youtube_video";
}

/**
 * Sends JSON request to helper server.
 * @param {string} path - Helper route path.
 * @param {RequestInit} [init] - Fetch options.
 * @returns {Promise<any>}
 */
async function callHelper(path, init) {
  let response;
  try {
    response = await fetch(`${HELPER_BASE_URL}${path}`, init);
  } catch {
    throw new Error("Start the helper first (cd helper && node server.js).");
  }

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const message = payload?.error || `Helper request failed (${response.status})`;
    throw new Error(message);
  }
  return payload;
}

/**
 * Sends message to a tab safely.
 * @param {number} tabId - Target tab ID.
 * @param {object} message - Message payload.
 * @returns {Promise<void>}
 */
function sendTabMessage(tabId, message) {
  return new Promise((resolve) => {
    chrome.tabs.sendMessage(tabId, message, () => {
      resolve();
    });
  });
}

/**
 * Creates a user notification.
 * @param {string} title - Notification title.
 * @param {string} message - Notification message.
 * @returns {Promise<void>}
 */
function showNotification(title, message) {
  return new Promise((resolve) => {
    chrome.notifications.create(
      `yt-vault-${Date.now()}`,
      {
        type: "basic",
        iconUrl: "icons/icon128.png",
        title,
        message
      },
      () => resolve()
    );
  });
}

/**
 * Starts progress polling and relays progress to content script.
 * @param {number} tabId - Source tab ID.
 * @param {string} videoId - Video ID for progress route.
 * @returns {void}
 */
function startProgressPolling(tabId, videoId) {
  const key = `${tabId}:${videoId}`;
  const previous = pollers.get(key);
  if (previous) {
    clearInterval(previous);
  }

  const timer = setInterval(async () => {
    try {
      const progress = await callHelper(`/progress?videoId=${encodeURIComponent(videoId)}`);
      const percent = Number(progress.percent || 0);
      const status = String(progress.status || "downloading");
      const error = String(progress.error || "");

      await sendTabMessage(tabId, {
        type: "PROGRESS_UPDATE",
        videoId,
        percent,
        status,
        error
      });

      if (status === "completed" || status === "error") {
        clearInterval(timer);
        pollers.delete(key);
        if (status === "completed") {
          await showNotification("YT Vault", "Video download completed.");
        }
      }
    } catch (error) {
      await sendTabMessage(tabId, {
        type: "PROGRESS_UPDATE",
        videoId,
        percent: 0,
        status: "error",
        error: error.message
      });
      clearInterval(timer);
      pollers.delete(key);
    }
  }, 1500);

  pollers.set(key, timer);
}

/**
 * Picks the best available thumbnail URL.
 * @param {string} videoId - Valid video ID.
 * @returns {Promise<string>}
 */
async function resolveThumbnailUrl(videoId) {
  const maxres = `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`;
  const fallback = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
  try {
    const response = await fetch(maxres, { method: "GET" });
    if (response.ok) {
      return maxres;
    }
  } catch {
    return fallback;
  }
  return fallback;
}

/**
 * Downloads thumbnail using Chrome downloads API.
 * @param {string} videoId - Valid video ID.
 * @param {string} title - Video title.
 * @returns {Promise<number>}
 */
async function downloadThumbnail(videoId, title) {
  const safeTitle = sanitizeTitle(title);
  const thumbUrl = await resolveThumbnailUrl(videoId);
  const filename = `YT-Vault/${safeTitle}_thumbnail.jpg`;

  return new Promise((resolve, reject) => {
    chrome.downloads.download(
      {
        url: thumbUrl,
        filename,
        conflictAction: "uniquify",
        saveAs: false
      },
      (downloadId) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        resolve(downloadId);
      }
    );
  });
}

/**
 * Opens extension popup.
 * @returns {Promise<void>}
 */
async function openPopup() {
  if (typeof chrome.action.openPopup !== "function") {
    throw new Error("Popup open is not supported by this Chrome version.");
  }
  await chrome.action.openPopup();
}

/**
 * Opens default downloads folder or downloads page.
 * @returns {Promise<void>}
 */
function openDownloadsFolder() {
  return new Promise((resolve) => {
    if (typeof chrome.downloads.showDefaultFolder === "function") {
      chrome.downloads.showDefaultFolder(() => resolve());
      return;
    }
    chrome.tabs.create({ url: "chrome://downloads/" }, () => resolve());
  });
}

/**
 * Returns extension settings merged with defaults.
 * @returns {Promise<object>}
 */
function readSettings() {
  return new Promise((resolve) => {
    chrome.storage.local.get(DEFAULT_SETTINGS, (items) => {
      resolve({
        downloadDirectory: items.downloadDirectory || DEFAULT_SETTINGS.downloadDirectory,
        defaultQuality: items.defaultQuality || DEFAULT_SETTINGS.defaultQuality,
        defaultFormat: items.defaultFormat || DEFAULT_SETTINGS.defaultFormat
      });
    });
  });
}

/**
 * Saves settings to extension storage.
 * @param {any} settings - Settings payload.
 * @returns {Promise<void>}
 */
function saveSettings(settings) {
  const next = {
    downloadDirectory:
      typeof settings.downloadDirectory === "string" && settings.downloadDirectory.trim()
        ? settings.downloadDirectory.trim()
        : DEFAULT_SETTINGS.downloadDirectory,
    defaultQuality:
      typeof settings.defaultQuality === "string" && settings.defaultQuality.trim()
        ? settings.defaultQuality.trim().toLowerCase()
        : DEFAULT_SETTINGS.defaultQuality,
    defaultFormat:
      typeof settings.defaultFormat === "string" && settings.defaultFormat.trim()
        ? settings.defaultFormat.trim().toLowerCase()
        : DEFAULT_SETTINGS.defaultFormat
  };

  return new Promise((resolve) => {
    chrome.storage.local.set(next, () => {
      resolve();
    });
  });
}

/**
 * Handles incoming runtime messages.
 * @param {any} message - Runtime message.
 * @param {chrome.runtime.MessageSender} sender - Message sender.
 * @returns {Promise<object>}
 */
async function handleMessage(message, sender) {
  switch (message?.type) {
    case "GET_FORMATS": {
      if (!isValidVideoId(message.videoId)) {
        throw new Error("Invalid video ID.");
      }
      const data = await callHelper(`/formats?videoId=${encodeURIComponent(message.videoId)}`);
      return { success: true, formats: data.formats || [] };
    }

    case "START_DOWNLOAD": {
      if (!isValidVideoId(message.videoId)) {
        throw new Error("Invalid video ID.");
      }
      const payload = {
        videoId: message.videoId,
        quality: String(message.quality || "best"),
        format: String(message.format || "original"),
        title: sanitizeTitle(message.title || "youtube_video")
      };
      const data = await callHelper("/download", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });

      if (sender.tab && typeof sender.tab.id === "number") {
        startProgressPolling(sender.tab.id, payload.videoId);
      }
      return { success: true, status: data.status || "started" };
    }

    case "GET_PROGRESS": {
      if (!isValidVideoId(message.videoId)) {
        throw new Error("Invalid video ID.");
      }
      const data = await callHelper(`/progress?videoId=${encodeURIComponent(message.videoId)}`);
      return { success: true, ...data };
    }

    case "DOWNLOAD_THUMBNAIL": {
      if (!isValidVideoId(message.videoId)) {
        throw new Error("Invalid video ID.");
      }
      const downloadId = await downloadThumbnail(message.videoId, message.title || "youtube_video");
      return { success: true, downloadId };
    }

    case "GET_HELPER_STATUS": {
      try {
        const data = await callHelper("/ping");
        return { success: true, running: data?.status === "ok", version: data?.version || "unknown" };
      } catch (error) {
        return { success: true, running: false, error: error.message };
      }
    }

    case "GET_SETTINGS": {
      const settings = await readSettings();
      return { success: true, settings };
    }

    case "SAVE_SETTINGS": {
      await saveSettings(message.settings || {});
      return { success: true };
    }

    case "OPEN_DOWNLOADS_FOLDER": {
      await openDownloadsFolder();
      return { success: true };
    }

    case "OPEN_POPUP": {
      await openPopup();
      return { success: true };
    }

    default:
      return { success: false, error: "Unknown message type." };
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  void handleMessage(message, sender)
    .then((response) => {
      sendResponse(response);
    })
    .catch((error) => {
      sendResponse({
        success: false,
        error: error.message || "Unexpected error."
      });
    });
  return true;
});

chrome.tabs.onRemoved.addListener((tabId) => {
  for (const [key, timer] of pollers.entries()) {
    if (key.startsWith(`${tabId}:`)) {
      clearInterval(timer);
      pollers.delete(key);
    }
  }
});

chrome.runtime.onSuspend.addListener(() => {
  for (const timer of pollers.values()) {
    clearInterval(timer);
  }
  pollers.clear();
});

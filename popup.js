/* global chrome */

const DEFAULT_SETTINGS = {
  downloadDirectory: "YT-Vault",
  defaultQuality: "best",
  defaultFormat: "original"
};

/**
 * Sends message to background and returns response.
 * @param {object} payload - Request payload.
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
 * Gets popup element references.
 * @returns {{
 * helperDot: HTMLElement,
 * helperText: HTMLElement,
 * quickStart: HTMLElement,
 * downloadDirectory: HTMLInputElement,
 * defaultQuality: HTMLSelectElement,
 * defaultFormat: HTMLSelectElement,
 * saveSettings: HTMLButtonElement,
 * openDownloadsFolder: HTMLButtonElement
 * }}
 */
function getElements() {
  return {
    helperDot: /** @type {HTMLElement} */ (document.getElementById("helperDot")),
    helperText: /** @type {HTMLElement} */ (document.getElementById("helperText")),
    quickStart: /** @type {HTMLElement} */ (document.getElementById("quickStart")),
    downloadDirectory: /** @type {HTMLInputElement} */ (document.getElementById("downloadDirectory")),
    defaultQuality: /** @type {HTMLSelectElement} */ (document.getElementById("defaultQuality")),
    defaultFormat: /** @type {HTMLSelectElement} */ (document.getElementById("defaultFormat")),
    saveSettings: /** @type {HTMLButtonElement} */ (document.getElementById("saveSettings")),
    openDownloadsFolder: /** @type {HTMLButtonElement} */ (document.getElementById("openDownloadsFolder"))
  };
}

/**
 * Applies helper running state UI.
 * @param {ReturnType<typeof getElements>} elements - Popup elements.
 * @param {boolean} running - Helper running status.
 * @returns {void}
 */
function setHelperStatus(elements, running) {
  elements.helperDot.classList.toggle("online", running);
  elements.helperDot.classList.toggle("offline", !running);
  elements.helperText.textContent = running ? "Helper Running" : "Helper Not Running";
  elements.quickStart.classList.toggle("hidden", running);
}

/**
 * Loads extension settings from background.
 * @param {ReturnType<typeof getElements>} elements - Popup elements.
 * @returns {Promise<void>}
 */
async function loadSettings(elements) {
  try {
    const response = await sendRuntimeMessage({ type: "GET_SETTINGS" });
    const settings = response?.success ? response.settings : DEFAULT_SETTINGS;
    elements.downloadDirectory.value = settings.downloadDirectory || DEFAULT_SETTINGS.downloadDirectory;
    elements.defaultQuality.value = settings.defaultQuality || DEFAULT_SETTINGS.defaultQuality;
    elements.defaultFormat.value = settings.defaultFormat || DEFAULT_SETTINGS.defaultFormat;
  } catch {
    elements.downloadDirectory.value = DEFAULT_SETTINGS.downloadDirectory;
    elements.defaultQuality.value = DEFAULT_SETTINGS.defaultQuality;
    elements.defaultFormat.value = DEFAULT_SETTINGS.defaultFormat;
  }
}

/**
 * Saves settings to extension storage.
 * @param {ReturnType<typeof getElements>} elements - Popup elements.
 * @returns {Promise<void>}
 */
async function saveSettings(elements) {
  const payload = {
    downloadDirectory: elements.downloadDirectory.value.trim() || DEFAULT_SETTINGS.downloadDirectory,
    defaultQuality: elements.defaultQuality.value || DEFAULT_SETTINGS.defaultQuality,
    defaultFormat: elements.defaultFormat.value || DEFAULT_SETTINGS.defaultFormat
  };

  await sendRuntimeMessage({
    type: "SAVE_SETTINGS",
    settings: payload
  });
}

/**
 * Checks helper status through background ping.
 * @param {ReturnType<typeof getElements>} elements - Popup elements.
 * @returns {Promise<void>}
 */
async function refreshHelperStatus(elements) {
  try {
    const response = await sendRuntimeMessage({ type: "GET_HELPER_STATUS" });
    setHelperStatus(elements, Boolean(response?.running));
  } catch {
    setHelperStatus(elements, false);
  }
}

/**
 * Attaches button handlers.
 * @param {ReturnType<typeof getElements>} elements - Popup elements.
 * @returns {void}
 */
function bindHandlers(elements) {
  elements.saveSettings.addEventListener("click", async () => {
    elements.saveSettings.disabled = true;
    elements.saveSettings.textContent = "Saving...";
    try {
      await saveSettings(elements);
      elements.saveSettings.textContent = "Saved";
    } catch {
      elements.saveSettings.textContent = "Save Failed";
    } finally {
      window.setTimeout(() => {
        elements.saveSettings.disabled = false;
        elements.saveSettings.textContent = "Save Settings";
      }, 900);
    }
  });

  elements.openDownloadsFolder.addEventListener("click", async () => {
    elements.openDownloadsFolder.disabled = true;
    try {
      await sendRuntimeMessage({ type: "OPEN_DOWNLOADS_FOLDER" });
    } catch (error) {
      console.error("YT Vault: cannot open downloads folder", error);
    } finally {
      window.setTimeout(() => {
        elements.openDownloadsFolder.disabled = false;
      }, 500);
    }
  });
}

/**
 * Initializes popup UI.
 * @returns {Promise<void>}
 */
async function initializePopup() {
  const elements = getElements();
  bindHandlers(elements);
  await loadSettings(elements);
  await refreshHelperStatus(elements);
}

document.addEventListener("DOMContentLoaded", () => {
  void initializePopup();
});

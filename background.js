const CUSTOM_SCRIPT_PREFIX = "os-trace-custom-";
const SUPPORTED_PATHS = [
  "/*Show_Integration_Detail.aspx*",
  "/*Show_Integration_Error.aspx*"
];
function isValidHost(host) {
  return typeof host === "string" &&
    host.length > 0 &&
    host.length <= 253 &&
    /^[a-z0-9.-]+$/i.test(host) &&
    !host.startsWith(".") &&
    !host.endsWith(".") &&
    !host.includes("..") &&
    host.split(".").every((part) => part.length > 0 && part.length <= 63 && !part.startsWith("-") && !part.endsWith("-"));
}

async function readCustomHosts() {
  const { customHosts = [] } = await chrome.storage.local.get("customHosts");
  if (!Array.isArray(customHosts)) return [];

  return [...new Set(customHosts
    .filter(isValidHost)
    .map((host) => host.toLowerCase()))];
}

async function syncRegisteredScripts() {
  const existing = await chrome.scripting.getRegisteredContentScripts();
  const oldIds = existing
    .filter((script) => script.id.startsWith(CUSTOM_SCRIPT_PREFIX))
    .map((script) => script.id);
  if (oldIds.length) await chrome.scripting.unregisterContentScripts({ ids: oldIds });

  const hosts = await readCustomHosts();
  let index = 0;
  for (const host of hosts) {
    const origin = `https://${host}/*`;
    const granted = await chrome.permissions.contains({ origins: [origin] });
    if (!granted) continue;

    await chrome.scripting.registerContentScripts([{
      id: `${CUSTOM_SCRIPT_PREFIX}${index++}`,
      matches: SUPPORTED_PATHS.map((path) => `https://${host}${path}`),
      js: ["content.js"],
      runAt: "document_idle",
      persistAcrossSessions: true
    }]);
  }
}

let syncQueue = Promise.resolve();

function queueSync() {
  syncQueue = syncQueue.catch(() => {}).then(syncRegisteredScripts);
  return syncQueue;
}

function safeSync() {
  queueSync().catch(() => {});
}

chrome.runtime.onInstalled.addListener(safeSync);
chrome.runtime.onStartup.addListener(safeSync);
chrome.permissions.onAdded.addListener(safeSync);
chrome.permissions.onRemoved.addListener(safeSync);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.customHosts) safeSync();
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== "syncCustomSites") return;
  queueSync()
    .then(() => sendResponse({ ok: true }))
    .catch(() => sendResponse({ ok: false, error: "Could not update the registered sites." }));
  return true;
});

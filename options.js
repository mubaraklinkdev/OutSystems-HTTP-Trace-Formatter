const form = document.getElementById("add-form");
const input = document.getElementById("site-input");
const addButton = document.getElementById("add-button");
const customList = document.getElementById("custom-sites");
const status = document.getElementById("status");

function originPattern(host) {
  return `https://${host}/*`;
}

function normalizeHost(value) {
  const trimmed = value.trim();
  if (!trimmed) throw new Error("Enter a website address first.");
  const urlText = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let url;
  try {
    url = new URL(urlText);
  } catch {
    throw new Error("Invalid website address. Enter a hostname or HTTPS URL.");
  }
  if (url.protocol !== "https:") throw new Error("For trace data security, only HTTPS websites are supported.");
  if (url.username || url.password || url.port) throw new Error("Enter the hostname only, without credentials or a port.");
  const host = url.hostname.toLowerCase();
  if (!host || host.includes("*") || host === "localhost" || !host.includes(".")) {
    throw new Error("Enter a full domain name, such as outsystems.example.com.");
  }
  return host;
}

function showStatus(message, isError = false) {
  status.textContent = message;
  status.classList.toggle("error", isError);
}

function createSiteItem(host, { granted = true } = {}) {
  const item = document.createElement("li");
  item.className = "site";

  const info = document.createElement("div");
  const hostname = document.createElement("div");
  hostname.className = "host";
  hostname.textContent = `https://${host}`;
  info.append(hostname);

  if (!granted) {
    const state = document.createElement("span");
    state.className = "site-state";
    state.textContent = "Site access is not enabled";
    info.append(state);
  }

  item.append(info);
  const button = document.createElement("button");
  button.type = "button";
  button.className = granted ? "remove" : "grant";
  button.textContent = granted ? "Remove" : "Grant access";
  button.addEventListener("click", () => granted ? removeHost(host) : grantHost(host));
  item.append(button);
  return item;
}

async function refreshLists() {
  const { customHosts = [] } = await chrome.storage.local.get({ customHosts: [] });
  customList.replaceChildren();
  for (const host of customHosts) {
    const granted = await chrome.permissions.contains({ origins: [originPattern(host)] });
    customList.append(createSiteItem(host, { granted }));
  }
  if (!customHosts.length) {
    const empty = document.createElement("li");
    empty.className = "site empty";
    empty.textContent = "No websites added yet. Add your first site to get started.";
    customList.append(empty);
  }
}

async function syncBackground() {
  const result = await chrome.runtime.sendMessage({ type: "syncCustomSites" });
  if (!result?.ok) throw new Error("The site was saved, but registrations could not be updated. Reload the extension from chrome://extensions.");
}

async function grantHost(host) {
  try {
    const granted = await chrome.permissions.request({ origins: [originPattern(host)] });
    if (!granted) {
      showStatus("Access was not granted. The site is saved but will not work until access is granted.", true);
      return;
    }
    await syncBackground();
    showStatus("Site access enabled. Reload the integration detail page.");
    await refreshLists();
  } catch (error) {
    showStatus(error instanceof Error ? error.message : String(error), true);
  }
}

async function removeHost(host) {
  const { customHosts = [] } = await chrome.storage.local.get({ customHosts: [] });
  await chrome.storage.local.set({ customHosts: customHosts.filter((item) => item !== host) });
  await chrome.permissions.remove({ origins: [originPattern(host)] });
  try {
    await syncBackground();
    showStatus("Site removed and its permission revoked.");
  } catch (error) {
    showStatus(error instanceof Error ? error.message : String(error), true);
  }
  await refreshLists();
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  addButton.disabled = true;
  showStatus("");
  try {
    const host = normalizeHost(input.value);
    const { customHosts = [] } = await chrome.storage.local.get({ customHosts: [] });
    if (customHosts.includes(host)) {
      await syncBackground();
      input.value = "";
      await refreshLists();
      showStatus("This site is already added. Its page registrations were refreshed; reload the integration or error page.");
      return;
    }

    const granted = await chrome.permissions.request({ origins: [originPattern(host)] });
    if (!granted) throw new Error("Site access was not granted, so the site was not added.");

    await chrome.storage.local.set({ customHosts: [...customHosts, host] });
    await syncBackground();
    input.value = "";
    await refreshLists();
    showStatus("Site added. Reload the open integration detail or error page.");
  } catch (error) {
    showStatus(error instanceof Error ? error.message : String(error), true);
  } finally {
    addButton.disabled = false;
  }
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.customHosts) refreshLists();
});

refreshLists();

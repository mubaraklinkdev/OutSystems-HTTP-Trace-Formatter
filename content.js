(() => {
  const BUTTON_ID = "os-trace-format-button";
  const HOST_ID = "os-trace-format-host";

  function findDownloadButton() {
    const candidates = document.querySelectorAll("button, a, input[type='button'], input[type='submit']");
    return [...candidates].find((element) => {
      const label = [element.innerText, element.value, element.getAttribute("aria-label"), element.title]
        .filter(Boolean).join(" ").replace(/\s+/g, " ").trim().toLowerCase();
      return label.includes("download http trace");
    });
  }

  async function fetchFullTrace() {
    const submitter = findDownloadButton();
    const form = submitter?.form || submitter?.closest("form");
    if (!submitter || !form) throw new Error("Couldn't find Service Center's Download HTTP Trace form.");

    const method = (form.method || "GET").toUpperCase();
    const url = new URL(form.action || location.href, location.href);
    let body;
    const headers = { Accept: "text/plain, text/*, application/octet-stream, */*" };

    if (method === "GET") {
      const params = new URLSearchParams(new FormData(form));
      if (submitter.name) params.set(submitter.name, submitter.value);
      for (const [key, value] of params) url.searchParams.set(key, value);
    } else {
      let formData;
      try {
        formData = new FormData(form, submitter);
      } catch {
        formData = new FormData(form);
      }
      if (submitter.name && !formData.has(submitter.name)) formData.append(submitter.name, submitter.value);

      const enctype = (form.enctype || "application/x-www-form-urlencoded").toLowerCase();
      if (enctype.includes("application/x-www-form-urlencoded")) {
        body = new URLSearchParams();
        for (const [key, value] of formData.entries()) {
          if (!(value instanceof File)) body.append(key, value);
        }
        headers["Content-Type"] = "application/x-www-form-urlencoded;charset=UTF-8";
      } else {
        body = formData;
      }
    }

    const response = await fetch(url, {
      method,
      body: method === "GET" ? undefined : body,
      credentials: "same-origin",
      redirect: "follow",
      cache: "no-store",
      headers
    });
    const raw = (await response.text()).replace(/\r/g, "").trim();

    if (!response.ok) throw new Error(`Service Center returned HTTP ${response.status}.`);
    if (!raw || !/^\s*(GET|POST|PUT|DELETE|PATCH|OPTIONS|HEAD)\s+\S+\s+HTTP\//im.test(raw)) {
      throw new Error("The form response wasn't an HTTP Trace text file. The Service Center response may have changed or the session may have expired.");
    }
    return raw;
  }

  function parseTraceRequest(raw) {
    const lines = raw.replace(/\r/g, "").split("\n");
    const requestIndex = lines.findIndex((line) => /^(GET|POST|PUT|DELETE|PATCH|OPTIONS|HEAD)\s+\S+\s+HTTP\/\S+/i.test(line.trim()));
    if (requestIndex < 0) return null;

    const requestLine = lines[requestIndex].trim();
    const match = requestLine.match(/^(GET|POST|PUT|DELETE|PATCH|OPTIONS|HEAD)\s+(\S+)\s+HTTP\/\S+/i);
    if (!match) return null;

    const separatorIndex = lines.findIndex((line, index) => index > requestIndex && (!line.trim() || !/^[A-Za-z0-9!#$%&'*+.^_|~-]+\s*:/.test(line)));
    if (separatorIndex < 0) return null;

    const headers = [];
    for (const line of lines.slice(requestIndex + 1, separatorIndex)) {
      const colonAt = line.indexOf(":");
      if (colonAt <= 0) continue;
      const name = line.slice(0, colonAt).trim();
      const value = line.slice(colonAt + 1).trim();
      if (name) headers.push([name, value]);
    }

    const bodyStart = lines[separatorIndex].trim() ? separatorIndex : separatorIndex + 1; const responseIndex = lines.findIndex((line, index) => index >= bodyStart && /^HTTP\/\S+\s+\d{3}\b/i.test(line.trim()));
    const bodyLines = lines.slice(bodyStart, responseIndex < 0 ? lines.length : responseIndex);
    const body = bodyLines.join("\n").replace(/\n+$/, "");

    const hostHeader = headers.find(([name]) => /^host$/i.test(name))?.[1];
    let url = match[2];
    if (!/^https?:\/\//i.test(url)) {
      try { url = new URL(url, `https://${hostHeader || location.host}`).href; }
      catch { return null; }
    }

    return { method: match[1].toUpperCase(), url, headers, body };
  }

  function shellQuote(value) {
    return `'${String(value).replace(/'/g, `'"'"'`)}'`;
  }

  function makeCurlCommand(raw) {
    const request = parseTraceRequest(raw);
    if (!request) return "";

    const parts = ["curl", "--location", "--request", shellQuote(request.method), "--url", shellQuote(request.url)];
    for (const [name, value] of request.headers) {
      // cURL computes these from the URL and payload; copying trace values can make the command fail.
      if (/^(content-length|transfer-encoding|connection|host|user-agent|accept-encoding|provider-method|x-request-id|api-version-info|x-dynatrace|traceparent|tracestate)$/i.test(name)) continue;
      parts.push("--header", shellQuote(`${name}: ${value}`));
    }
    if (request.body) parts.push("--data-raw", shellQuote(request.body));
    return parts.join(" ");
  }

  function escapeHTML(value) {
    return value.replace(/[&<>"']/g, (character) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[character]);
  }

  function formatRows(raw) {
    const rows = [];
    const add = (key, value, code = false) => rows.push({ key, value, code });
    const lines = raw.split("\n");
    let section = "request";

    for (let index = 0; index < lines.length; index++) {
      const sourceLine = lines[index];
      const line = sourceLine.trim();
      if (!line) continue;

      const request = line.match(/^(GET|POST|PUT|DELETE|PATCH|OPTIONS|HEAD)\s+(\S+)\s+HTTP\//i);
      if (request) {
        section = "request";
        let url = request[2];
        try { url = decodeURIComponent(url); } catch { /* Keep the original URL. */ }
        add("Method", request[1].toUpperCase());
        add("URL", url);
        continue;
      }

      if (/^HTTP\/\S+\s+\d{3}\b/.test(line)) {
        section = "response";
        add("Response Status", line.slice(line.indexOf(" ") + 1));
        continue;
      }

      if (line.startsWith("{") || line.startsWith("[")) {
        const block = readJsonBlock(lines, index);
        if (block) {
          const label = section === "request" ? "Request Body" : "JSON Body";
          try {
            add(label, JSON.stringify(JSON.parse(block.text), null, 2), true);
          } catch {
            add(section === "request" ? "Request Body (Raw)" : "Body (Raw)", block.text, true);
          }
          index = block.endIndex;
          continue;
        }
        try {
          add("JSON Body", JSON.stringify(JSON.parse(line), null, 2), true);
        } catch {
          add("Body (Raw)", line);
        }
        continue;
      }

      const colonAt = line.indexOf(":");
      if (colonAt > 0 && !/[{}]/.test(line)) {
        add(line.slice(0, colonAt).trim(), line.slice(colonAt + 1).trim());
      } else {
        add("Info", line);
      }
    }
    return rows;
  }

  function readJsonBlock(lines, startIndex) {
    let text = "";
    let depth = 0;
    let started = false;
    let inString = false;
    let escaped = false;

    for (let lineIndex = startIndex; lineIndex < lines.length; lineIndex++) {
      const sourceLine = lines[lineIndex];
      if (lineIndex > startIndex) text += "\n";
      text += sourceLine;

      for (const character of sourceLine) {
        if (!started) {
          if (/\s/.test(character)) continue;
          if (character !== "{" && character !== "[") return null;
          started = true;
        }

        if (inString) {
          if (escaped) escaped = false;
          else if (character === "\\") escaped = true;
          else if (character === '"') inString = false;
          continue;
        }

        if (character === '"') inString = true;
        else if (character === "{" || character === "[") depth++;
        else if (character === "}" || character === "]") {
          depth--;
          if (depth === 0) return { text: text.trim(), endIndex: lineIndex };
        }
      }
    }
    return null;
  }

  function appendHighlightedJson(parent, text) {
    const tokenPattern = /"(?:\\.|[^"\\])*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|\b(?:true|false|null)\b/g;
    let lastIndex = 0;

    for (const match of text.matchAll(tokenPattern)) {
      const token = match[0];
      const start = match.index;
      if (start > lastIndex) parent.append(document.createTextNode(text.slice(lastIndex, start)));

      const span = document.createElement("span");
      const isKey = token.startsWith('"') && /^\s*:/.test(text.slice(start + token.length));
      span.className = isKey
        ? "json-key"
        : token.startsWith('"')
          ? "json-string"
          : /^(true|false|null)$/.test(token)
            ? "json-literal"
            : "json-number";
      span.textContent = token;
      parent.append(span);
      lastIndex = start + token.length;
    }

    if (lastIndex < text.length) parent.append(document.createTextNode(text.slice(lastIndex)));
  }

  function makeCopyIcon(isCheck = false) {
    const namespace = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(namespace, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.8");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");

    if (isCheck) {
      const check = document.createElementNS(namespace, "path");
      check.setAttribute("d", "m5 12 4 4L19 6");
      svg.append(check);
      return svg;
    }

    const front = document.createElementNS(namespace, "rect");
    front.setAttribute("x", "8");
    front.setAttribute("y", "8");
    front.setAttribute("width", "12");
    front.setAttribute("height", "13");
    front.setAttribute("rx", "2");

    const back = document.createElementNS(namespace, "path");
    back.setAttribute("d", "M16 8V5.5A1.5 1.5 0 0 0 14.5 4h-9A1.5 1.5 0 0 0 4 5.5v9A1.5 1.5 0 0 0 5.5 16H8");
    svg.append(back, front);
    return svg;
  }

  function makeRowCopyButton(value) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "value-copy";
    button.title = "Copy this value";
    button.setAttribute("aria-label", "Copy this value");
    button.append(makeCopyIcon());
    button.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(value);
        button.classList.add("copied");
        button.title = "Copied";
        button.setAttribute("aria-label", "Copied");
        button.replaceChildren(makeCopyIcon(true));
        window.setTimeout(() => {
          if (!button.isConnected) return;
          button.classList.remove("copied");
          button.title = "Copy this value";
          button.setAttribute("aria-label", "Copy this value");
          button.replaceChildren(makeCopyIcon());
        }, 1100);
      } catch {
        button.title = "Copy unavailable";
        button.setAttribute("aria-label", "Copy unavailable");
      }
    });
    return button;
  }

  function makeButton() {
    if (document.getElementById(BUTTON_ID)) return;

    const button = document.createElement("button");
    button.id = BUTTON_ID;
    button.type = "button";
    button.textContent = "Download + Format";
    button.style.cssText = "margin-left:8px;padding:8px 12px;border:1px solid #0284c7;border-radius:5px;background:#075985;color:#fff;font:600 13px Arial,sans-serif;cursor:pointer";
    button.addEventListener("mouseenter", () => { button.style.background = "#0369a1"; });
    button.addEventListener("mouseleave", () => { button.style.background = "#075985"; });
    button.addEventListener("click", async () => {
      button.disabled = true;
      button.textContent = "Loading trace…";
      try {
        showFormattedTrace(await fetchFullTrace());
      } catch (error) {
        showFormattedTrace("", error instanceof Error ? error.message : String(error));
      } finally {
        button.disabled = false;
        button.textContent = "Download + Format";
      }
    });

    const downloadButton = findDownloadButton();
    if (downloadButton?.parentElement) {
      downloadButton.insertAdjacentElement("afterend", button);
    } else {
      button.classList.add("os-trace-format-floating");
      document.body.append(button);
    }
  }

  function showFormattedTrace(raw, errorMessage = "") {
    let host = document.getElementById(HOST_ID);
    if (!host) {
      host = document.createElement("div");
      host.id = HOST_ID;
      document.body.append(host);
    }

    const shadow = host.shadowRoot || host.attachShadow({ mode: "open" });
    const rows = formatRows(raw);
    const hasTrace = raw.trim().length > 0 && rows.length > 0 && !errorMessage;
    shadow.innerHTML = `
      <style>
        :host { all: initial; color-scheme: light; font-family: Arial,sans-serif; }
        * { box-sizing: border-box; }
        #shade { position: fixed; inset: 0; z-index: 2147483647; background: rgba(15,23,42,.42); backdrop-filter: blur(2px); display: grid; place-items: center; padding: 12px; font: 15px/1.55 Arial,sans-serif; color: #1e293b; }
        #panel { width: min(1680px, 98vw); height: min(96vh, 1100px); display: flex; flex-direction: column; background: #fff; border: 1px solid #d8e2ef; border-radius: 16px; box-shadow: 0 24px 72px rgba(15,23,42,.24); overflow: hidden; }
        header { flex: none; display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 17px 22px; background: linear-gradient(120deg,#f8fbff,#eaf4ff); border-bottom: 1px solid #dbeafe; }
        h2 { margin: 0; font: 700 21px Arial,sans-serif; color: #12345a; letter-spacing: .1px; }
        .actions { display: flex; gap: 9px; }
        button { cursor: pointer; border: 1px solid #cbd5e1; border-radius: 8px; color: #334155; background: #fff; padding: 9px 15px; font: 600 14px Arial,sans-serif; transition: background .15s ease, transform .15s ease; }
        button:hover { background: #f1f7ff; transform: translateY(-1px); }
        #copy { border-color: #0e7490; background: #0e7490; color: #fff; }
        #copy:hover { background: #0c647a; }
        #content { flex: 1; min-height: 0; overflow: auto; padding: 18px 20px 22px; background: #f8fafc; }
        #message { padding: 13px 15px; background: #fff7ed; color: #9a3412; border: 1px solid #fed7aa; border-radius: 8px; margin-bottom: 12px; }
        table { border-collapse: separate; border-spacing: 0; width: 100%; color: #1e293b; font: 14px/1.6 Arial,sans-serif; background: #fff; border: 1px solid #dbe4ef; border-radius: 10px; overflow: hidden; }
        th, td { padding: 12px 15px; border-bottom: 1px solid #e5eaf1; text-align: left; vertical-align: top; }
        th { width: 230px; min-width: 180px; color: #17456f; background: #edf5ff; position: sticky; top: 0; font-weight: 700; }
        td { white-space: pre-wrap; overflow-wrap: anywhere; background: #fff; }
        .value-wrap { display: grid; grid-template-columns: minmax(0, 1fr) 30px; align-items: start; gap: 10px; width: 100%; min-width: 0; direction: ltr; }
        .value-text, .value-wrap pre { grid-column: 1; grid-row: 1; min-width: 0; text-align: left; }
        .value-copy { grid-column: 2; grid-row: 1; justify-self: end; align-self: start; display: inline-grid; place-items: center; width: 30px; height: 30px; padding: 0; border: 1px solid #cbd5e1; border-radius: 7px; color: #2563eb; background: #f8fbff; box-shadow: none; transform: none; }
        .value-copy:hover { color: #0e7490; background: #e0f2fe; border-color: #7dd3fc; transform: none; }
        .value-copy.copied { color: #047857; background: #d1fae5; border-color: #6ee7b7; }
        .value-copy svg { display: block; width: 16px; height: 16px; }
        .value-copy:focus-visible { outline: 2px solid #38bdf8; outline-offset: 2px; }
        tr:hover td { background: #f7fbff; }
        tr:last-child th, tr:last-child td { border-bottom: 0; }
        pre { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; color: #172b46; font: 13px/1.65 Consolas,monospace; }
        .json-key { color: #087f8c; font-weight: 700; }
        .json-string { color: #c0267a; }
        .json-number { color: #b45309; font-weight: 600; }
        .json-literal { color: #6d28d9; font-weight: 700; }
        #empty { white-space: pre-wrap; color: #9f2d20; background: #fff7f6; border: 1px solid #fecaca; border-radius: 8px; padding: 14px 16px; }
        #os-trace-format-button { margin-left: 8px; background: #075985; color: white; border: 1px solid #0284c7; border-radius: 5px; padding: 8px 12px; font: 600 13px Arial,sans-serif; cursor: pointer; }
        #os-trace-format-button:hover { background: #0369a1; }
        #os-trace-format-button.os-trace-format-floating { position: fixed; right: 20px; bottom: 20px; z-index: 2147483000; }
        @media (max-width: 700px) { #panel { width: 100%; height: 98vh; border-radius: 10px; } header { padding: 13px 14px; } h2 { font-size: 18px; } #content { padding: 10px; } th, td { padding: 9px 10px; } th { width: 140px; min-width: 120px; } }
      </style>
      <button id="os-trace-format-button" type="button" style="display:none"></button>
      <div id="shade" role="dialog" aria-modal="true" aria-label="Formatted HTTP Trace">
        <section id="panel">
          <header><h2>Formatted HTTP Trace</h2><div class="actions"><button id="copy-curl" title="The command may contain API keys or tokens from the trace">Copy cURL</button><button id="copy">Copy</button><button id="close">Close</button></div></header>
      <div id="content"></div>
        </section>
      </div>`;

    const content = shadow.getElementById("content");
    if (!hasTrace) {
      const message = document.createElement("div");
      message.id = "empty";
      message.textContent = errorMessage || "The HTTP Trace file was empty.";
      content.append(message);
    } else {
      const table = document.createElement("table");
      const body = document.createElement("tbody");
      for (const row of rows) {
        const tr = document.createElement("tr");
        const th = document.createElement("th");
        const td = document.createElement("td");
        const valueWrap = document.createElement("div");
        valueWrap.className = "value-wrap";
        th.textContent = row.key;
        if (row.code) {
          const pre = document.createElement("pre");
          appendHighlightedJson(pre, row.value);
          valueWrap.append(pre);
        } else {
          const valueText = document.createElement("span");
          valueText.className = "value-text";
          valueText.textContent = row.value;
          valueWrap.append(valueText);
        }
        valueWrap.append(makeRowCopyButton(row.value));
        td.append(valueWrap);
        tr.append(th, td);
        body.append(tr);
      }
      table.append(body);
      content.append(table);
    }

    shadow.getElementById("close").addEventListener("click", () => host.remove());
    shadow.getElementById("shade").addEventListener("click", (event) => {
      if (event.target.id === "shade") host.remove();
    });
    const copyButton = shadow.getElementById("copy");
    copyButton.addEventListener("click", async () => {
      const plain = rows.map((row) => `${row.key}\t${row.value}`).join("\n\n");
      try {
        await navigator.clipboard.writeText(plain);
        copyButton.textContent = "Copied";
      } catch {
        copyButton.textContent = "Copy unavailable";
      }
    });

    const curlButton = shadow.getElementById("copy-curl");
    const curlCommand = hasTrace ? makeCurlCommand(raw) : "";
    curlButton.disabled = !curlCommand;
    curlButton.addEventListener("click", async () => {
      if (!curlCommand) return;
      try {
        await navigator.clipboard.writeText(curlCommand);
        curlButton.textContent = "cURL copied";
        window.setTimeout(() => {
          if (curlButton.isConnected) curlButton.textContent = "Copy cURL";
        }, 1500);
      } catch {
        curlButton.textContent = "Copy unavailable";
      }
    });
  }

  function install() {
    const path = location.pathname.toLowerCase();
    if (path.includes("show_integration_detail.aspx") || path.includes("show_integration_error.aspx")) {
      makeButton();
    }
  }

  install();
  new MutationObserver(install).observe(document.documentElement, { childList: true, subtree: true });
})();

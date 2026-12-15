# OutSystems HTTP Trace Formatter

## What it does

A Browser (Chrome/Edge) extension that downloads the complete HTTP Trace from an OutSystems Service Center integration detail or error page, formats the request and response, and shows them in a readable popup. Use **Download + Format** to do it in one click.

## Quick tour

The added button sits next to OutSystems' original download button.

![Integration detail page showing the Download + Format button](docs/screenshots/integration-button.png)

The popup shows the formatted request and response, JSON colors, and copy buttons.

![Formatted HTTP Trace popup](docs/screenshots/formatted-popup.png)

---

> **Privacy:** The extension runs locally in Broswer. It does not collect or upload HTTP Trace data. It only reads and formats the trace in the current Service Center tab when you click **Download + Format**. Your configured website domains are saved locally in Broswer.

## Features

- Works on OutSystems Service Center integration detail and integration error pages.
- Retrieves the complete trace using the page's **Download HTTP Trace** action, including content that is truncated in the page view.
- Presents request and response details in a readable, scrollable view.
- Highlights JSON keys and values and formats JSON bodies.
- Copies requests as cURL for import into Postman or Apidog. The parser separates the request body when a trace omits a blank line after headers and excludes gateway tracing headers. cURL may contain API keys or tokens from the trace; review it before sharing.
- Starts with an empty website list. You choose which HTTPS hosts can use the extension.

## Install in Broswer (unpacked)

This project is distributed as source code and is not currently installed from the Broswer Web Store.

1. On GitHub, select **Code → Download ZIP**, then extract the downloaded archive. Alternatively, clone this repository.

   ![Chrome extensions page showing Developer mode and Load unpacked](docs/screenshots/installation-steps.png)

   This screenshot shows the first installation step: enable **Developer mode**, then select **Load unpacked** to install the extracted extension folder.

2. Open `chrome://extensions` in Google Chrome.
3. Turn on **Developer mode**.
4. Select **Load unpacked** and choose the extracted **OutSystems-Trace-Formatter** folder (the folder containing `manifest.json`).
5. Open the extension's **Details → Extension options** page.

   ![Broswer extension details and website options page showing how to add a website domain](docs/screenshots/extension-setup.png)

   The screenshot shows how to open **Extension options** and add the website's HTTPS domain. Reload the open Service Center page after adding it.

6. Add the HTTPS base address of your Service Center website, for example `https://dev.example.com`, and grant Chrome the requested site access.
7. Reload any already-open Service Center tab.

Broswer may show an extension access prompt when you add a website. Review the host carefully and allow access only if it is an approved company environment.

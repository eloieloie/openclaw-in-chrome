# OpenClaw in Chrome

A Chrome side panel extension (Manifest V3) for chatting with an [OpenClaw](https://github.com/openclaw/openclaw) gateway and letting it read and control the active browser tab.

![Screenshot](store-assets/screenshot-1280x800.png)

## Features

- Chat with any agent exposed by your OpenClaw gateway (OpenAI-compatible `/v1/chat/completions` endpoint).
- Multiple saved chat sessions.
- Agent picker (loaded from `/v1/models`) and optional per-chat model override.
- Optional "Read & control active tab" mode: the page's text, selection and interactive elements are sent as context, and the agent can `click`, `type` and `navigate`.

## Requirements

- Chrome 114 or later (side panel API).
- A running OpenClaw gateway with its HTTP chat completions endpoint enabled.

## Install (unpacked)

1. Clone this repository.
2. Open `chrome://extensions` and enable **Developer mode**.
3. Click **Load unpacked** and select the repository folder.
4. Click the extension icon to open the side panel.

## Setup

1. Open the settings (gear icon) in the side panel.
2. Enter the gateway endpoint, e.g. `https://your-host:18789/v1/chat/completions`.
3. Enter the gateway token (sent as a `Bearer` token), then click **Save** and grant access to the gateway address when prompted.
4. Pick an agent, or click **Reload** to fetch the list from the gateway.

## Page access

Tick **Read & control active tab** to allow the agent to see and act on the current page. Chrome will ask for host permission the first time. Chrome-internal pages and the Chrome Web Store cannot be accessed by extensions.

## Privacy

The gateway URL, token, and chat history are stored locally with `chrome.storage.local`. Page content is only sent to your configured gateway, and only when page access is enabled.

## Files

| File | Purpose |
| --- | --- |
| `manifest.json` | Extension manifest |
| `background.js` | Service worker: reads page context and executes page actions |
| `sidepanel.html` / `.css` / `.js` | Side panel UI and chat logic |
| `icons/`, `store-assets/` | Icons and store screenshots |

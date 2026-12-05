const chatLog = document.getElementById("chat-log");
const promptForm = document.getElementById("prompt-form");
const promptInput = document.getElementById("prompt-input");
const includePageCheckbox = document.getElementById("include-page");
const settingsPanel = document.getElementById("settings-panel");
const gatewayUrlInput = document.getElementById("gateway-url");
const gatewayTokenInput = document.getElementById("gateway-token");
const sessionSelect = document.getElementById("session-select");
const agentSelect = document.getElementById("agent-select");
const modelInput = document.getElementById("model-input");
const statusLine = document.getElementById("status-line");

const MAX_STEPS = 5;
const DEFAULT_AGENT = "openclaw/default";
const DEFAULT_URL = "https://127.0.0.1:18789/v1/chat/completions";
const PAGE_ACCESS = { origins: ["<all_urls>"] };

// Both requests must run directly inside a click handler to count as a user gesture.
function requestGatewayAccess() {
  try {
    const { protocol, hostname } = new URL(gatewayUrlInput.value.trim());
    return chrome.permissions.request({ origins: [`${protocol}//${hostname}/*`] });
  } catch {
    return Promise.resolve(false);
  }
}

// sessions: [{ id, title, createdAt, log: [{ role, text }] }]
let sessions = [];
let activeId = null;
let lastReplyModel = "";
let busy = false;

const activeSession = () => sessions.find((s) => s.id === activeId);
const persist = () => chrome.storage.local.set({ sessions, activeId });

async function init() {
  const saved = await chrome.storage.local.get([
    "gatewayUrl", "gatewayToken", "agent", "modelOverride", "sessions", "activeId"
  ]);
  gatewayUrlInput.value = saved.gatewayUrl || DEFAULT_URL;
  gatewayTokenInput.value = saved.gatewayToken || "";
  modelInput.value = saved.modelOverride || "";
  includePageCheckbox.checked = await chrome.permissions.contains(PAGE_ACCESS);
  setAgentOptions([saved.agent || DEFAULT_AGENT], saved.agent || DEFAULT_AGENT);

  sessions = saved.sessions || [];
  activeId = saved.activeId;
  if (!activeSession()) newSession();
  renderSessions();
  renderLog();
  updateStatus();
  loadAgents();
}

function newSession() {
  const id = crypto.randomUUID().slice(0, 8);
  sessions.unshift({ id, title: "New chat", createdAt: Date.now(), log: [] });
  activeId = id;
  persist();
}

function renderSessions() {
  sessionSelect.replaceChildren(
    ...sessions.map((s) => {
      const opt = new Option(`${s.title} (${s.id})`, s.id);
      opt.selected = s.id === activeId;
      return opt;
    })
  );
}

function renderLog() {
  chatLog.replaceChildren();
  for (const m of activeSession().log) appendMessage(m.role, m.text, false);
}

function updateStatus() {
  const model = modelInput.value.trim() || "agent default";
  const parts = [
    `Agent: ${agentSelect.value}`,
    `Model: ${model}`,
    `Session: conv:${activeId}`
  ];
  if (lastReplyModel) parts.push(`Last reply from: ${lastReplyModel}`);
  statusLine.textContent = parts.join(" | ");
  statusLine.title = statusLine.textContent;
}

function setAgentOptions(ids, selected) {
  agentSelect.replaceChildren(
    ...ids.map((id) => {
      const opt = new Option(id, id);
      opt.selected = id === selected;
      return opt;
    })
  );
}

// /v1/models lists the agent targets (openclaw, openclaw/default, openclaw/<agentId>)
async function loadAgents() {
  const url = gatewayUrlInput.value.trim().replace(/\/chat\/completions\/?$/, "/models");
  const token = gatewayTokenInput.value.trim();
  try {
    const resp = await fetch(url, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = await resp.json();
    const ids = (data.data || []).map((m) => m.id);
    if (!ids.length) return;
    const current = agentSelect.value;
    setAgentOptions(ids, ids.includes(current) ? current : ids[0]);
    chrome.storage.local.set({ agent: agentSelect.value });
    updateStatus();
  } catch (err) {
    appendMessage("system", `Could not load agents: ${err.message}`, false);
  }
}

document.getElementById("toggle-settings").addEventListener("click", () => {
  settingsPanel.classList.toggle("hidden");
});

document.getElementById("save-settings").addEventListener("click", async () => {
  const granted = await requestGatewayAccess();
  chrome.storage.local.set({
    gatewayUrl: gatewayUrlInput.value.trim(),
    gatewayToken: gatewayTokenInput.value.trim()
  });
  settingsPanel.classList.add("hidden");
  appendMessage(
    "system",
    granted ? "Settings saved." : "Settings saved, but access to the gateway address was not granted, so requests will fail.",
    false
  );
  if (granted) loadAgents();
});

includePageCheckbox.addEventListener("change", async () => {
  if (!includePageCheckbox.checked) return;
  const granted = await chrome.permissions.request(PAGE_ACCESS);
  if (!granted) {
    includePageCheckbox.checked = false;
    appendMessage("system", "Page access was not granted, so the assistant cannot read or control tabs.", false);
  }
});

document.getElementById("refresh-agents").addEventListener("click", loadAgents);

agentSelect.addEventListener("change", () => {
  chrome.storage.local.set({ agent: agentSelect.value });
  updateStatus();
});

modelInput.addEventListener("input", () => {
  chrome.storage.local.set({ modelOverride: modelInput.value.trim() });
  updateStatus();
});

sessionSelect.addEventListener("change", () => {
  if (busy) {
    sessionSelect.value = activeId;
    return;
  }
  activeId = sessionSelect.value;
  lastReplyModel = "";
  persist();
  renderLog();
  updateStatus();
});

document.getElementById("new-chat").addEventListener("click", () => {
  if (busy) return;
  newSession();
  lastReplyModel = "";
  renderSessions();
  renderLog();
  updateStatus();
  promptInput.focus();
});

document.getElementById("delete-chat").addEventListener("click", () => {
  if (busy) return;
  sessions = sessions.filter((s) => s.id !== activeId);
  if (!sessions.length) newSession();
  activeId = sessions[0].id;
  lastReplyModel = "";
  persist();
  renderSessions();
  renderLog();
  updateStatus();
});

// Enter submits, Shift+Enter inserts a newline
promptInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    promptForm.requestSubmit();
  }
});

promptForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const userText = promptInput.value.trim();
  if (!userText || busy) return;

  promptInput.value = "";
  const session = activeSession();
  if (!session.log.length) {
    session.title = userText.slice(0, 40);
    renderSessions();
  }
  appendMessage("user", userText);

  busy = true;
  try {
    await runAgentTurn(userText + (await getPageContextBlock()));
  } finally {
    busy = false;
  }
});

const SYSTEM_PROMPT = `You are OpenClaw running inside a Chrome Side Panel.
When the user asks you to interact with the current webpage, you can execute one browser action at a time by responding ONLY with a JSON block in this exact format:
\`\`\`json
{"action": {"type": "click" | "type" | "navigate", "targetId": "oc-0", "value": "text or url"}}
\`\`\`
For "navigate", put the URL in "value". Otherwise, respond normally in helpful markdown/text.`;

async function getPageContextBlock() {
  if (!includePageCheckbox.checked) return "";
  const ctx = await chrome.runtime.sendMessage({ type: "GET_PAGE_CONTEXT" });
  if (!ctx || ctx.error) {
    const reason = ctx?.error || "no response from the extension background";
    appendMessage("system", `Page not readable: ${reason}`, false);
    return `\n\n[ACTIVE TAB CONTEXT UNAVAILABLE]\nThe extension could not read the active tab: ${reason}\nDo not guess about the page. Tell the user the page cannot be read and ask them to switch to a normal http(s) tab.`;
  }
  return `\n\n[ACTIVE TAB CONTEXT]\nURL: ${ctx.url}\nTitle: ${ctx.title}\nSelected Text: ${ctx.selection || "None"}\nInteractive Elements: ${JSON.stringify(ctx.interactives)}\nPage Text Snippet:\n${ctx.text}`;
}

// The gateway keeps history per `user` key, so only the newest message is sent.
async function runAgentTurn(content, stepCount = 0) {
  if (stepCount > MAX_STEPS) {
    appendMessage("system", `Stopped after ${MAX_STEPS} consecutive browser actions.`, false);
    return;
  }

  const thinkingEl = appendMessage("system", "Thinking...", false);

  try {
    const token = gatewayTokenInput.value.trim();
    const modelOverride = modelInput.value.trim();
    const resp = await fetch(gatewayUrlInput.value.trim(), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(modelOverride ? { "x-openclaw-model": modelOverride } : {})
      },
      body: JSON.stringify({
        model: agentSelect.value,
        user: `conv:${activeId}`,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content }
        ]
      })
    });

    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      throw new Error(data.error?.message || `Gateway returned HTTP ${resp.status}`);
    }
    thinkingEl.remove();

    if (data.model) {
      lastReplyModel = data.model;
      updateStatus();
    }

    const reply = data.choices?.[0]?.message?.content || JSON.stringify(data);
    const action = parseAction(reply);

    if (action && includePageCheckbox.checked) {
      appendMessage("system", `Executing: ${action.type} (${action.targetId || action.url || action.value})`, false);
      const execResult = await chrome.runtime.sendMessage({
        type: "EXECUTE_ACTION",
        action: { ...action, url: action.url || (action.type === "navigate" ? action.value : undefined) }
      });
      await new Promise((r) => setTimeout(r, 800));
      const next = `Action result: ${JSON.stringify(execResult)}. Continue if more steps are needed, or summarize what you did.${await getPageContextBlock()}`;
      return runAgentTurn(next, stepCount + 1);
    }

    appendMessage("assistant", reply);
  } catch (err) {
    thinkingEl.remove();
    appendMessage("system", `Error contacting OpenClaw Gateway: ${err.message}`, false);
  }
}

function parseAction(reply) {
  const match = reply.match(/```json\s*([\s\S]*?)\s*```/);
  if (!match) return null;
  try {
    return JSON.parse(match[1]).action || null;
  } catch {
    return null;
  }
}

function appendMessage(role, text, save = true) {
  const div = document.createElement("div");
  div.className = `msg ${role}`;
  div.textContent = text;
  chatLog.appendChild(div);
  chatLog.scrollTop = chatLog.scrollHeight;
  if (save && (role === "user" || role === "assistant")) {
    activeSession().log.push({ role, text });
    persist();
  }
  return div;
}

init();

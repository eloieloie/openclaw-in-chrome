chrome.sidePanel
  .setPanelBehavior({ openPanelOnActionClick: true })
  .catch((err) => console.error("Failed to set panel behavior:", err));

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === "GET_PAGE_CONTEXT") {
    handleGetPageContext().then(sendResponse);
    return true; // keep channel open for async response
  }

  if (message.type === "EXECUTE_ACTION") {
    handlePageAction(message.action).then(sendResponse);
    return true;
  }
});

// Chrome blocks extensions from scripting the Web Store.
function isRestricted(url) {
  return (
    !url ||
    /^(chrome|chrome-extension|edge|about|devtools|view-source):/.test(url) ||
    /^https:\/\/chromewebstore\.google\.com\//.test(url) ||
    /^https:\/\/chrome\.google\.com\/webstore/.test(url)
  );
}

async function handleGetPageContext() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || isRestricted(tab.url)) {
    return { error: `Chrome does not allow extensions on this page (${tab?.url || "unknown URL"}).` };
  }

  try {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => {
        // data-oc-id lets the model reference elements for click/type
        const interactives = [];
        document.querySelectorAll("a, button, input, textarea, select").forEach((el, idx) => {
          const rect = el.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0) return;
          const id = `oc-${idx}`;
          el.setAttribute("data-oc-id", id);
          interactives.push({
            id,
            tag: el.tagName.toLowerCase(),
            text: (el.innerText || el.placeholder || el.getAttribute("aria-label") || "")
              .trim()
              .slice(0, 80)
          });
        });

        return {
          title: document.title,
          url: window.location.href,
          selection: window.getSelection().toString(),
          text: document.body.innerText.slice(0, 12000),
          interactives: interactives.slice(0, 100)
        };
      }
    });
    return result;
  } catch (err) {
    return { error: err.message };
  }
}

async function handlePageAction(action) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return { ok: false, error: "No active tab" };
  if (isRestricted(tab.url)) return { ok: false, error: "Restricted page" };

  if (action.type === "navigate" && action.url) {
    if (!/^https?:\/\//i.test(action.url)) {
      return { ok: false, error: "Only http(s) URLs are allowed" };
    }
    await chrome.tabs.update(tab.id, { url: action.url });
    return { ok: true };
  }

  try {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      args: [action],
      func: (act) => {
        const el = document.querySelector(`[data-oc-id="${CSS.escape(String(act.targetId))}"]`);
        if (!el) return { ok: false, error: `Element ${act.targetId} not found` };

        if (act.type === "click") {
          el.scrollIntoView({ behavior: "smooth", block: "center" });
          el.click();
          return { ok: true };
        }

        if (act.type === "type") {
          el.focus();
          el.value = act.value;
          el.dispatchEvent(new Event("input", { bubbles: true }));
          el.dispatchEvent(new Event("change", { bubbles: true }));
          return { ok: true };
        }

        return { ok: false, error: "Unknown action type" };
      }
    });
    return result;
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

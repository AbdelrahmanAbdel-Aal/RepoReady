chrome.runtime.onInstalled.addListener(() => {
  if (chrome.sidePanel?.setPanelBehavior) {
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'OPEN_REPOREADY_PANEL') {
    const repoUrl: string | undefined = message.repoUrl;
    if (repoUrl && chrome.storage?.session) {
      chrome.storage.session.set({ activeRepoUrl: repoUrl }).catch(() => {});
    }
    const tabId = sender.tab?.id;
    if (tabId && chrome.sidePanel?.open) {
      chrome.sidePanel
        .open({ tabId })
        .then(() => sendResponse({ ok: true }))
        .catch((err) => sendResponse({ ok: false, error: String(err) }));
      return true;
    }
    sendResponse({ ok: false, error: 'Side panel API unavailable.' });
    return false;
  }

  if (message?.type === 'GET_ACTIVE_TAB_URL') {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      sendResponse({ url: tabs[0]?.url ?? '' });
    });
    return true;
  }

  return false;
});

chrome.downloads.onChanged.addListener((delta) => {
  chrome.runtime
    .sendMessage({
      type: 'DOWNLOAD_PROGRESS',
      downloadId: delta.id,
      state: delta.state?.current,
      error: delta.error?.current,
    })
    .catch(() => {
      // Side panel might not be open; ignore safely.
    });
});

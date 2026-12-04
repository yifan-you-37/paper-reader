chrome.action.onClicked.addListener(async (tab) => {
  try {
    const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['extract.js'] });
    const data = res && res.result;
    if (!data) throw new Error('nothing found on this page');
    data.tabId = tab.id;
    const key = 'a' + Date.now();
    await chrome.storage.session.set({ [key]: data });
    await chrome.tabs.create({ url: chrome.runtime.getURL('viewer.html?k=' + key), index: tab.index + 1, openerTabId: tab.id });
  } catch (e) {
    chrome.action.setBadgeBackgroundColor({ tabId: tab.id, color: '#c33' });
    chrome.action.setBadgeText({ tabId: tab.id, text: '!' });
    chrome.action.setTitle({ tabId: tab.id, title: 'Paper Reader could not read this page: ' + e.message });
  }
});

chrome.action.onClicked.addListener(async (tab) => {
  try {
    const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['extract.js'] });
    const data = res && res.result;
    if (!data) throw new Error('nothing found on this page');
    data.tabId = tab.id;
    const key = 'a' + Date.now();
    await chrome.storage.session.set({ [key]: data });
    // open the tab first, set its header rules, then load the reader so embedded players load under the rules
    const viewer = await chrome.tabs.create({ url: 'about:blank', index: tab.index + 1, openerTabId: tab.id });
    await allowEmbeds(viewer.id, data.url);
    await chrome.tabs.update(viewer.id, { url: chrome.runtime.getURL('viewer.html?k=' + key) });
  } catch (e) {
    chrome.action.setBadgeBackgroundColor({ tabId: tab.id, color: '#c33' });
    chrome.action.setBadgeText({ tabId: tab.id, text: '!' });
    chrome.action.setTitle({ tabId: tab.id, title: 'Paper Reader could not read this page: ' + e.message });
  }
});

// Video players such as Science's Cadmore refuse to be shown inside any page but the publisher's.
// Inside the reader tab only, drop their "don't embed me" headers and send the article as referrer.
async function allowEmbeds(viewerTabId, articleUrl) {
  let referer = '';
  try { referer = new URL(articleUrl).origin + '/'; } catch (e) { }
  const rules = [{
    id: viewerTabId * 2 + 1, priority: 1,
    action: { type: 'modifyHeaders', responseHeaders: [
      { header: 'x-frame-options', operation: 'remove' },
      { header: 'content-security-policy', operation: 'remove' }] },
    condition: { tabIds: [viewerTabId], resourceTypes: ['sub_frame'] }
  }];
  if (referer) rules.push({
    id: viewerTabId * 2 + 2, priority: 1,
    action: { type: 'modifyHeaders', requestHeaders: [{ header: 'referer', operation: 'set', value: referer }] },
    condition: { tabIds: [viewerTabId], resourceTypes: ['sub_frame', 'xmlhttprequest'], excludedRequestDomains: ['githubusercontent.com'] }
  });
  try { await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: rules.map(r => r.id), addRules: rules }); } catch (e) { }
}
chrome.tabs.onRemoved.addListener(tabId => {
  chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [tabId * 2 + 1, tabId * 2 + 2] }).catch(() => {});
});

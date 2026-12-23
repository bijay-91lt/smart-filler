const runSmartFiller = async (tab) => {
  if (!tab.id) return;
  const defaults = { locale: 'NP', voipProfile: false, fillWholePage: false };
  const settings = await chrome.storage.sync.get(defaults);
  const files = [
    'vendor/libphonenumber-max.js',
    'vendor/libphonenumber-examples.js',
    'locales.js',
    'data.js',
    'phone.js',
    'errors.js',
  ];
  if (settings.voipProfile) files.push('profiles.js');
  files.push('fill.js');
  await chrome.scripting.executeScript({
    target: { tabId: tab.id, allFrames: true },
    files,
  });
};

chrome.action.onClicked.addListener(runSmartFiller);

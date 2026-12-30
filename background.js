importScripts('locales.js', 'data.js');

const DEFAULTS = { locale: 'NP', voipProfile: false, fillWholePage: false, checkboxes: 'random', keepPerson: false };
const personKey = (tabId) => `person-${tabId}`;

const personFor = async (tabId, settings) => {
  const SF = globalThis.SmartFiller;
  SF.settings = settings;
  if (!settings.keepPerson) return SF.newIdentity();
  const key = personKey(tabId);
  const saved = (await chrome.storage.session.get(key))[key];
  if (saved?.locale === settings.locale) return saved.person;
  const person = SF.newIdentity();
  await chrome.storage.session.set({ [key]: { locale: settings.locale, person } });
  return person;
};

const runSmartFiller = async (tab) => {
  if (!tab.id) return;
  const settings = await chrome.storage.sync.get(DEFAULTS);
  const person = await personFor(tab.id, settings);
  const target = { tabId: tab.id, allFrames: true };
  const files = [
    'vendor/libphonenumber-max.js',
    'vendor/libphonenumber-examples.js',
    'locales.js',
    'data.js',
    'phone.js',
    'errors.js',
  ];
  if (settings.voipProfile) files.push('profiles.js');
  files.push('toast.js', 'fill.js');
  await chrome.scripting.executeScript({
    target,
    func: (identity) => {
      globalThis.SmartFiller = globalThis.SmartFiller || {};
      globalThis.SmartFiller.identity = identity;
    },
    args: [person],
  });
  await chrome.scripting.executeScript({ target, files });
};

chrome.action.onClicked.addListener(runSmartFiller);
chrome.tabs.onRemoved.addListener((tabId) => chrome.storage.session.remove(personKey(tabId)));

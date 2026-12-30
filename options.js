(() => {
  const defaults = { locale: 'NP', voipProfile: false, fillWholePage: false, checkboxes: 'random', keepPerson: false };
  const locale = document.getElementById('locale');
  const voipProfile = document.getElementById('voip-profile');
  const fillWholePage = document.getElementById('fill-whole-page');
  const checkboxes = document.getElementById('checkboxes');
  const keepPerson = document.getElementById('keep-person');

  chrome.storage.sync.get(defaults, (settings) => {
    locale.value = settings.locale;
    voipProfile.checked = settings.voipProfile;
    fillWholePage.checked = settings.fillWholePage;
    checkboxes.value = settings.checkboxes;
    keepPerson.checked = settings.keepPerson;
  });

  chrome.commands.getAll((commands) => {
    const keys = commands.find((command) => command.name === '_execute_action')?.shortcut;
    if (!keys) return;
    const key = document.createElement('kbd');
    key.textContent = keys;
    document.getElementById('shortcut').replaceChildren('press ', key, ' or click the extension icon');
  });

  const save = () =>
    chrome.storage.sync.set({
      locale: locale.value,
      voipProfile: voipProfile.checked,
      fillWholePage: fillWholePage.checked,
      checkboxes: checkboxes.value,
      keepPerson: keepPerson.checked,
    });

  locale.addEventListener('change', save);
  voipProfile.addEventListener('change', save);
  fillWholePage.addEventListener('change', save);
  checkboxes.addEventListener('change', save);
  keepPerson.addEventListener('change', save);
})();

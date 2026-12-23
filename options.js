(() => {
  const defaults = { locale: 'NP', voipProfile: false, fillWholePage: false };
  const locale = document.getElementById('locale');
  const voipProfile = document.getElementById('voip-profile');
  const fillWholePage = document.getElementById('fill-whole-page');

  chrome.storage.sync.get(defaults, (settings) => {
    locale.value = settings.locale;
    voipProfile.checked = settings.voipProfile;
    fillWholePage.checked = settings.fillWholePage;
  });

  const save = () =>
    chrome.storage.sync.set({
      locale: locale.value,
      voipProfile: voipProfile.checked,
      fillWholePage: fillWholePage.checked,
    });

  locale.addEventListener('change', save);
  voipProfile.addEventListener('change', save);
  fillWholePage.addEventListener('change', save);
})();

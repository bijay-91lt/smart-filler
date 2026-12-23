(() => {
  const SF = (globalThis.SmartFiller = globalThis.SmartFiller || {});
  const lib = globalThis.libphonenumber;
  const examples = globalThis.libphonenumberExamples;

  const DIAL_CODE = /\+\s?(\d{1,4})(?!\d)/;
  const NOT_PHONE = /card|\bcvc\b|\bcvv\b|\botp\b|verification|\bzip\b|postal|\bpin\b|expir|e ?mail|\bfax\b/;
  const COUNTRY_CODE_HINT = /(?:country|dial(?:l?ing)?|calling|isd) ?code|phone country/;

  const INTERNATIONAL_HINT =
    /\b(?:with|include|includes|including|incl) (?:the |your )?(?:country|dial(?:l?ing)?|calling|isd) ?code|\be ?164\b|international format/;

  const countriesByDialCode = new Map();
  for (const country of lib.getCountries()) {
    const dialCode = lib.getCountryCallingCode(country);
    countriesByDialCode.set(dialCode, [...(countriesByDialCode.get(dialCode) || []), country]);
  }
  const mainCountries = new Map(
    [...countriesByDialCode.keys()].map((dialCode) => [
      dialCode,
      new lib.Metadata().getCountryCodesForCallingCode(dialCode)[0],
    ]),
  );
  const regionNames = new Intl.DisplayNames(['en'], { type: 'region' });
  const countryNames = lib.getCountries().map((country) => [regionNames.of(country).toLowerCase(), country]);

  const isoCountry = (text) => {
    const code = String(text || '').trim().toUpperCase();
    return /^[A-Z]{2}$/.test(code) && lib.isSupportedCountry(code) ? code : null;
  };

  const flagCountry = (text) => {
    const flag = text.match(/[\u{1F1E6}-\u{1F1FF}]{2}/u);
    return flag
      ? isoCountry(Array.from(flag[0], (letter) => String.fromCharCode(letter.codePointAt(0) - 0x1f1e6 + 65)).join(''))
      : null;
  };

  const namedCountry = (text) => {
    const name = text
      .toLowerCase()
      .replace(/[^\p{L}\s&.'’-]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return countryNames.find(([candidate]) => candidate === name)?.[1] || null;
  };

  SF.isInternationalHint = (hint) => INTERNATIONAL_HINT.test(hint);
  SF.isCountryCodeHint = (hint) => COUNTRY_CODE_HINT.test(hint) && !INTERNATIONAL_HINT.test(hint);
  SF.dialCodeFor = (country) => `+${lib.getCountryCallingCode(country)}`;

  SF.isPhoneField = (el, hint) => {
    if (el.tagName !== 'INPUT' || !['tel', 'text', 'number'].includes(el.type)) return false;
    if (el.getAttribute('role') === 'combobox') return false;
    if (/tel-country-code|tel-extension/.test(el.autocomplete)) return false;
    const token = SF.autocompleteToken(el.autocomplete);
    if (token) return token === 'tel' || token === 'tel-national';
    if (NOT_PHONE.test(hint)) return false;
    const asksForCode = SF.isCountryCodeHint(hint);
    if (el.type === 'tel') return !asksForCode || /number/.test(hint);
    return /phone|mobile|contact number|\btel\b|whatsapp number/.test(hint) && !asksForCode;
  };

  SF.isIsoCountry = (text) => Boolean(isoCountry(text));

  SF.countryFromPicker = (text, value) => {
    const label = String(text || '').trim();
    const exact = isoCountry(value) || isoCountry(label) || flagCountry(label) || namedCountry(label);
    const match = label.match(DIAL_CODE) || String(value || '').match(DIAL_CODE);
    if (!match) return exact;
    let dialCode = match[1];
    while (dialCode && !countriesByDialCode.has(dialCode)) dialCode = dialCode.slice(0, -1);
    if (!dialCode) return exact;
    return countriesByDialCode.get(dialCode).includes(exact) ? exact : mainCountries.get(dialCode);
  };

  SF.countryFromNumber = (text, preferred) => {
    const number = String(text || '').trim();
    if (!number.startsWith('+')) return null;
    const start = number.replace(/\D/g, '');
    const dialCode = [1, 2, 3].map((length) => start.slice(0, length)).find((code) => countriesByDialCode.has(code));
    if (!dialCode) return null;
    return countriesByDialCode.get(dialCode).includes(preferred) ? preferred : mainCountries.get(dialCode);
  };

  SF.isValidPhone = (value, country) => lib.isValidPhoneNumber(String(value), country);

  SF.phoneFor = (country) => {
    const locale = SF.locale();
    const example = examples[country];
    const randomLength = lib.getCountryCallingCode(country) === '1' ? 2 : 6;
    for (let attempt = 0; attempt < 40; attempt += 1) {
      let candidate = null;
      if (locale.countryCode === country) candidate = locale.phone(SF.digits).replace(/^0/, '');
      else if (example) {
        const keep = Math.max(2, example.length - randomLength);
        candidate = example.slice(0, keep) + Array.from({ length: example.length - keep }, () => SF.rand(0, 9)).join('');
      }
      if (candidate && SF.isValidPhone(candidate, country)) return candidate;
    }
    return example || null;
  };
})();

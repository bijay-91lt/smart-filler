(() => {
  const SF = (globalThis.SmartFiller = globalThis.SmartFiller || {});

  const rand = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;
  const pick = (list) => list[rand(0, list.length - 1)];
  const digits = (n) => Array.from({ length: n }, (_, i) => (i === 0 ? rand(1, 9) : rand(0, 9))).join('');
  const alnum = (n) =>
    Array.from({ length: n }, () => pick('abcdefghijkmnpqrstuvwxyz23456789'.split(''))).join('');
  const title = (text) =>
    text
      .split(/\s+/)
      .filter(Boolean)
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(' ');

  SF.rand = rand;
  SF.pick = pick;
  SF.digits = digits;

  SF.newIdentity = () => {
    const locale = SF.locale();
    const first = pick(locale.firstNames);
    const last = pick(locale.lastNames);
    const tag = rand(100, 999);
    return {
      first,
      last,
      tag,
      email: `${first}.${last}${tag}@example.com`.toLowerCase(),
      company: `${last} ${locale.companySuffix}`,
    };
  };

  const LONG_TEXT =
    'This is sample text used for testing the form. It is long enough for minimum length rules.';

  const NAME_SKIP = /\b(first|last|user|full|business|company|contact|cardholder|account|holder|display|login|file)\s+name\b/;

  const PERCENT_HINT = /percent|%|discount|\brate\b|\btax\b|\bvat\b|share|markup|margin/;
  const AMOUNT_HINT =
    /price|amount|cost|salary|\bmrp\b|total|fee|budget|balance|charge|revenue|value|threshold|deposit/;

  SF.isNumericHint = (hint) =>
    Boolean(SF.profileIsNumericHint?.(hint)) ||
    PERCENT_HINT.test(hint) ||
    AMOUNT_HINT.test(hint) ||
    /qty|quantity|stock|count|credits?|\bdays?\b|notice|seconds?|minutes?|priority|attempts?|interval|frequency|retr(?:y|ies)|customers|users|seats|agents|channels|\bage\b|\byear\b|zip|postal|otp|\bpan\b/.test(
      hint,
    );

  SF.percentFor = (hint) => {
    if (/discount|markup|margin/.test(hint)) return [5, 30];
    return [1, 30];
  };

  SF.numberRange = (hint) => {
    const profileRange = SF.profileNumberRange?.(hint);
    if (profileRange) return profileRange;
    if (PERCENT_HINT.test(hint)) return SF.percentFor(hint);
    if (/credits?/.test(hint)) return [100, 1000];
    if (/notice|\bdays?\b/.test(hint)) return [15, 60];
    if (/seconds?/.test(hint)) return [10, 60];
    if (/minutes?/.test(hint)) return [5, 30];
    if (/priority/.test(hint)) return [1, 10];
    if (/attempts?|interval|frequency|retr(?:y|ies)/.test(hint)) return [1, 5];
    if (/\bage\b/.test(hint)) return [18, 60];
    if (/\byear\b/.test(hint)) return [2000, 2026];
    if (/revenue|budget/.test(hint)) return [100000, 1000000];
    if (/threshold/.test(hint)) return [10000, 100000];
    if (/deposit/.test(hint)) return [1000, 10000];
    if (AMOUNT_HINT.test(hint)) return [100, 5000];
    if (/qty|quantity|stock|count|customers|users|seats|agents|channels/.test(hint)) return [1, 50];
    return [1, 100];
  };

  SF.dateFor = (hint, rules = {}) => {
    const date = new Date();
    if (/birth|dob/.test(hint) && !rules.future) date.setFullYear(date.getFullYear() - rand(20, 45));
    else if (rules.after || /end|expir|until|\bto\b|deadline|valid till|renewal/.test(hint)) date.setDate(date.getDate() + rand(30, 60));
    else date.setDate(date.getDate() + rand(1, 14));
    const pad = (n) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  };

  const codeFor = (hint) => {
    const word = (hint.match(/([a-z]+)\s+code\b/) || [])[1];
    const prefix = word && !/^(?:the|a|an|enter|your)$/.test(word) ? word.slice(0, 3).toUpperCase() : 'TST';
    return `${prefix}-${digits(4)}`;
  };

  const nameFor = (hint) => {
    const match = hint.match(/([a-z][a-z ]*?)\s*name\b/);
    const noun = match ? match[1].trim().split(/\s+/).slice(-2).join(' ') : '';
    if (!noun || /^(enter|the|your|a)$/.test(noun)) return null;
    return `Test ${title(noun)} ${rand(100, 999)}`;
  };

  const autocompleteValues = {
    'given-name': (el, who) => who.first,
    'additional-name': () => pick(SF.locale().firstNames),
    'family-name': (el, who) => who.last,
    name: (el, who) => `${who.first} ${who.last}`,
    nickname: (el, who) => who.first,
    username: (el, who) => `${who.first}${who.tag}`.toLowerCase(),
    email: (el, who) => who.email,
    tel: () => SF.locale().phone(digits),
    'tel-national': () => SF.locale().phone(digits),
    'street-address': () => SF.locale().addressLine,
    'address-line1': () => SF.locale().addressLine,
    'address-line2': () => `Apt ${rand(1, 99)}`,
    'address-level1': () => SF.locale().state,
    'address-level2': () => SF.locale().city,
    'postal-code': () => SF.locale().postalCode(digits),
    country: () => SF.locale().countryCode,
    'country-name': () => SF.locale().country,
    organization: (el, who) => who.company,
    'organization-title': () => pick(['Sales Manager', 'Operations Lead', 'Account Executive']),
    bday: () => SF.dateFor('birth'),
    'bday-day': () => SF.dateFor('birth').slice(8, 10),
    'bday-month': () => SF.dateFor('birth').slice(5, 7),
    'bday-year': () => SF.dateFor('birth').slice(0, 4),
    'new-password': () => `Test@${digits(6)}`,
    'current-password': () => `Test@${digits(6)}`,
    'one-time-code': (el) => digits(el.maxLength > 0 && el.maxLength < 10 ? el.maxLength : 6),
    'cc-name': (el, who) => `${who.first} ${who.last}`,
    'cc-number': () => '4242424242424242',
    'cc-exp': () => '12/30',
    'cc-exp-month': () => '12',
    'cc-exp-year': () => '2030',
    'cc-csc': () => '123',
    url: () => 'https://example.com',
    sex: () => pick(['female', 'male']),
  };

  SF.autocompleteToken = (value) => {
    const tokens = String(value || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
    while (tokens.length && (/^section-/.test(tokens[0]) || /^(shipping|billing)$/.test(tokens[0]))) tokens.shift();
    return Object.prototype.hasOwnProperty.call(autocompleteValues, tokens[0]) ? tokens[0] : null;
  };

  SF.hasAutocompleteValue = (el) => Boolean(SF.autocompleteToken(el.autocomplete));

  SF.textFor = (el, hint, who) => {
    const token = SF.autocompleteToken(el.autocomplete);
    if (token) return autocompleteValues[token](el, who);
    const profileText = SF.profileTextFor?.(el, hint, who);
    if (profileText !== undefined) return profileText;
    const locale = SF.locale();
    const type = el.type;
    if (type === 'email' || /e ?mail/.test(hint)) return who.email;
    if (type === 'password' || /password|passcode/.test(hint)) return `Test@${digits(6)}`;
    if (/card ?number/.test(hint)) return '4242424242424242';
    if (/\bcvc\b|\bcvv\b|security code/.test(hint)) return '123';
    if (/card.*expir|expir.*(?:mm|month)/.test(hint)) return '12/30';
    if (/currency code|currency$/.test(hint)) return locale.currency;
    if (/ip address|\bip\b/.test(hint)) return `192.168.1.${rand(2, 254)}`;
    if (/domain|host ?name/.test(hint)) return `test-${rand(100, 999)}.example.com`;
    if (type === 'url' || /website|\burl\b|link|endpoint|webhook|callback/.test(hint)) return `https://example.com/test-${rand(100, 999)}`;
    if (/api key|secret|token|access key|client id/.test(hint)) return `test_${alnum(24)}`;
    if (type === 'tel' || /phone|mobile|contact number|\btel\b|whatsapp number/.test(hint)) return locale.phone(digits);
    if (type === 'datetime-local') return `${SF.dateFor(hint)}T10:30`;
    if (type === 'date' || /\bdate\b|\bdob\b/.test(hint)) return SF.dateFor(hint);
    if (type === 'month') return SF.dateFor(hint).slice(0, 7);
    if (type === 'week') return '2027-W05';
    if (type === 'time' || /\btime\b|hh:mm/.test(hint)) return `${String(rand(9, 17)).padStart(2, '0')}:30`;
    if (type === 'color' || /colou?r|hex/.test(hint)) return '#3bb24a';
    if (/otp|verification|\bpin\b/.test(hint)) return digits(el.maxLength > 0 && el.maxLength < 10 ? el.maxLength : 6);
    if (/zip|postal|post code/.test(hint)) return locale.postalCode(digits);
    if (/\bpan\b|\bvat number\b|registration|tax id/.test(hint)) return digits(9);
    if (/version/.test(hint)) return `1.${rand(0, 9)}`;
    if (/sku/.test(hint)) return `SKU-${digits(6)}`;
    if (/slug/.test(hint)) return `test-item-${rand(100, 999)}`;
    if (/\bcode\b/.test(hint)) return codeFor(hint);
    if (/first ?name|given/.test(hint)) return who.first;
    if (/last ?name|surname|family/.test(hint)) return who.last;
    if (/user ?name|login/.test(hint)) return `${who.first}${who.tag}`.toLowerCase();
    if (/full name|contact person|cardholder|holder name|account name|display name|owner|representative|signatory/.test(hint))
      return `${who.first} ${who.last}`;
    if (/job title|designation|position|role title/.test(hint)) return pick(['Sales Manager', 'Operations Lead', 'Account Executive']);
    if (/company|business|store|shop|organi[sz]ation|vendor|merchant|legal entity/.test(hint))
      return who.company;
    if (/city|town|district/.test(hint)) return locale.city;
    if (/country/.test(hint)) return locale.country;
    if (/state|province/.test(hint)) return locale.state;
    if (/address|street|location/.test(hint)) return locale.addressLine;
    if (/subject|headline/.test(hint)) return `Test subject ${rand(100, 999)}`;
    if (el.tagName === 'TEXTAREA' || /description|message|bio|note|reason|brief|caption|comment|summary|restriction|details|content|body/.test(hint))
      return LONG_TEXT;
    if (/product|title/.test(hint)) return pick(['Cotton T-Shirt', 'Steel Bottle', 'Wool Cap', 'Desk Lamp']);
    if (/name/.test(hint) && !NAME_SKIP.test(hint)) return nameFor(hint) || `${who.first} ${who.last}`;
    if (/name/.test(hint)) return `${who.first} ${who.last}`;
    return `Sample ${rand(100, 999)}`;
  };

  SF.numberFor = (el, hint, rules = {}, reference) => {
    let [low, high] = SF.numberRange(hint);
    if (el.min !== undefined && el.min !== '') low = Math.max(low, Number(el.min));
    if (el.max !== undefined && el.max !== '') high = Math.min(high, Number(el.max));
    if (rules.min !== undefined) {
      low = Math.max(low, rules.min);
      if (high < low) high = Math.max(low, Math.min(rules.max ?? Infinity, low * 10 || 10));
    }
    if (rules.max !== undefined) {
      high = Math.min(high, rules.max);
      if (low > high) low = Math.max(rules.min ?? 0, Math.min(high, 1));
    }
    if (reference !== undefined && !Number.isNaN(reference)) {
      if (rules.belowField) high = Math.min(high, reference);
      if (rules.aboveField) low = Math.max(low, reference + 1);
      if (low > high) low = rules.belowField ? Math.max(0, Math.floor(high / 2)) : low;
      if (low > high) high = low;
    }
    const value = low + Math.random() * (high - low);
    if (Math.ceil(low) <= Math.floor(high)) {
      return String(Math.min(Math.floor(high), Math.max(Math.ceil(low), Math.round(value))));
    }
    return (Math.round(value * 100) / 100).toFixed(2);
  };

  SF.passwordFor = (rules = {}) => {
    const p = rules.password || {};
    if (p.alnum) return `Test${digits(6)}`;
    return `Test@${digits(6)}`;
  };

  SF.conformText = (value, rules, who) => {
    let text = String(value);
    if (rules.email) text = who.email;
    if (rules.url && !/^https?:\/\//.test(text)) text = `https://example.com/test-${rand(100, 999)}`;
    if (rules.phone) text = SF.locale().phone(digits);
    if (rules.ip) text = `192.168.1.${rand(2, 254)}`;
    if (rules.currencyCode) text = SF.locale().currency;
    if (rules.time) text = `${String(rand(9, 17)).padStart(2, '0')}:30`;
    if (rules.password) text = SF.passwordFor(rules);
    if (rules.digits) text = digits(rand(rules.digits.min, rules.digits.max));
    if (rules.noSpaces) text = text.replace(/\s+/g, '');
    if (rules.pattern && !new RegExp(`^(?:${rules.pattern})$`).test(text)) {
      const candidates = [digits(6), digits(10), text.replace(/[^a-z0-9]/gi, ''), `TST-${digits(4)}`, who.email];
      text = candidates.find((candidate) => new RegExp(`^(?:${rules.pattern})$`).test(candidate)) || text;
    }
    if (rules.minLength && text.length < rules.minLength) {
      while (text.length < rules.minLength) text = `${text} ${LONG_TEXT}`.trim();
    }
    if (rules.maxLength && text.length > rules.maxLength) text = text.slice(0, rules.maxLength).trim();
    return text;
  };
})();

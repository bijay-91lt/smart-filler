(() => {
  const SF = (globalThis.SmartFiller = globalThis.SmartFiller || {});

  const STOP_WORDS = new Set(['the', 'a', 'an', 'field', 'value', 'one', 'of']);

  const refWords = (text) =>
    text
      .toLowerCase()
      .replace(/[^a-z\s]/g, ' ')
      .split(/\s+/)
      .filter((word) => word && !STOP_WORDS.has(word));

  const num = (text) => Number(text);

  const parseDigits = (m, rules) => {
    let match = m.match(/(\d+)\s*(?:to|-)\s*(\d+)\s*digits/);
    if (match) return (rules.digits = { min: num(match[1]), max: num(match[2]) });
    match = m.match(/(\d+)\s*or\s*(\d+)\s*digits/);
    if (match) return (rules.digits = { min: num(match[1]), max: num(match[2]) });
    match = m.match(/exactly\s*(\d+)\s*digits|(\d+)\s*digits?\s*long|must be\s*(\d+)\s*digits/);
    if (match) {
      const exact = num(match[1] || match[2] || match[3]);
      return (rules.digits = { min: exact, max: exact });
    }
    const low = m.match(/at least\s*(\d+)\s*digits/);
    const high = m.match(/(?:not exceed|at most|maximum|up to)\s*(\d+)\s*digits/);
    if (low || high) {
      rules.digits = {
        min: low ? num(low[1]) : 1,
        max: high ? num(high[1]) : Math.max(low ? num(low[1]) : 10, 10),
      };
    }
    return rules.digits;
  };

  const parseLength = (m, rules) => {
    const low = m.match(/(?:minimum|at least|min\.?)\s*(\d+)\s*characters?/);
    if (low) rules.minLength = num(low[1]);
    const high =
      m.match(/(?:maximum|at most|max\.?|up to|not exceed|cannot exceed)\s*(\d+)\s*characters?/) ||
      m.match(/(\d+)\s*characters?\s*or\s*(?:less|fewer)/);
    if (high) rules.maxLength = num(high[1]);
  };

  const parseRange = (m, rules) => {
    let match = m.match(/(?:from|between)\s*(-?\d+(?:\.\d+)?)\s*(?:to|and|-)\s*(-?\d+(?:\.\d+)?)/);
    if (!match) match = m.match(/(-?\d+(?:\.\d+)?)\s*(?:to|-)\s*(-?\d+(?:\.\d+)?)(?!\s*(?:digits|characters))/);
    if (match) {
      rules.min = num(match[1]);
      rules.max = num(match[2]);
      return;
    }
    let low = m.match(/(-?\d+(?:\.\d+)?)\s*or\s*(?:more|greater|above|higher)|at least\s*(-?\d+(?:\.\d+)?)|from\s*(-?\d+(?:\.\d+)?)/);
    if (low) rules.min = num(low[1] ?? low[2] ?? low[3]);
    low = m.match(/(?<!(?:cannot be|not|no)\s)(?:above|greater than|more than|over|higher than)\s*(-?\d+(?:\.\d+)?)/);
    if (low) rules.min = num(low[1]) + (rules.integer ? 1 : 0.01);
    const high = m.match(
      /(?:cannot be more than|at most|not exceed|cannot exceed|must be less than|less than|up to|below|maximum)\s*(-?\d+(?:\.\d+)?)|(-?\d+(?:\.\d+)?)\s*or\s*(?:less|fewer|below)/,
    );
    if (high) rules.max = num(high[1] ?? high[2]);
  };

  const parseReference = (m, rules, hasNumber) => {
    if (hasNumber) return;
    let match = m.match(/(?:on or after|after|later than)\s+(.+?)\.?$/);
    if (match) rules.after = refWords(match[1]);
    match = m.match(/(?:on or before|before|earlier than)\s+(.+?)\.?$/);
    if (match) rules.before = refWords(match[1]);
    match = m.match(/(?:cannot exceed|must not exceed|must be less than|lower than|below|less than)\s+(.+?)\.?$/);
    if (match && !/zero/.test(match[1])) rules.belowField = refWords(match[1]);
    match = m.match(/(?:greater than|more than|above|higher than)\s+(.+?)\.?$/);
    if (match && !/zero/.test(match[1])) rules.aboveField = refWords(match[1]);
  };

  const parsePassword = (m, rules) => {
    if (!/password/.test(m)) return;
    rules.password = rules.password || {};
    if (/uppercase/.test(m)) rules.password.upper = true;
    if (/lowercase/.test(m)) rules.password.lower = true;
    if (/number|digit/.test(m)) rules.password.number = true;
    if (/special/.test(m)) rules.password.special = true;
    if (/only contain letters and numbers|alphanumeric/.test(m)) rules.password.alnum = true;
    if (/\bdifferent\b|previously used|reused?\b/.test(m)) rules.password.fresh = true;
  };

  SF.parseError = (message) => {
    const m = String(message || '').trim().toLowerCase();
    const rules = {};
    if (!m) return rules;
    rules.message = message.trim();
    rules.required = true;
    if (/whole number|integer/.test(m)) rules.integer = true;
    if (/two decimals|2 decimals|up to two/.test(m)) rules.decimals = 2;
    if (/e-?mail/.test(m)) rules.email = true;
    if (/https?:\/\/|\burl\b|website|web address/.test(m)) rules.url = true;
    if (/nepal(?:ese|i)? (?:number|phone|mobile)|valid (?:phone|mobile)|phone number|mobile number/.test(m)) rules.phone = true;
    if (/ip address/.test(m)) rules.ip = true;
    if (/three-letter currency|currency code/.test(m)) rules.currencyCode = true;
    if (/hh:mm/.test(m)) rules.time = true;
    if (/in the past|future/.test(m)) rules.future = true;
    if (/at least one|one or more/.test(m)) rules.atLeastOne = true;
    if (/cannot contain spaces|no spaces/.test(m)) rules.noSpaces = true;
    if (/valid (?:amount|price|number|card)|enter an amount|enter a price|amount above|% above|% from|rate from|percentage/.test(m))
      rules.numeric = true;
    if (/too long/.test(m)) rules.maxLength = 20;
    if (/too short/.test(m)) rules.minLength = 12;
    parsePassword(m, rules);
    const hasNumber = /\d/.test(m.replace(/hh:mm|https?:\/\//g, ''));
    if (/digit/.test(m) && !rules.password) parseDigits(m, rules);
    else if (/character/.test(m)) parseLength(m, rules);
    else if (hasNumber) {
      parseRange(m, rules);
      if (rules.min !== undefined || rules.max !== undefined) rules.numeric = true;
    }
    if (/(?:above|greater than|more than)\s*(?:zero|0\b)/.test(m)) {
      rules.min = rules.integer ? 1 : 0.01;
      rules.numeric = true;
    }
    if (/cannot be negative|\b0 or (?:more|greater)/.test(m)) {
      rules.min = Math.max(rules.min ?? 0, 0);
      rules.numeric = true;
    }
    parseReference(m, rules, hasNumber);
    return rules;
  };

  SF.nativeRules = (el) => {
    const rules = {};
    const v = el.validity;
    if (!v || v.valid) return rules;
    rules.message = el.validationMessage;
    rules.required = true;
    if (v.typeMismatch && el.type === 'email') rules.email = true;
    if (v.typeMismatch && el.type === 'url') rules.url = true;
    if (v.tooShort) rules.minLength = el.minLength;
    if (v.tooLong) rules.maxLength = el.maxLength;
    if (v.rangeUnderflow && el.min !== '') rules.min = Number(el.min);
    if (v.rangeOverflow && el.max !== '') rules.max = Number(el.max);
    if (v.stepMismatch) rules.integer = true;
    if (v.patternMismatch) rules.pattern = el.pattern;
    return rules;
  };

  SF.mergeRules = (...list) => {
    const merged = {};
    for (const rules of list) {
      for (const [key, value] of Object.entries(rules)) {
        if (key === 'message') merged.messages = [...(merged.messages || []), value];
        else if (key === 'min') merged.min = Math.max(merged.min ?? -Infinity, value);
        else if (key === 'max') merged.max = Math.min(merged.max ?? Infinity, value);
        else if (key === 'maxLength') merged.maxLength = Math.min(merged.maxLength ?? Infinity, value);
        else if (key === 'minLength') merged.minLength = Math.max(merged.minLength ?? 0, value);
        else if (key === 'password') merged.password = { ...(merged.password || {}), ...value };
        else merged[key] = value;
      }
    }
    return merged;
  };
})();

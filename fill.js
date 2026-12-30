(async () => {
  const SF = globalThis.SmartFiller;
  if (!SF || SF.running) return;
  SF.running = true;

  const defaults = { locale: 'NP', voipProfile: false, fillWholePage: false, checkboxes: 'random', keepPerson: false };
  let settings = { ...defaults, ...(SF.settings || {}) };
  if (globalThis.chrome?.storage?.sync) {
    try {
      settings = { ...defaults, ...(await chrome.storage.sync.get(defaults)) };
    } catch {}
  }
  SF.settings = settings;

  const REPORT_ID = 'smart-filler-report';
  const CONTROLS =
    'input, textarea, select, button[role="combobox"], button[aria-haspopup="dialog"], button[aria-haspopup="listbox"], [role="checkbox"], [role="switch"], [role="radio"], .ProseMirror[contenteditable="true"], .tiptap, [data-tiptap-editor], [contenteditable="true"][role="textbox"], .ql-editor, [data-lexical-editor], [data-slate-editor], .ck-editor__editable';
  const RICH_EDITORS =
    '.ProseMirror[contenteditable="true"], .tiptap, [data-tiptap-editor], [contenteditable="true"][role="textbox"], .ql-editor, [data-lexical-editor], [data-slate-editor], .ck-editor__editable';
  const TIPTAP_EDITORS = '.ProseMirror[contenteditable="true"], .tiptap, [data-tiptap-editor]';
  const GENERIC_EDITORS = '[contenteditable="true"][role="textbox"], .ql-editor, [data-lexical-editor], [data-slate-editor], .ck-editor__editable';
  const PLACEHOLDER_TEXT = /^(select|pick|choose|add|search|no .* selected|none selected|-+)\b/i;
  const NON_NUMERIC_TEXT = /otp|verification|zip|postal|\bpan\b|phone|mobile|\bdid\b|extension|card|cvc|cvv|\bip\b|version|code\b/;
  const LATE_DATE = /end|expir|until|\bto\b|deadline|valid till|renewal/;

  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const stats = { filled: 0, fixed: 0 };
  const couldNotFill = [];

  const queryAll = (root, selector) => {
    const found = [];
    const seen = new Set();
    const visit = (node) => {
      if (!node?.querySelectorAll) return;
      if (node.nodeType === 1 && node.matches(selector) && !seen.has(node)) {
        found.push(node);
        seen.add(node);
      }
      for (const el of node.querySelectorAll(selector)) {
        if (!seen.has(el)) {
          found.push(el);
          seen.add(el);
        }
      }
      for (const el of node.querySelectorAll('*')) if (el.shadowRoot) visit(el.shadowRoot);
    };
    visit(root);
    return found;
  };

  const composedParent = (el) => el.parentElement || el.getRootNode?.().host || null;
  const composedClosest = (el, selector) => {
    for (let node = el; node; node = composedParent(node)) if (node.matches?.(selector)) return node;
    return null;
  };

  const focusedForm = composedClosest(document.activeElement, 'form');
  const focusedFrameHasForm = (() => {
    const active = document.activeElement;
    if (active?.tagName !== 'IFRAME') return false;
    try {
      return Boolean(composedClosest(active.contentDocument?.activeElement, 'form'));
    } catch {
      return false;
    }
  })();
  const modal = queryAll(document, 'dialog, [role="dialog"], [role="alertdialog"]')
    .filter(
      (dialog) =>
        (dialog.matches(':modal') || dialog.getAttribute('aria-modal') === 'true') &&
        dialog.getClientRects().length > 0 &&
        !composedClosest(dialog, '[aria-hidden="true"], [inert]'),
    )
    .at(-1);
  const inModal = (el) => {
    for (let node = el; node; node = composedParent(node)) if (node === modal) return true;
    return false;
  };
  const pageScope = modal || document;
  const formScope = modal && !inModal(focusedForm) ? null : focusedForm;
  const scope = settings.fillWholePage ? pageScope : formScope || (focusedFrameHasForm ? null : pageScope);
  const who = { ...(SF.identity || SF.newIdentity()) };

  const changes = new Map();
  let lasting = 0;
  const remember = (el, restore) => {
    if (!changes.has(el)) changes.set(el, restore);
  };

  const inReport = (el) => Boolean(composedClosest(el, `#${REPORT_ID}`));

  const usable = (el) =>
    !el.disabled &&
    !el.readOnly &&
    el.getAttribute('aria-disabled') !== 'true' &&
    !composedClosest(el, '[aria-hidden="true"], [inert]') &&
    el.getAttribute('contenteditable') !== 'false' &&
    !composedClosest(el, '[contenteditable="false"]') &&
    !composedClosest(el, '[role="toolbar"], [aria-label*="toolbar" i], .toolbar') &&
    el.getClientRects().length > 0 &&
    !inReport(el);

  const describe = (el) => {
    const labelledBy = (el.getAttribute('aria-labelledby') || '')
      .split(/\s+/)
      .map((id) => (id ? document.getElementById(id)?.textContent || '' : ''));
    const labels = Array.from(el.labels || [], (label) => label.textContent);
    if (!labels.length && !labelledBy.join('').trim() && !el.getAttribute('aria-label')?.trim()) {
      let node = composedParent(el);
      for (let depth = 0; node && depth < 3; depth += 1, node = composedParent(node)) {
        const label = queryAll(node, 'label').find((candidate) => !candidate.contains(el));
        if (label && !label.contains(el)) {
          labels.push(label.textContent);
          break;
        }
      }
    }
    let editorLabel = '';
    if (el.matches(RICH_EDITORS)) {
      let node = composedParent(el);
      for (let depth = 0; node && depth < 5 && !editorLabel; depth += 1, node = composedParent(node)) {
        const candidates = queryAll(node, 'h1, h2, h3, h4, h5, h6, label, [class*="label" i], [class*="title" i]')
          .filter((candidate) => !candidate.contains(el) && (candidate.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING))
          .sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
        editorLabel = candidates.at(-1)?.textContent.trim() || '';
      }
    }
    const box = el.parentElement;
    const unit = box
      ? Array.from(box.children).find((node) => node !== el && /^(%|percent)$/i.test(node.textContent.trim()))
      : null;
    return [el.name, el.id, el.placeholder, el.autocomplete, el.getAttribute('aria-label'), editorLabel, ...labelledBy, ...labels, unit ? 'percent' : '']
      .filter(Boolean)
      .join(' ')
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/[_\-.:*]/g, ' ')
      .replace(/\s+/g, ' ')
      .toLowerCase();
  };

  const isRed = (node) => {
    const match = getComputedStyle(node).color.match(/\d+(\.\d+)?/g);
    if (!match) return false;
    const [r, g, b] = match.map(Number);
    return r >= 170 && g <= 110 && b <= 110;
  };

  const hasBackground = (node) => !/^(transparent|rgba\(.*, 0\))$/.test(getComputedStyle(node).backgroundColor);

  const isTableChip = (node) => {
    const cell = composedClosest(node, 'td, th, [role="cell"], [role="gridcell"]');
    if (!cell || cell === node) return false;
    const parent = composedParent(node);
    const wrapped = parent !== cell && parent.textContent.trim() === node.textContent.trim() && !visibleControls(parent).length;
    return hasBackground(node) || (wrapped && hasBackground(parent));
  };

  const looksLikeError = (node) => {
    const text = node.textContent.trim();
    return (
      text.length > 2 &&
      text !== '*' &&
      node.getClientRects().length > 0 &&
      (node.getAttribute('role') === 'alert' || (isRed(node) && !isTableChip(node)))
    );
  };

  const visibleControls = (root) =>
    queryAll(root, CONTROLS).filter((node) => node.type !== 'hidden' && node.getClientRects().length > 0);

  const fieldContainer = (el) => {
    let container = null;
    let node = composedParent(el);
    for (let depth = 0; node && depth < 6; depth += 1, node = composedParent(node)) {
      if (visibleControls(node).length > 1) break;
      container = node;
    }
    return container;
  };

  const errorTexts = (el) => {
    const texts = [];
    const ids = `${el.getAttribute('aria-describedby') || ''} ${el.getAttribute('aria-errormessage') || ''}`
      .split(/\s+/)
      .filter(Boolean);
    for (const id of ids) {
      const node = document.getElementById(id);
      const text = node?.textContent.trim();
      if (text && (/error|invalid|message/i.test(id) || looksLikeError(node))) texts.push(text);
    }
    if (!texts.length) {
      const container = fieldContainer(el);
      if (container) {
        for (const node of queryAll(container, 'p, span, small, div, [role="alert"]')) {
          if (node.childElementCount === 0 && looksLikeError(node)) texts.push(node.textContent.trim());
        }
      }
    }
    return [...new Set(texts)];
  };

  const hasError = (el) => el.getAttribute('aria-invalid') === 'true' || errorTexts(el).length > 0;

  const rulesFor = (el) => {
    const parsed = errorTexts(el).map(SF.parseError);
    const native = el.validity && el.value ? SF.nativeRules(el) : {};
    const rules = SF.mergeRules(...parsed, native);
    if (el.getAttribute('aria-invalid') === 'true') rules.required = true;
    return rules;
  };

  const related = (el, words) => {
    if (!words?.length) return null;
    let node = composedParent(el);
    for (let depth = 0; node && depth < 8; depth += 1, node = composedParent(node)) {
      for (const candidate of queryAll(node, CONTROLS)) {
        if (candidate === el || inReport(candidate)) continue;
        const hint = describe(candidate);
        if (words.every((word) => hint.includes(word))) return candidate;
      }
    }
    return null;
  };

  const pickerCountry = (picker) => {
    if (picker.tagName === 'SELECT') {
      const options = Array.from(picker.options).filter((option) => option.value);
      const selected = picker.selectedOptions[0];
      if (!selected?.value) return null;
      const listsCountries = options.filter((option) => SF.isIsoCountry(option.value)).length > options.length / 2;
      return SF.countryFromPicker(selected.textContent, listsCountries ? selected.value : selected.value.match(/^\+\d+$/)?.[0]);
    }
    if (picker.tagName === 'INPUT') return SF.countryFromPicker(picker.value.trim().replace(/^(?=\d{1,4}$)/, '+'), '');
    const label = [picker.getAttribute('aria-label'), picker.title].filter(Boolean).join(' ');
    const text = picker.textContent.trim();
    if (/\+\s?\d/.test(text) || SF.isCountryCodeHint(label.toLowerCase())) return SF.countryFromPicker(text, '');
    return /\+\s?\d/.test(label) ? SF.countryFromPicker(label, '') : null;
  };

  const phoneCountry = (el, hint) => {
    if (!SF.isPhoneField(el, hint)) return null;
    let node = composedParent(el);
    for (let depth = 0; node && depth < 5; depth += 1, node = composedParent(node)) {
      const inputs = queryAll(node, 'input, textarea').filter(
        (input) =>
          input !== el &&
          !['hidden', 'checkbox', 'radio', 'search'].includes(input.type) &&
          input.getClientRects().length > 0,
      );
      const codeInputs = inputs.filter(
        (input) => /tel-country-code/.test(input.autocomplete) || SF.isCountryCodeHint(describe(input)),
      );
      if (inputs.length > codeInputs.length) return null;
      const pickers = queryAll(node, 'select, button, [role="combobox"], [role="button"]').filter(
        (picker) => picker !== el && picker.tagName !== 'INPUT' && picker.getAttribute('role') !== 'option',
      );
      for (const picker of [...pickers, ...codeInputs]) {
        const country = pickerCountry(picker);
        if (country) return country;
      }
      const prefix = queryAll(node, 'span, div, p, label').find(
        (item) => item.childElementCount === 0 && /^\(?\+\s?\d{1,4}\)?$/.test(item.textContent.trim()),
      );
      if (prefix) return SF.countryFromPicker(prefix.textContent, '');
    }
    return null;
  };

  const phoneAttempts = new Map();

  const phoneTarget = (el, hint) => {
    if (!SF.isPhoneField(el, hint)) return null;
    const picked = phoneCountry(el, hint);
    const written = SF.countryFromNumber(el.value, picked);
    const suggested = SF.countryFromNumber(el.placeholder, picked);
    const international = Boolean(written || suggested || SF.isInternationalHint(hint));
    const current = hasError(el) ? picked || written : written || picked;
    const country = current || suggested || (international ? SF.locale().countryCode : null);
    return country ? { country, international } : null;
  };

  const phoneValue = (el, hint, rules) => {
    const target = phoneTarget(el, hint);
    const national = target && SF.phoneFor(target.country);
    if (!national) return null;
    const attempts = phoneAttempts.get(el) || 0;
    phoneAttempts.set(el, attempts + 1);
    const full = `${SF.dialCodeFor(target.country)}${national}`;
    const retryOtherFormat = hasError(el) && attempts % 2 === 1;
    const choices = target.international !== retryOtherFormat ? [full, national] : [national, full];
    return choices.find((phone) => fitsRules(phone, rules) && !(el.maxLength > 0 && phone.length > el.maxLength));
  };

  const wrongForCountry = (el) => {
    const value = String(el.value ?? '').trim();
    if (!value) return false;
    const target = phoneTarget(el, describe(el));
    return Boolean(target) && !SF.isValidPhone(value, target.country);
  };

  const besidePhone = (el) => {
    let node = composedParent(el);
    for (let depth = 0; node && depth < 3; depth += 1, node = composedParent(node)) {
      const others = queryAll(node, 'input').filter((input) => input !== el && input.getClientRects().length > 0);
      if (others.length) return others.length === 1 && SF.isPhoneField(others[0], describe(others[0]));
    }
    return false;
  };

  const countryCodeValue = (el, hint) => {
    if (el.tagName !== 'INPUT' || !SF.isCountryCodeHint(hint) || SF.isPhoneField(el, hint)) return null;
    const { countryCode } = SF.locale();
    const wantsDialCode =
      ['tel', 'number'].includes(el.type) || /dial|calling|\bisd\b|phone|mobile|\btel\b|\+ ?\d/.test(hint) || besidePhone(el);
    if (!wantsDialCode) return countryCode;
    const dialCode = SF.dialCodeFor(countryCode);
    return el.type === 'number' || (el.maxLength > 0 && el.maxLength < dialCode.length) ? dialCode.slice(1) : dialCode;
  };

  const CONFIRM_HINT = /confirm|repeat|\bre ?(?:enter|type)|again|verify/;

  const passwordToRepeat = (el, hint) => {
    if (el.tagName !== 'INPUT' || !(el.type === 'password' || (el.type === 'text' && /password|passcode/.test(hint)))) return null;
    if (!CONFIRM_HINT.test(hint)) return null;
    const earlier = queryAll(composedClosest(el, 'form') || scope, 'input').filter((input) => {
      if (input === el || !(input.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)) return false;
      const inputHint = describe(input);
      return (input.type === 'password' || /password|passcode/.test(inputHint)) && !CONFIRM_HINT.test(inputHint);
    });
    return earlier.at(-1)?.value || null;
  };

  const fitsRules = (text, rules) =>
    (!rules.digits ||
      (text.replace(/\D/g, '').length >= rules.digits.min && text.replace(/\D/g, '').length <= rules.digits.max)) &&
    (!rules.pattern || new RegExp(`^(?:${rules.pattern})$`).test(text));

  const writeValue = (el, text) => {
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')?.set;
    el.focus();
    if (setter) setter.call(el, text);
    else el.value = text;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.blur();
  };

  const setValue = (el, value) => {
    const before = el.value;
    remember(el, () => writeValue(el, before));
    writeValue(el, el.maxLength > 0 ? String(value).slice(0, el.maxLength) : String(value));
  };

  const dateText = (el, hint) =>
    el.tagName === 'INPUT' && ['text', 'tel'].includes(el.type) && SF.isDateFormat(el.placeholder)
      ? SF.formatDates(el.placeholder, SF.isDateRangeFormat(el.placeholder) ? [SF.dateFor('start'), SF.dateFor('end')] : [SF.dateFor(hint)])
      : null;

  const press = (el, key) =>
    el.dispatchEvent(new KeyboardEvent('keydown', { key, code: key, bubbles: true, cancelable: true }));

  const isNumeric = (el, hint, rules) => {
    if (SF.hasAutocompleteValue(el)) return false;
    if (rules.digits || rules.email || rules.url || rules.phone || rules.time || rules.password) return false;
    if (el.type === 'number' || el.type === 'range') return true;
    if (NON_NUMERIC_TEXT.test(hint) && !rules.numeric) return false;
    if (['numeric', 'decimal'].includes(el.inputMode)) return true;
    if (rules.numeric || rules.integer || rules.min !== undefined || rules.max !== undefined) return true;
    return el.tagName !== 'TEXTAREA' && SF.isNumericHint(hint) && !/name|description|note/.test(hint);
  };

  const referenceNumber = (el, rules) => {
    const ref = related(el, rules.belowField || rules.aboveField);
    if (!ref || !('value' in ref) || ref.value === '') return undefined;
    const value = Number(String(ref.value).replace(/[^\d.-]/g, ''));
    return Number.isNaN(value) ? undefined : value;
  };

  const laterDate = (el, rules) => {
    const ref = related(el, rules.after);
    if (!ref?.value) return null;
    const date = new Date(ref.value.slice(0, 10));
    if (Number.isNaN(date.getTime())) return null;
    date.setDate(date.getDate() + SF.rand(30, 60));
    const iso = date.toISOString().slice(0, 10);
    if (el.type === 'month') return iso.slice(0, 7);
    return el.type === 'datetime-local' ? `${iso}T10:30` : iso;
  };

  const valueFor = (el, rules) => {
    const hint = describe(el);
    const known = dateText(el, hint) || passwordToRepeat(el, hint) || phoneValue(el, hint, rules) || countryCodeValue(el, hint);
    if (known) return known;
    if (['date', 'datetime-local', 'month'].includes(el.type) && rules.after) {
      const later = laterDate(el, rules);
      if (later) return later;
    }
    if (isNumeric(el, hint, rules)) {
      const number = SF.numberFor(el, hint, rules, referenceNumber(el, rules));
      return SF.conformText(number, { maxLength: rules.maxLength }, who);
    }
    const base = el.type === 'date' && !SF.hasAutocompleteValue(el) ? SF.dateFor(hint, rules) : SF.textFor(el, hint, who);
    return SF.conformText(base, rules, who);
  };

  const needsWork = (el) =>
    !String(el.value ?? '').trim() || hasError(el) || Boolean(el.validity && !el.validity.valid);

  const isSearchBox = (el) =>
    el.tagName === 'INPUT' &&
    el.type === 'text' &&
    el.getAttribute('role') !== 'combobox' &&
    !el.required &&
    el.getAttribute('aria-required') !== 'true' &&
    !hasError(el) &&
    (el.getAttribute('role') === 'searchbox' || /\bsearch\b/.test(describe(el)));

  const fillText = (el) => {
    if (isSearchBox(el)) return false;
    if (el.getAttribute('role') === 'combobox' && comboboxSettled(el)) return false;
    if (!el.value && SF.isDateRangeFormat(el.placeholder)) return false;
    const wrongPhone = wrongForCountry(el);
    const repeated = passwordToRepeat(el, describe(el));
    const mismatched = Boolean(repeated && el.value && el.value !== repeated);
    if (!wrongPhone && !mismatched && !needsWork(el)) return false;
    const onlyDialCode = /^\+\d{1,4}$/.test(String(el.value ?? '').trim());
    const fixing = (wrongPhone && !onlyDialCode) || mismatched || hasError(el);
    setValue(el, valueFor(el, rulesFor(el)));
    if (fixing) stats.fixed += 1;
    else stats.filled += 1;
    return true;
  };

  const editorRoot = (candidate) => {
    if ((candidate.matches('.tiptap, [data-tiptap-editor]')) && candidate.getAttribute('contenteditable') !== 'true') {
      return queryAll(candidate, '[contenteditable="true"]')[0] || candidate;
    }
    return candidate;
  };

  const richEditors = (root) => {
    const found = new Set();
    for (const selector of [TIPTAP_EDITORS, GENERIC_EDITORS]) {
      for (const candidate of queryAll(root, selector)) {
        const editor = editorRoot(candidate);
        if (
          editor &&
          (editor.isContentEditable || editor.getAttribute('contenteditable') === 'true') &&
          editor.getAttribute('contenteditable') !== 'false' &&
          !composedClosest(editor, '[contenteditable="false"]')
        ) {
          found.add(editor);
        }
      }
    }
    return [...found];
  };

  const richMaximum = (el) => {
    let node = el;
    for (let depth = 0; node && depth < 6; depth += 1, node = composedParent(node)) {
      for (const counter of queryAll(node, 'span, small, p, div, [aria-live]')) {
        if (counter === el || counter.contains(el) || !counter.getClientRects().length) continue;
        const match = counter.textContent.trim().match(/(\d+)\s*\/\s*(\d+)/);
        if (match) return Number(match[2]);
      }
    }
    for (let node = el, depth = 0; node && depth < 6; depth += 1, node = composedParent(node)) {
      const value = node.getAttribute?.('data-max') || node.getAttribute?.('maxlength');
      if (value && Number(value) > 0) return Number(value);
    }
    return null;
  };

  const richParagraphs = (hint, target) => {
    const pool = /terms|conditions|policy|rules/.test(hint)
      ? [
          'This sample clause explains how information is used during a typical test transaction.',
          'Users can review the details before continuing and may update their choices when needed.',
          'These terms describe a test process and do not create obligations outside this sample.',
          'A request is recorded for review, and the result is shared with the person who submitted it.',
          'The service applies the same clear steps to each test request and keeps the outcome easy to understand.',
        ]
      : /description|notes?|bio|message|summary/.test(hint)
        ? [
            'This sample note describes a routine test workflow and the information needed to complete it.',
            'The team can review each detail, share an update, and keep the next step clear for everyone.',
            'This example gives readers a useful overview without referring to real people or accounts.',
            'A short summary helps the team understand the request and decide what should happen next.',
            'The information can be updated as the test progresses, with important changes recorded clearly.',
          ]
        : [
            'This is readable sample text for checking how a form handles longer written content.',
            'Each paragraph uses ordinary sentences so the result is easy to review and edit.',
            'The example describes a simple test process and avoids using real personal information.',
            'A clear result helps confirm that the editor and its counter respond as expected.',
            'The content can be changed during testing without affecting any real account or service.',
          ];
    const count = target > 350 ? 3 : 2;
    const paragraphs = Array.from({ length: count }, (_, index) => pool[index]);
    let total = paragraphs.reduce((length, paragraph) => length + paragraph.length, 0);
    let cursor = count;
    while (total < target) {
      const index = cursor % count;
      const sentence = pool[cursor % pool.length];
      paragraphs[index] = `${paragraphs[index]} ${sentence}`;
      total += sentence.length + 1;
      cursor += 1;
    }
    if (total > target) {
      let remaining = target;
      for (let index = 0; index < paragraphs.length; index += 1) {
        const share = index === paragraphs.length - 1 ? remaining : Math.floor(target / paragraphs.length);
        paragraphs[index] = paragraphs[index].slice(0, share).trim();
        remaining -= paragraphs[index].length;
      }
    }
    return paragraphs;
  };

  const editorMatches = (el, expected) =>
    el.textContent.replace(/\s+/g, '') === expected.replace(/\s+/g, '');

  const selectEditorContents = (el) => {
    const selection = el.ownerDocument.getSelection();
    const range = el.ownerDocument.createRange();
    range.selectNodeContents(el);
    selection.removeAllRanges();
    selection.addRange(range);
  };

  const notifyEditor = (el, text) => {
    const view = el.ownerDocument.defaultView;
    try {
      el.dispatchEvent(new view.InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
    } catch {
      el.dispatchEvent(new view.Event('input', { bubbles: true }));
    }
    el.dispatchEvent(new view.KeyboardEvent('keyup', { key: ' ', code: 'Space', bubbles: true }));
  };

  const fillRichEditor = async (el) => {
    if (!usable(el)) return false;
    const fixing = hasError(el);
    if (el.textContent.trim() && !fixing) return false;
    const hint = describe(el);
    const rules = rulesFor(el);
    const maximum = richMaximum(el);
    const allowed = maximum === null ? null : Math.max(0, Math.floor(maximum * 0.8) - 2);
    let target = SF.rand(250, 450);
    if (rules.minLength) target = Math.max(target, rules.minLength);
    if (allowed !== null) target = Math.min(target, allowed);
    if (rules.minLength && target < rules.minLength) {
      couldNotFill.push({ text: `Could not fill: ${hint}`, el });
      return false;
    }
    const paragraphs = richParagraphs(hint, target);
    if (el.textContent.trim()) lasting += 1;
    else {
      remember(el, () => {
        el.focus();
        selectEditorContents(el);
        el.ownerDocument.execCommand('delete', false, null);
        el.blur();
      });
    }
    const expected = paragraphs.join('');
    const doc = el.ownerDocument;
    const afterAttempt = async () => {
      notifyEditor(el, expected);
      await wait(150);
      return editorMatches(el, expected);
    };

    el.focus();
    selectEditorContents(el);
    let verified = false;
    try {
      paragraphs.forEach((paragraph, index) => {
        if (index) doc.execCommand('insertParagraph', false, null);
        doc.execCommand('insertText', false, paragraph);
      });
      verified = await afterAttempt();
    } catch {}

    if (!verified) {
      el.focus();
      selectEditorContents(el);
      try {
        const transfer = new doc.defaultView.DataTransfer();
        transfer.setData('text/plain', paragraphs.join('\n\n'));
        const event = new doc.defaultView.ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true });
        el.dispatchEvent(event);
        verified = await afterAttempt();
      } catch {}
    }

    if (!verified) {
      el.focus();
      selectEditorContents(el);
      try {
        const view = doc.defaultView;
        const event = new view.InputEvent('beforeinput', {
          bubbles: true,
          cancelable: true,
          inputType: 'insertText',
          data: paragraphs.join('\n\n'),
        });
        el.dispatchEvent(event);
        el.dispatchEvent(new view.InputEvent('input', { bubbles: true, inputType: 'insertText', data: paragraphs.join('\n\n') }));
        verified = await afterAttempt();
      } catch {}
    }

    el.blur();
    if (!verified) {
      couldNotFill.push({ text: `Could not fill: ${hint}`, el });
      return false;
    }
    if (fixing) stats.fixed += 1;
    else stats.filled += 1;
    return true;
  };

  const fillNativeSelect = (el) => {
    if (el.value && !hasError(el)) return false;
    const options = Array.from(el.options).filter((option) => option.value && !option.disabled);
    if (!options.length) return false;
    const preferred = SF.localeOption(options, describe(el), (option) => ({ label: option.textContent, value: option.value }));
    setValue(el, (preferred || SF.pick(options)).value);
    stats.filled += 1;
    return true;
  };

  const chooseItem = (items, trigger) => {
    const hint = `${describe(trigger)} ${trigger.textContent.trim().toLowerCase()}`;
    const read = (item) => ({ label: item.textContent, value: item.getAttribute('data-value') });
    return SF.localeOption(items, hint, read) || SF.pick(items);
  };

  const closeLayer = async (trigger, content) => {
    if (trigger.getAttribute('aria-expanded') !== 'true') return;
    press(content || document.activeElement || document.body, 'Escape');
    await wait(120);
  };

  const radixSelect = async (trigger) => {
    if (SF.isDateFormat(trigger.textContent)) return false;
    const empty = trigger.hasAttribute('data-placeholder') || PLACEHOLDER_TEXT.test(trigger.textContent.trim());
    const errored = hasError(trigger);
    if (!empty && !errored) return false;
    trigger.focus();
    press(trigger, 'Enter');
    await wait(120);
    if (trigger.getAttribute('aria-expanded') !== 'true') {
      trigger.click();
      await wait(120);
    }
    const list = document.getElementById(trigger.getAttribute('aria-controls'));
    const options = queryAll(list || trigger.ownerDocument, '[role="option"]:not([aria-disabled="true"]):not([data-disabled])')
      .filter((option) => option.textContent.trim());
    if (!options.length) {
      await closeLayer(trigger, list);
      return false;
    }
    const option = chooseItem(options, trigger);
    lasting += 1;
    if (option.hasAttribute('cmdk-item')) option.click();
    else {
      option.focus();
      press(option, 'Enter');
      await wait(60);
      if (trigger.getAttribute('aria-expanded') === 'true') option.click();
    }
    await wait(150);
    await closeLayer(trigger, list);
    if (errored) stats.fixed += 1;
    else stats.filled += 1;
    return true;
  };

  const pickedComboboxes = new Set();
  const comboboxAttempts = new Set();

  const hasChosenValue = (el) => {
    let node = composedParent(el);
    for (let depth = 0; node && depth < 5; depth += 1, node = composedParent(node)) {
      if (queryAll(node, 'input:not([type="hidden"])').length > 1) return false;
      const chosen = queryAll(node, '[class]').some((item) =>
        Array.from(item.classList).some((token) => /(?:^|[-_])(?:singleValue|multiValue|single-value|multi-value)$/.test(token)),
      );
      if (chosen) return true;
    }
    return false;
  };

  const comboboxSettled = (el) => !hasError(el) && (pickedComboboxes.has(el) || hasChosenValue(el));

  const listedOptions = async (el, ms) => {
    const started = Date.now();
    while (Date.now() - started < ms) {
      const list = document.getElementById(el.getAttribute('aria-controls')) || el.ownerDocument;
      const options = queryAll(list, '[role="option"]').filter(
        (option) =>
          option.getClientRects().length &&
          option.getAttribute('aria-disabled') !== 'true' &&
          !/^(?:create|add)\s+["“']/i.test(option.textContent.trim()),
      );
      if (options.length) return options;
      await wait(25);
    }
    return [];
  };

  const typeInto = (el, text) => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  };

  const inputCombobox = async (el) => {
    if (comboboxSettled(el) || !needsWork(el)) return false;
    const fixing = hasError(el);
    const before = el.value;
    el.focus();
    el.click();
    press(el, 'ArrowDown');
    let options = await listedOptions(el, 600);
    let typed = null;
    if (!options.length && !before && !comboboxAttempts.has(el)) {
      for (const letter of ['a', 'e', 'i', 'o', 's']) {
        typed = letter;
        typeInto(el, letter);
        options = await listedOptions(el, 400);
        if (options.length) break;
      }
    }
    comboboxAttempts.add(el);
    if (!options.length) {
      if (typed) typeInto(el, before);
      press(el, 'Escape');
      return false;
    }
    const option = chooseItem(options, el);
    option.click();
    await wait(150);
    const selected =
      hasChosenValue(el) || option.getAttribute('aria-selected') === 'true' || (el.value !== before && el.value !== typed);
    if (!selected) {
      if (typed) typeInto(el, before);
      return false;
    }
    lasting += 1;
    pickedComboboxes.add(el);
    if (fixing) stats.fixed += 1;
    else stats.filled += 1;
    return true;
  };

  const dayButtons = (content) =>
    Array.from(
      queryAll(content, 'button[name="day"], button.rdp-day, [role="gridcell"] button, button[role="gridcell"]'),
    ).filter(
      (day) =>
        !day.disabled &&
        day.getAttribute('aria-disabled') !== 'true' &&
        !Array.from(day.classList).some((token) => /(?:^|[_-])(?:outside|disabled|hidden)$/.test(token)) &&
        day.getClientRects().length > 0,
    );

  const clickByText = (root, pattern) => {
    const button = queryAll(root, 'button').find(
      (node) => pattern.test(node.textContent.trim()) && !node.disabled,
    );
    button?.click();
    return Boolean(button);
  };

  const pickDate = async (trigger, content, late) => {
    const id = content.id;
    const current = () => document.getElementById(id) || content;
    const next = () => queryAll(current(), '[aria-label*="next" i], [name="next-month"], .rdp-nav_button_next')[0];
    if (clickByText(current(), /^today$/i)) await wait(120);
    if (late) {
      next()?.click();
      await wait(150);
    }
    let days = dayButtons(current());
    const selected = days.findIndex(
      (day) =>
        day.getAttribute('aria-selected') === 'true' ||
        Array.from(day.classList).some((token) => /(?:^|[_-])selected$/.test(token)),
    );
    let candidates = late
      ? days.slice(9, 24)
      : selected >= 0
        ? days.slice(selected + 1, selected + 6)
        : days.slice(0, 5);
    if (!candidates.length) {
      next()?.click();
      await wait(150);
      days = dayButtons(current());
      candidates = days.slice(0, 5);
    }
    if (!candidates.length) return false;
    SF.pick(candidates).click();
    await wait(120);
    if (!clickByText(current(), /^(apply|done|ok|select|confirm)$/i)) await closeLayer(trigger, current());
    await wait(120);
    return true;
  };

  const pickFromList = async (trigger, content, atLeastOne) => {
    const items = Array.from(
      queryAll(
        content,
        '[cmdk-item]:not([data-disabled="true"]):not([aria-disabled="true"]), [role="option"]:not([aria-disabled="true"])',
      ),
    ).filter((item) => item.textContent.trim() && !/^(select all|clear|close)/i.test(item.textContent.trim()));
    if (!items.length) return false;
    const count = Math.min(items.length, atLeastOne ? SF.rand(1, 2) : 1);
    const chosen = new Set([chooseItem(items, trigger)]);
    while (chosen.size < count) chosen.add(SF.pick(items));
    for (const item of chosen) {
      item.click();
      await wait(80);
    }
    await closeLayer(trigger, content);
    return true;
  };

  const dayNumber = (el) => {
    const walker = el.ownerDocument.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const texts = [];
    while (walker.nextNode()) {
      const text = walker.currentNode.textContent.trim();
      if (text) texts.push(text);
      if (texts.length > 2) return null;
    }
    if (!texts.length || !/^\d{1,2}$/.test(texts[0]) || (texts[1] && !/^[\d०-९]{1,2}$/.test(texts[1]))) return null;
    const day = Number(texts[0]);
    return day >= 1 && day <= 32 ? day : null;
  };

  const calendarMonths = () => {
    for (const selector of ['button, [role="gridcell"], [role="button"], td', 'div, span, li, a, p']) {
      const cells = queryAll(document, selector)
        .filter((el) => el.textContent.length < 12 && el.getClientRects().length > 0 && !inReport(el))
        .map((el) => ({ el, day: dayNumber(el) }))
        .filter((cell) => cell.day);
      const elements = new Set(cells.map((cell) => cell.el));
      const outer = new Set();
      const nested = selector.startsWith('button');
      for (const { el } of cells) {
        for (let node = composedParent(el); node; node = composedParent(node)) {
          if (elements.has(node)) outer.add(nested ? node : el);
        }
      }
      const months = [];
      let month = [];
      for (const cell of cells) {
        if (outer.has(cell.el)) continue;
        if (cell.day === 1) {
          month = [cell];
          months.push(month);
        } else if (month.length && cell.day === month.at(-1).day + 1) month.push(cell);
        else month = [];
      }
      const complete = months.filter((days) => days.length >= 28);
      if (complete.length) return complete;
    }
    return [];
  };

  const pickableDays = (month) =>
    month
      .map(({ el }) => el)
      .filter((el) =>
        [el, composedParent(el)].every(
          (node) =>
            !node.disabled &&
            node.getAttribute('aria-disabled') !== 'true' &&
            !Array.from(node.classList).some((token) => /(?:^|[_-])(?:outside|disabled|hidden)$/.test(token)),
        ),
      );

  const isFloating = (el) => {
    for (let node = el; node; node = composedParent(node)) {
      if (['absolute', 'fixed'].includes(getComputedStyle(node).position)) return true;
    }
    return false;
  };

  const waitForMonths = async (accept) => {
    const started = Date.now();
    while (Date.now() - started < 500) {
      const months = calendarMonths().filter(accept);
      if (months.length) return months;
      await wait(60);
    }
    return [];
  };

  const openCalendar = async (trigger) => {
    const before = calendarMonths();
    const known = new Set(before.map((month) => month[0].el));
    const isNew = (month) => !known.has(month[0].el);
    trigger.focus();
    await wait(80);
    let months = calendarMonths().filter(isNew);
    if (months.length) return months;
    trigger.click();
    months = await waitForMonths(isNew);
    if (months.length) return months;
    if (before.length) {
      const remaining = calendarMonths().filter((month) => isFloating(month[0].el));
      if (remaining.length) return remaining;
      trigger.click();
      return waitForMonths(() => true);
    }
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) {
      const Kind = type.startsWith('pointer') ? PointerEvent : MouseEvent;
      trigger.dispatchEvent(new Kind(type, { bubbles: true, cancelable: true, composed: true, button: 0 }));
    }
    return waitForMonths(isNew);
  };

  const popupAround = (el, trigger) => {
    let popup = el;
    for (let node = composedParent(el); node && node !== document.body; node = composedParent(node)) {
      if (node === trigger || node.contains(trigger)) break;
      popup = node;
    }
    return popup;
  };

  const APPLY = /^(apply|done|ok|select|confirm)$/i;

  const dateTriggers = () => {
    const triggers = new Map();
    for (const el of queryAll(scope, 'input, button, div, span, p, a')) {
      const input = el.tagName === 'INPUT';
      const text = input
        ? !el.value && el.placeholder
        : Array.from(el.childNodes, (node) => (node.nodeType === 3 ? node.textContent : '')).join('').trim();
      if (!SF.isDateFormat(text)) continue;
      const trigger = input
        ? el
        : composedClosest(el, 'button, [role="button"], [role="combobox"], [aria-haspopup], [tabindex]:not([tabindex="-1"])') || el;
      const blocked = trigger.disabled || trigger.getAttribute('aria-disabled') === 'true' || inReport(trigger);
      if (blocked || !trigger.getClientRects().length) continue;
      if (composedClosest(trigger, '[aria-hidden="true"], [inert]')) continue;
      triggers.set(trigger, text);
    }
    return triggers;
  };

  const dateAttempts = new Map();

  const calendarField = async (trigger, format) => {
    const attempts = dateAttempts.get(trigger) || 0;
    if (attempts > 1) return false;
    dateAttempts.set(trigger, attempts + 1);
    const isInput = trigger.tagName === 'INPUT';
    const hint = describe(trigger);
    const original = trigger.value;
    const filled = () =>
      isInput
        ? Boolean(trigger.value) && trigger.value !== original
        : !trigger.isConnected || !Array.from(queryAll(trigger, '*')).concat(trigger).some((el) => SF.isDateFormat(el.textContent));
    const finish = () => {
      const stale = couldNotFill.findIndex((item) => item.el === trigger);
      if (stale >= 0) couldNotFill.splice(stale, 1);
      stats.filled += 1;
      return true;
    };
    const months = await openCalendar(trigger);
    if (!months.length) {
      if (isInput && !trigger.readOnly) {
        setValue(trigger, dateText(trigger, hint));
        return finish();
      }
      if (isInput || trigger.matches('button, [aria-haspopup]')) couldNotFill.push({ text: `Could not fill: ${hint || format}`, el: trigger });
      return false;
    }
    const range = SF.isDateRangeFormat(format) || months.length > 1;
    let popup = popupAround(months[0][0].el, trigger);
    const inPopup = () => calendarMonths().filter((month) => popup.contains(month[0].el));
    const settle = async () => {
      await wait(120);
      if (filled() && !inPopup().length) return true;
      if (clickByText(popup, APPLY)) await wait(150);
      return filled();
    };
    const past = /birth|\bdob\b/.test(hint);
    let ahead = months.length > 1;
    if (!ahead && !past) {
      const next = queryAll(popup, '[aria-label*="next" i], [title*="next" i], [name="next-month"], [class*="next" i]').find(
        (el) => el.matches('button, [role="button"], a') && !el.disabled,
      );
      if (next) {
        next.click();
        await wait(150);
        ahead = true;
      }
    }
    const today = new Date().getDate();
    const choices = () => {
      const days = pickableDays(inPopup().at(-1) || []);
      if (ahead) return days;
      const suitable = days.filter((el) => (past ? dayNumber(el) < today : dayNumber(el) > today));
      return suitable.length > 1 ? suitable : days;
    };
    const first = choices();
    if (first.length) {
      const start = SF.rand(0, Math.max(0, Math.floor(first.length / 2) - 1));
      first[start].click();
      if (range) {
        await wait(120);
        const second = choices();
        second[SF.rand(Math.min(start + 1, second.length - 1), second.length - 1)]?.click();
      }
    }
    let done = await settle();
    if (!done && popup.isConnected) {
      const inputs = queryAll(popup, 'input').filter((el) => usable(el) && SF.isDateFormat(el.placeholder));
      const dates = [SF.dateFor('start'), SF.dateFor('end')];
      for (const [index, input] of inputs.entries()) {
        writeValue(input, SF.formatDates(input.placeholder, [dates[Math.min(index, 1)]]));
        press(input, 'Enter');
        await wait(80);
      }
      if (inputs.length) done = await settle();
    }
    if (!done && range && popup.isConnected) {
      const preset = queryAll(popup, 'button, li, a, [role="option"], [role="button"], div, span')
        .filter((el) => /^next (?:7 days|week|month|30 days)$/i.test(el.textContent.trim()))
        .find((el, index, matches) => !matches.some((other) => other !== el && el.contains(other)));
      preset?.click();
      if (preset) done = await settle();
    }
    if (done) {
      lasting += 1;
      return finish();
    }
    if (!clickByText(popup, /^(cancel|close)$/i)) press(document.activeElement || document.body, 'Escape');
    await wait(120);
    couldNotFill.push({ text: `Could not fill: ${hint || format}`, el: trigger });
    return false;
  };

  const defaultDateAttempts = new Set();

  const replaceDefaultDate = async (el) => {
    if (el.disabled || inReport(el) || !el.getClientRects().length || defaultDateAttempts.has(el)) return false;
    if (composedClosest(el, '[aria-hidden="true"], [inert]')) return false;
    const next = SF.replaceTodaysDate(el.value, SF.dateFor(describe(el)));
    if (!next) return false;
    defaultDateAttempts.add(el);
    const before = el.value;
    if (!el.readOnly) {
      setValue(el, next);
      await wait(120);
      if (calendarMonths().some((month) => isFloating(month[0].el))) {
        press(el, 'Escape');
        await wait(80);
      }
      if (el.value !== before && !hasError(el)) {
        stats.filled += 1;
        return true;
      }
      writeValue(el, before);
      changes.delete(el);
      await wait(80);
    }
    return calendarField(el, 'dd/mm/yyyy');
  };

  const popoverField = async (trigger) => {
    const text = trigger.textContent.trim();
    if (SF.isDateFormat(text)) return false;
    const empty = !text || PLACEHOLDER_TEXT.test(text);
    const errored = hasError(trigger);
    if (!empty && !errored) return false;
    const rules = rulesFor(trigger);
    trigger.click();
    await wait(180);
    const content = document.getElementById(trigger.getAttribute('aria-controls'));
    if (!content) return false;
    let done;
    if (dayButtons(content).length) {
      const late = Boolean(rules.after) || LATE_DATE.test(describe(trigger));
      done = await pickDate(trigger, content, late);
    } else {
      done = await pickFromList(trigger, content, rules.atLeastOne);
      if (!done) await closeLayer(trigger, content);
    }
    if (done) {
      lasting += 1;
      if (errored) stats.fixed += 1;
      else stats.filled += 1;
    }
    return done;
  };

  const tickBoxes = () => {
    if (settings.checkboxes === 'none') return 0;
    const mustTick = (el) => el.required || el.getAttribute('aria-required') === 'true' || hasError(el);
    const isOn = (el) =>
      el.checked || ['true', 'mixed'].includes(el.getAttribute('aria-checked')) || el.getAttribute('data-state') === 'checked';
    const optional =
      settings.checkboxes === 'random'
        ? queryAll(scope, 'input[type="checkbox"], [role="checkbox"], [role="switch"]').filter(
            (el) => usable(el) && !isOn(el) && !mustTick(el),
          )
        : [];
    const lucky = new Set(optional.filter(() => SF.rand(0, 1) === 1));
    if (optional.length > 1 && !lucky.size) lucky.add(SF.pick(optional));
    const wanted = (el) => settings.checkboxes === 'all' || mustTick(el) || lucky.has(el);
    let changed = 0;
    for (const el of queryAll(scope, 'input[type="checkbox"]')) {
      if (usable(el) && !el.checked && wanted(el)) {
        remember(el, () => el.checked && el.click());
        el.click();
        changed += 1;
      }
    }
    for (const el of queryAll(scope, '[role="checkbox"], [role="switch"]')) {
      if (
        el.tagName !== 'INPUT' &&
        usable(el) &&
        el.getAttribute('aria-checked') !== 'true' &&
        el.getAttribute('aria-checked') !== 'mixed' &&
        el.getAttribute('data-state') !== 'checked' &&
        wanted(el)
      ) {
        remember(el, () => {
          if (el.getAttribute('aria-checked') === 'true' || el.getAttribute('data-state') === 'checked') el.click();
        });
        el.click();
        changed += 1;
      }
    }
    return changed;
  };

  const pickRadios = () => {
    let changed = 0;
    const groups = new Map();
    for (const el of queryAll(scope, 'input[type="radio"]')) {
      if (!usable(el)) continue;
      groups.set(el.name, [...(groups.get(el.name) || []), el]);
    }
    for (const list of groups.values()) {
      if (!list.some((el) => el.checked)) {
        SF.pick(list).click();
        lasting += 1;
        changed += 1;
      }
    }
    for (const group of queryAll(scope, '[role="radiogroup"]')) {
      const radios = queryAll(group, '[role="radio"]').filter(usable);
      const checked = radios.some(
        (radio) => radio.getAttribute('aria-checked') === 'true' || radio.getAttribute('data-state') === 'checked',
      );
      if (radios.length && !checked) {
        SF.pick(radios).click();
        lasting += 1;
        changed += 1;
      }
    }
    return changed;
  };

  const sampleFile = async (accept) => {
    if (!accept || /image|png|jpe?g|webp|gif/.test(accept)) {
      const canvas = Object.assign(document.createElement('canvas'), { width: 600, height: 600 });
      const context = canvas.getContext('2d');
      context.fillStyle = `hsl(${SF.rand(0, 360)} 60% 60%)`;
      context.fillRect(0, 0, 600, 600);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
      return new File([blob], 'sample.png', { type: 'image/png' });
    }
    if (/pdf/.test(accept)) {
      const pdf =
        '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF';
      return new File([pdf], 'sample.pdf', { type: 'application/pdf' });
    }
    if (/csv|excel|sheet/.test(accept)) {
      return new File([`name,phone\n${who.first} ${who.last},${SF.locale().phone(SF.digits)}\n`], 'sample.csv', { type: 'text/csv' });
    }
    if (/audio|mp3|wav|video|mp4/.test(accept)) return null;
    return new File(['Sample text file for testing.'], 'sample.txt', { type: 'text/plain' });
  };

  const attachFile = async (el) => {
    if (el.disabled || inReport(el) || (el.files?.length && !hasError(el))) return false;
    if (composedClosest(composedParent(el), '[aria-hidden="true"], [inert]')) return false;
    const file = await sampleFile((el.accept || '').toLowerCase());
    if (!file) return false;
    const attach = (files) => {
      const transfer = new DataTransfer();
      for (const item of files) transfer.items.add(item);
      el.files = transfer.files;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const before = Array.from(el.files || []);
    remember(el, () => attach(before));
    attach([file]);
    stats.filled += 1;
    return true;
  };

  const SKIP_TYPES = ['hidden', 'submit', 'button', 'reset', 'image', 'search', 'checkbox', 'radio', 'file'];

  const pass = async (first) => {
    let changed = 0;
    if (first) changed += tickBoxes();
    changed += pickRadios();
    if (changed) await wait(200);
    for (const el of queryAll(scope, 'input[type="file"]')) {
      if (await attachFile(el)) changed += 1;
    }
    for (const el of queryAll(scope, 'input[role="combobox"]')) {
      if (usable(el) && (await inputCombobox(el))) changed += 1;
    }
    for (const el of queryAll(scope, 'input, textarea, select')) {
      if (!usable(el) || SKIP_TYPES.includes(el.type)) continue;
      if (composedClosest(el, '[data-radix-popper-content-wrapper], [cmdk-root]')) continue;
      if (el.tagName === 'SELECT' ? fillNativeSelect(el) : fillText(el)) changed += 1;
    }
    for (const el of richEditors(scope)) if (await fillRichEditor(el)) changed += 1;
    for (const trigger of queryAll(scope, 'button[role="combobox"]')) {
      if (usable(trigger) && (await radixSelect(trigger))) changed += 1;
    }
    for (const el of queryAll(scope, 'input[type="text"], input:not([type])')) {
      if (await replaceDefaultDate(el)) changed += 1;
    }
    for (const [trigger, format] of dateTriggers()) {
      if (await calendarField(trigger, format)) changed += 1;
    }
    for (const trigger of queryAll(scope, 'button[aria-haspopup="dialog"], button[aria-haspopup="listbox"]')) {
      if (trigger.getAttribute('role') === 'combobox' || !usable(trigger)) continue;
      if (await popoverField(trigger)) changed += 1;
    }
    return changed;
  };

  const unresolved = () => {
    const found = [];
    const add = (text, el) => {
      if (!found.some((item) => item.text === text && item.el === el)) found.push({ text, el });
    };
    for (const el of queryAll(scope, CONTROLS)) {
      if (inReport(el) || el.getClientRects().length === 0) continue;
      for (const text of errorTexts(el)) add(text, el);
    }
    for (const node of queryAll(scope, 'main p, main span, main small, [role="dialog"] p, [role="dialog"] span')) {
      const text = node.textContent.trim();
      const listed = found.some((item) => item.text === text);
      if (!listed && node.childElementCount === 0 && !inReport(node) && text.length < 160 && looksLikeError(node)) add(text, node);
    }
    for (const { text, el } of couldNotFill) add(text, el);
    return found;
  };

  const undo = () => {
    let missed = lasting;
    for (const [el, restore] of [...changes].reverse()) {
      if (el.isConnected) restore();
      else missed += 1;
    }
    return missed;
  };

  const jumpTo = (el) => {
    el.scrollIntoView({ block: 'center' });
    el.focus({ preventScroll: true });
  };

  const report = (errors) => {
    document.getElementById(REPORT_ID)?.remove();
    const toast = SF.createToast(REPORT_ID);
    let timer;
    const closeAfter = (ms) => {
      clearTimeout(timer);
      timer = setTimeout(toast.close, ms);
    };
    const onUndo = () => {
      toast.showUndone(undo());
      closeAfter(4000);
    };
    toast.showResult({ ...stats, errors, onJump: jumpTo, onUndo: changes.size ? onUndo : null });
    (modal?.matches(':modal') ? modal : document.body).append(toast.host);
    closeAfter(errors.length ? 15000 : 4000);
  };

  try {
    document.getElementById(REPORT_ID)?.remove();
    for (let round = 0; round < 3; round += 1) {
      const changed = await pass(round === 0);
      await wait(350);
      if (!changed) break;
    }
    report(unresolved());
  } finally {
    SF.running = false;
  }
})();

(async () => {
  const SF = globalThis.SmartFiller;
  if (!SF || SF.running) return;
  SF.running = true;

  const defaults = { locale: 'NP', voipProfile: false, fillWholePage: false };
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
  const scope = settings.fillWholePage ? document : focusedForm || (focusedFrameHasForm ? null : document);
  const who = SF.newIdentity();

  const inReport = (el) => Boolean(composedClosest(el, `#${REPORT_ID}`));

  const usable = (el) =>
    !el.disabled &&
    !el.readOnly &&
    el.getAttribute('aria-disabled') !== 'true' &&
    el.getAttribute('aria-hidden') !== 'true' &&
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
    if (!labels.length && !labelledBy.join('').trim()) {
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

  const looksLikeError = (node) => {
    const text = node.textContent.trim();
    return (
      text.length > 2 &&
      text !== '*' &&
      node.getClientRects().length > 0 &&
      (isRed(node) || node.getAttribute('role') === 'alert')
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
    if (picker.tagName === 'INPUT') return SF.countryFromPicker(picker.value, '');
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

  const wrongForCountry = (el) => {
    const value = String(el.value ?? '').trim();
    if (!value) return false;
    const country = phoneCountry(el, describe(el));
    return Boolean(country) && !SF.isValidPhone(value, country);
  };

  const fitsRules = (text, rules) =>
    (!rules.digits || (text.length >= rules.digits.min && text.length <= rules.digits.max)) &&
    (!rules.pattern || new RegExp(`^(?:${rules.pattern})$`).test(text));

  const setValue = (el, value) => {
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')?.set;
    const text = el.maxLength > 0 ? String(value).slice(0, el.maxLength) : String(value);
    el.focus();
    if (setter) setter.call(el, text);
    else el.value = text;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.blur();
  };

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
    const country = phoneCountry(el, hint);
    const phone = country && SF.phoneFor(country);
    if (phone && fitsRules(phone, rules)) return phone;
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

  const fillText = (el) => {
    const wrongPhone = wrongForCountry(el);
    if (!wrongPhone && !needsWork(el)) return false;
    const fixing = wrongPhone || hasError(el);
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
      couldNotFill.push(`Could not fill: ${hint}`);
      return false;
    }
    const paragraphs = richParagraphs(hint, target);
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
      couldNotFill.push(`Could not fill: ${hint}`);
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
    setValue(el, SF.pick(options).value);
    stats.filled += 1;
    return true;
  };

  const closeLayer = async (trigger, content) => {
    if (trigger.getAttribute('aria-expanded') !== 'true') return;
    press(content || document.activeElement || document.body, 'Escape');
    await wait(120);
  };

  const radixSelect = async (trigger) => {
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
    const option = SF.pick(options);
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

  const inputCombobox = async (el) => {
    if (!needsWork(el)) return false;
    const fixing = hasError(el);
    const before = el.value;
    el.focus();
    el.click();
    press(el, 'ArrowDown');
    const started = Date.now();
    let options = [];
    const listbox = el.getAttribute('aria-controls') ? el.ownerDocument.getElementById(el.getAttribute('aria-controls')) : el.ownerDocument;
    while (Date.now() - started < 600) {
      options = queryAll(listbox, '[role="option"]')
        .filter((option) => option.getClientRects().length && option.getAttribute('aria-disabled') !== 'true');
      if (options.length) break;
      await wait(25);
    }
    if (!options.length) {
      press(el, 'Escape');
      return false;
    }
    const option = SF.pick(options);
    option.click();
    await wait(150);
    const selected = el.value !== before || option.getAttribute('aria-selected') === 'true';
    if (!selected) return false;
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
    const chosen = new Set();
    while (chosen.size < count) chosen.add(SF.pick(items));
    for (const item of chosen) {
      item.click();
      await wait(80);
    }
    await closeLayer(trigger, content);
    return true;
  };

  const popoverField = async (trigger) => {
    const text = trigger.textContent.trim();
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
      if (errored) stats.fixed += 1;
      else stats.filled += 1;
    }
    return done;
  };

  const tickBoxes = () => {
    let changed = 0;
    for (const el of queryAll(scope, 'input[type="checkbox"]')) {
      if (usable(el) && !el.checked) {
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
        el.getAttribute('data-state') !== 'checked'
      ) {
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
    const file = await sampleFile((el.accept || '').toLowerCase());
    if (!file) return false;
    const transfer = new DataTransfer();
    transfer.items.add(file);
    el.files = transfer.files;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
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
    for (const trigger of queryAll(scope, 'button[aria-haspopup="dialog"], button[aria-haspopup="listbox"]')) {
      if (trigger.getAttribute('role') === 'combobox' || !usable(trigger)) continue;
      if (await popoverField(trigger)) changed += 1;
    }
    return changed;
  };

  const unresolved = () => {
    const messages = new Set();
    for (const el of queryAll(scope, CONTROLS)) {
      if (inReport(el) || el.getClientRects().length === 0) continue;
      for (const text of errorTexts(el)) messages.add(text);
    }
    for (const node of queryAll(scope, 'main p, main span, main small, [role="dialog"] p, [role="dialog"] span')) {
      const text = node.textContent.trim();
      if (node.childElementCount === 0 && !inReport(node) && text.length < 160 && looksLikeError(node)) messages.add(text);
    }
    for (const text of couldNotFill) messages.add(text);
    return [...messages].slice(0, 8);
  };

  const report = (left) => {
    document.getElementById(REPORT_ID)?.remove();
    const box = document.createElement('div');
    box.id = REPORT_ID;
    box.style.cssText =
      'position:fixed;right:16px;bottom:16px;z-index:2147483647;max-width:360px;padding:10px 12px;border-radius:8px;background:#121212;color:#fff;font:12px/16px system-ui,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.25);cursor:pointer';
    const head = document.createElement('div');
    head.style.fontWeight = '600';
    head.textContent = `Smart Filler: filled ${stats.filled}, fixed ${stats.fixed} error${stats.fixed === 1 ? '' : 's'}.`;
    box.append(head);
    if (left.length) {
      const note = document.createElement('div');
      note.style.marginTop = '6px';
      note.textContent = 'Still showing:';
      box.append(note);
      for (const text of left) {
        const line = document.createElement('div');
        line.style.color = '#ff9b9b';
        line.textContent = `• ${text}`;
        box.append(line);
      }
    }
    box.addEventListener('click', () => box.remove());
    document.body.append(box);
    setTimeout(() => box.remove(), left.length ? 15000 : 6000);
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

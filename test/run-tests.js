import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { chromium } from 'playwright';

const root = resolve(import.meta.dirname);
const project = resolve(root, '..');
const mime = { '.html': 'text/html', '.css': 'text/css', '.png': 'image/png', '.js': 'text/javascript' };
const server = createServer(async (request, response) => {
  const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
  const base = /^\/(?:vendor|icons)\/|^\/options\./.test(pathname) ? project : root;
  const file = resolve(base, `.${pathname}`);
  if (!file.startsWith(`${base}${sep}`) && file !== base) {
    response.writeHead(403).end();
    return;
  }
  try {
    const body = await readFile(file);
    response.writeHead(200, { 'content-type': `${mime[extname(file)] || 'application/octet-stream'}; charset=utf-8` });
    response.end(body);
  } catch {
    response.writeHead(404).end();
  }
});

await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
const address = server.address();
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const results = [];

const loadExtension = async (target, withProfile = false) => {
  const files = [
    'vendor/libphonenumber-max.js',
    'vendor/libphonenumber-examples.js',
    'locales.js',
    'data.js',
    'phone.js',
    'errors.js',
    ...(withProfile ? ['profiles.js'] : []),
    'toast.js',
    'fill.js',
  ];
  for (const file of files) await target.addScriptTag({ path: resolve(project, file) });
};

const reportText = (page) =>
  page.evaluate(() => document.getElementById('smart-filler-report').shadowRoot.textContent);

const openPage = async (path, settings = {}, withProfile = false, identity = undefined) => {
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${address.port}/${path}`);
  await page.evaluate(([value, person]) => {
    window.SmartFiller = { identity: person, settings: { locale: 'NP', voipProfile: false, fillWholePage: false, ...value } };
  }, [settings, identity]);
  await loadExtension(page, withProfile);
  await page.waitForSelector('#smart-filler-report', { timeout: 25000 });
  return page;
};

const queue = [];
const test = (name, run) => queue.push({ name, run });

const runTest = async ({ name, run }) => {
  let pass = false;
  let detail = '';
  try {
    pass = Boolean(await run());
  } catch (error) {
    detail = error.message;
  }
  return { name, status: pass ? 'PASS' : 'FAIL', detail };
};

const runQueue = async (workers) => {
  let next = 0;
  const work = async () => {
    while (next < queue.length) {
      const index = next;
      next += 1;
      results[index] = await runTest(queue[index]);
    }
  };
  await Promise.all(Array.from({ length: workers }, work));
};

test('Empty Tiptap editor is filled', async () => {
  const page = await openPage('tiptap.html');
  const result = await page.evaluate(() => window.editor.getText().length > 0);
  await page.close();
  return result;
});

test('Existing editor text is left untouched', async () => {
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${address.port}/tiptap.html`);
  await page.waitForFunction(() => Boolean(window.editor));
  await page.evaluate(() => window.editor.commands.setContent('<p>Existing text stays here.</p>'));
  const before = await page.evaluate(() => window.editor.getText());
  await page.evaluate(() => { window.SmartFiller = { settings: { locale: 'NP' } }; });
  await loadExtension(page);
  await page.waitForSelector('#smart-filler-report', { timeout: 5000 });
  const after = await page.evaluate(() => window.editor.getText());
  await page.close();
  return before === after;
});

test('Minimum 300 characters is met', async () => {
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${address.port}/tiptap.html`);
  await page.waitForFunction(() => Boolean(window.editor));
  await page.evaluate(() => {
    const error = document.createElement('p');
    error.id = 'editor-error';
    error.textContent = 'Minimum 300 characters';
    document.querySelector('main').append(error);
    window.editor.view.dom.setAttribute('aria-describedby', 'editor-error');
    window.editor.view.dom.setAttribute('aria-invalid', 'true');
    window.SmartFiller = { settings: { locale: 'NP' } };
  });
  await loadExtension(page);
  await page.waitForSelector('#smart-filler-report', { timeout: 5000 });
  const length = await page.evaluate(() => window.editor.getText().length);
  await page.close();
  return length >= 300;
});

test('Editor with 50 character limit stays within limit', async () => {
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${address.port}/tiptap.html`);
  await page.waitForFunction(() => Boolean(window.editor));
  await page.evaluate(() => {
    window.recreateEditor(50);
    window.SmartFiller = { settings: { locale: 'NP' } };
  });
  await loadExtension(page);
  await page.waitForSelector('#smart-filler-report', { timeout: 5000 });
  const length = await page.evaluate(() => window.editor.getText().length);
  await page.close();
  return length <= 50;
});

test('Editor content has at least two paragraphs', async () => {
  const page = await openPage('tiptap.html');
  const count = await page.locator('#editor .ProseMirror > p').count();
  await page.close();
  return count >= 2;
});

test('Character counter updates after fill', async () => {
  const page = await openPage('tiptap.html');
  await page.waitForFunction(() => Number(document.getElementById('counter').textContent.split('/')[0].trim()) > 0);
  const counter = await page.locator('#counter').textContent();
  await page.close();
  return /[1-9]\d*\s*\/\s*5000/.test(counter || '');
});

test('Two Tiptap editors are both filled', async () => {
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${address.port}/tiptap.html`);
  await page.waitForFunction(() => Boolean(window.editor));
  await page.evaluate(() => {
    const heading = document.createElement('h2');
    heading.textContent = 'Summary';
    const host = document.createElement('div');
    host.id = 'second-editor';
    document.querySelector('main').append(heading, host);
    window.secondEditor = window.createTestEditor(host);
    window.SmartFiller = { settings: { locale: 'NP' } };
  });
  await loadExtension(page);
  await page.waitForSelector('#smart-filler-report', { timeout: 5000 });
  const lengths = await page.evaluate(() => [window.editor.getText().length, window.secondEditor.getText().length]);
  await page.close();
  return lengths.every((length) => length > 0);
});

test('Autocomplete tokens produce OTP and card formats', async () => {
  const page = await openPage('forms.html');
  const values = await page.evaluate(() => [
    document.getElementById('otp').value,
    document.getElementById('card-number').value,
    document.getElementById('card-expiry').value,
  ]);
  await page.close();
  return /^\d{6}$/.test(values[0]) && values[1] === '4242424242424242' && /^\d{2}\/\d{2}$/.test(values[2]);
});

test('US locale produces a US phone and ZIP', async () => {
  const page = await openPage('forms.html', { locale: 'US' });
  const values = await page.evaluate(() => [
    document.getElementById('locale-phone').value,
    document.getElementById('locale-postal').value,
  ]);
  await page.close();
  return /^20255501\d{2}$/.test(values[0]) && /^\d{5}$/.test(values[1]);
});

test('Open shadow DOM input is filled', async () => {
  const page = await openPage('forms.html');
  const value = await page.evaluate(() => document.getElementById('shadow-host').shadowRoot.getElementById('shadow-name').value);
  await page.close();
  return Boolean(value);
});

test('Input combobox selects a listed option', async () => {
  const page = await openPage('forms.html');
  const value = await page.locator('#input-combobox').inputValue();
  await page.close();
  return ['Alpha Service', 'Beta Service'].includes(value);
});

test('Radix-style combobox selects an option', async () => {
  const page = await openPage('forms.html');
  const value = await page.locator('#radix-combobox').textContent();
  await page.close();
  return ['North', 'South'].includes(value?.trim() || '');
});

test('Native select receives an option', async () => {
  const page = await openPage('forms.html');
  const value = await page.locator('#native-select').inputValue();
  await page.close();
  return ['NP', 'US'].includes(value);
});

test('Same-origin iframe form is filled', async () => {
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${address.port}/forms.html`);
  const frame = page.frames().find((candidate) => candidate.parentFrame());
  await frame.evaluate(() => { window.SmartFiller = { settings: { locale: 'NP' } }; });
  await loadExtension(frame);
  await frame.waitForSelector('#smart-filler-report', { timeout: 5000 });
  const value = await frame.locator('#frame-name').inputValue();
  await page.close();
  return Boolean(value);
});

test('Focused form scope leaves other forms untouched', async () => {
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${address.port}/forms.html`);
  await page.locator('#plain-name').focus();
  await page.evaluate(() => { window.SmartFiller = { settings: { locale: 'NP', fillWholePage: false } }; });
  await loadExtension(page);
  await page.waitForSelector('#smart-filler-report', { timeout: 5000 });
  const values = await page.evaluate(() => [document.getElementById('plain-name').value, document.getElementById('second-name').value]);
  await page.close();
  return Boolean(values[0]) && values[1] === '';
});

test('VoIP profile values are absent when the profile is off', async () => {
  const page = await openPage('forms.html', { voipProfile: false });
  const values = await page.evaluate(() => [
    document.getElementById('broker').value,
    document.getElementById('did').value,
    document.getElementById('extension').value,
    Number(document.getElementById('sip-port').value),
    Number(document.getElementById('commission').value),
    Number(document.getElementById('payout').value),
    Number(document.getElementById('credit-limit').value),
    typeof window.SmartFiller.profileNumberRange,
  ]);
  await page.close();
  return values[0] !== 'localhost:9092' && !/^01\d{7}$/.test(values[1]) && !/^\d{3,4}$/.test(values[2]) && values[3] < 5060 && values[5] < 1000 && values[6] < 10000 && values[7] === 'undefined';
});

test('A number for every country is valid, including shared dial codes', async () => {
  const page = await openPage('phones.html');
  const failures = await page.evaluate(() => {
    const { SmartFiller: SF, libphonenumber: lib, libphonenumberExamples: examples } = window;
    return lib.getCountries().filter((country) => {
      const byIso = SF.phoneFor(country);
      const shown = SF.countryFromPicker(`+${lib.getCountryCallingCode(country)}`, '');
      const byDialCode = SF.phoneFor(shown);
      return (
        (examples[country] && !lib.isValidPhoneNumber(byIso, country)) ||
        !lib.isValidPhoneNumber(byDialCode, country)
      );
    });
  });
  await page.close();
  if (failures.length) throw new Error(failures.join(', '));
  return true;
});

test('Phone numbers follow the country code beside each field', async () => {
  const page = await openPage('phones.html');
  const failures = await page.evaluate(() =>
    [...document.querySelectorAll('[data-expected]')]
      .filter((input) => !window.libphonenumber.isValidPhoneNumber(input.value, input.dataset.expected))
      .map((input) => `${input.id}=${input.value}`),
  );
  await page.close();
  if (failures.length) throw new Error(failures.join(', '));
  return true;
});

test('A phone number that suits its country code is kept', async () => {
  const page = await openPage('phones.html');
  const value = await page.locator('#kept').inputValue();
  await page.close();
  return value === '9812345678';
});

test('A phone number is replaced when the country code changes during the fill', async () => {
  const page = await openPage('phones.html');
  const result = await page.evaluate(() => {
    const input = document.getElementById('linked');
    return [
      document.getElementById('linked-code').textContent,
      window.libphonenumber.isValidPhoneNumber(input.value, 'AE'),
      document.getElementById('linked-error').textContent,
    ];
  });
  await page.close();
  return result[0] === '+971' && result[1] && result[2] === '';
});

test('Card and email fields beside a country code are not treated as phones', async () => {
  const page = await openPage('phones.html');
  const values = await page.evaluate(() => [
    document.getElementById('card').value,
    document.getElementById('email').value,
  ]);
  await page.close();
  return values[0] === '4242424242424242' && values[1].includes('@');
});

const valuesOf = (page, ids) =>
  page.evaluate((list) => list.map((id) => document.getElementById(id).value), ids);

test('Confirm password repeats the new password', async () => {
  const page = await openPage('details.html');
  const [current, fresh, confirm] = await valuesOf(page, ['current', 'fresh', 'confirm']);
  await page.close();
  return Boolean(fresh) && fresh === confirm && current !== fresh;
});

test('Confirm password follows a new password that was corrected', async () => {
  const page = await openPage('details.html?strict');
  const [fresh, confirm] = await valuesOf(page, ['fresh', 'confirm']);
  await page.close();
  return /^[a-z0-9]{14,}$/i.test(fresh) && fresh === confirm;
});

for (const mode of ['modal', 'hidden', 'native']) {
  test(`Fields behind an open dialog stay empty (${mode})`, async () => {
    const page = await openPage(`dialogs.html?${mode}`);
    const [behind, inside] = await valuesOf(page, ['behind', mode === 'native' ? 'native-name' : 'aria-name']);
    const files = await page.evaluate(() => document.getElementById('behind-file').files.length);
    await page.close();
    return behind === '' && files === 0 && Boolean(inside);
  });
}

test('A dialog that is not modal leaves the page available', async () => {
  const page = await openPage('dialogs.html?open');
  const values = await valuesOf(page, ['behind', 'aria-name']);
  await page.close();
  return values.every(Boolean);
});

test('The report can be used inside a native modal dialog', async () => {
  const page = await openPage('dialogs.html?native');
  await page.locator('#smart-filler-report button', { hasText: 'Undo' }).click({ timeout: 3000 });
  const [inside] = await valuesOf(page, ['native-name']);
  await page.close();
  return inside === '';
});

test('Country, state and currency dropdowns match the locale', async () => {
  const outcomes = [];
  for (const [locale, country, state, currency] of [
    ['NP', '3', 'b', 'NPR'],
    ['US', '6', 'c', 'USD'],
  ]) {
    const page = await openPage('details.html', { locale });
    const values = await valuesOf(page, ['country', 'state']);
    const text = await page.locator('#currency').textContent();
    outcomes.push(values[0] === country && values[1] === state && text.startsWith(currency));
    await page.close();
  }
  return outcomes.every(Boolean);
});

test('Checkbox setting ticks all, required only or none', async () => {
  const outcomes = [];
  for (const [checkboxes, expected] of [
    ['all', 'true,true,true'],
    ['required', 'false,true,false'],
    ['none', 'false,false,false'],
  ]) {
    const page = await openPage('details.html', { checkboxes });
    const state = await page.evaluate(() =>
      [
        document.getElementById('optional').checked,
        document.getElementById('required').checked,
        document.getElementById('switch').getAttribute('aria-checked'),
      ].join(','),
    );
    outcomes.push(state === expected);
    await page.close();
  }
  return outcomes.every(Boolean);
});

test('Random checkbox setting is the default, varies and always ticks required ones', async () => {
  const seen = new Set();
  for (let run = 0; run < 12; run += 1) {
    const page = await openPage('details.html');
    const state = await page.evaluate(() => ({
      optional: document.getElementById('optional').checked,
      required: document.getElementById('required').checked,
      toggle: document.getElementById('switch').getAttribute('aria-checked') === 'true',
    }));
    await page.close();
    if (!state.required || !(state.optional || state.toggle)) return false;
    seen.add(`${state.optional},${state.toggle}`);
  }
  return seen.size > 1;
});

test('Country code text fields get a dial code or a country code', async () => {
  const page = await openPage('details.html');
  const values = await valuesOf(page, ['dial', 'iso']);
  const phone = await page.evaluate(() =>
    window.libphonenumber.isValidPhoneNumber(document.getElementById('dial-phone').value, 'NP'),
  );
  await page.close();
  return values[0] === '+977' && values[1] === 'NP' && phone;
});

test('Phone fields that hold or ask for a dial code get the full number', async () => {
  const page = await openPage('details.html');
  const values = await valuesOf(page, ['prefilled', 'full', 'stated', 'complete']);
  const valid = await page.evaluate((list) => list.map((value) => window.libphonenumber.isValidPhoneNumber(value)), values);
  await page.close();
  return (
    valid.every(Boolean) &&
    values[0].startsWith('+977') &&
    values[1].startsWith('+1') &&
    values[2].startsWith('+977') &&
    values[3] === '+971501234567'
  );
});

test('Week and year follow the current date', async () => {
  const page = await openPage('details.html');
  const [week, year] = await valuesOf(page, ['week', 'year']);
  const known = await page.evaluate(() =>
    ['2026-12-31', '2027-01-01', '2027-01-04', '2024-12-30'].map((date) => window.SmartFiller.weekOf(date)).join(),
  );
  await page.close();
  const now = new Date().getFullYear();
  return (
    known === '2026-W53,2026-W53,2027-W01,2025-W01' &&
    [now, now + 1].includes(Number(week.slice(0, 4))) &&
    Number(year) <= now
  );
});

test('Undo restores the previous values', async () => {
  const page = await openPage('details.html');
  const filled = await valuesOf(page, ['fresh', 'typed-email', 'country']);
  await page.locator('#smart-filler-report button', { hasText: 'Undo' }).click();
  const values = await valuesOf(page, ['fresh', 'typed-email', 'country', 'prefilled']);
  const toggles = await page.evaluate(() => [
    document.getElementById('optional').checked,
    document.getElementById('switch').getAttribute('aria-checked'),
  ]);
  const message = await reportText(page);
  await page.close();
  return (
    filled.every(Boolean) &&
    values.join('|') === '|not an email||+977' &&
    toggles.join() === 'false,false' &&
    /1 dropdown, date, radio or editor change could not be undone/.test(message)
  );
});

test('Undo empties an editor that was empty', async () => {
  const page = await openPage('tiptap.html');
  await page.locator('#smart-filler-report button', { hasText: 'Undo' }).click();
  await page.waitForFunction(() => window.editor.getText().trim() === '', null, { timeout: 3000 });
  await page.close();
  return true;
});

test('An error in the report leads to its field', async () => {
  const page = await openPage('details.html');
  await page.locator('#smart-filler-report button', { hasText: 'Enter a valid email address' }).click();
  const focused = await page.evaluate(() => document.activeElement.id);
  const open = await page.locator('#smart-filler-report').count();
  await page.close();
  return focused === 'typed-email' && open === 1;
});

test('A supplied person is used for the fill', async () => {
  const page = await openPage('forms.html', {}, false, {
    first: 'Sita',
    last: 'Rai',
    tag: 111,
    email: 'sita.rai111@example.com',
    company: 'Rai Traders',
    password: 'Test@123456',
  });
  const [email] = await valuesOf(page, ['plain-email']);
  await page.close();
  return email === 'sita.rai111@example.com';
});

const pickerResults = async (settings) => {
  const page = await openPage('dates.html', settings);
  const pickers = await page.evaluate(() => window.pickers.map(({ name, state }) => ({ name, ...state, text: state.read() })));
  const report = await reportText(page);
  await page.close();
  return { pickers, report };
};

test('Date pickers of every kind get valid dates', async () => {
  const { pickers, report } = await pickerResults();
  const failures = pickers
    .filter(({ name }) => name !== 'broken')
    .filter(({ applied, range, open }) => open || applied.length !== (range ? 2 : 1) || (range && applied[0] >= applied[1]))
    .map(({ name, applied, open }) => `${name}: ${applied} ${open ? 'open' : ''}`);
  if (failures.length) throw new Error(failures.join('; '));
  return pickers.length === 9 && !/trip validity/i.test(report);
});

test('A date picker that cannot be filled is closed and reported', async () => {
  const { pickers, report } = await pickerResults();
  const broken = pickers.find(({ name }) => name === 'broken');
  return !broken.open && broken.applied.length === 0 && /Could not fill: broken validity/.test(report);
});

test('Text fields with a date format get a date in that format', async () => {
  const page = await openPage('dates.html');
  const [single, range, numeric] = await page.evaluate(() =>
    ['typed-single', 'typed-range', 'typed-iso'].map((id) => document.getElementById(id).value),
  );
  await page.close();
  return (
    /^\d{2}\/\d{2}\/\d{4}$/.test(single) && /^\d{2}\/\d{2}\/\d{2} - \d{2}\/\d{2}\/\d{2}$/.test(range) && /^\d{4}-\d{2}-\d{2}$/.test(numeric)
  );
});

test('The toast shows separate counts and closes with its button', async () => {
  const page = await openPage('forms.html');
  const text = await reportText(page);
  await page.locator('#smart-filler-report').getByRole('button', { name: 'Close' }).click();
  const open = await page.locator('#smart-filler-report').count();
  await page.close();
  return /Form filled.*[1-9]\d* filled0 fixed/.test(text) && open === 0;
});

test('The toast counts the errors that are left', async () => {
  const page = await openPage('details.html');
  const text = await reportText(page);
  await page.close();
  return /^1 error left/.test(text);
});

test('Red status chips in a table are not errors', async () => {
  const page = await openPage('table.html', { checkboxes: 'required' });
  const text = await reportText(page);
  const checked = await page.evaluate(() => document.getElementById('blocked').checked);
  await page.close();
  if (/Assigned|Blocked/.test(text) || checked) throw new Error(`${text} checked: ${checked}`);
  return /^1 error left/.test(text) && /Rate is not accepted/.test(text);
});

test('The toast follows the system theme and ignores page styles', async () => {
  const backgrounds = [];
  for (const colorScheme of ['light', 'dark']) {
    const page = await browser.newPage({ colorScheme });
    await page.goto(`http://127.0.0.1:${address.port}/forms.html`);
    await page.addStyleTag({ content: 'div, button { position: static !important; background: red !important; padding: 40px !important; }' });
    await loadExtension(page);
    await page.waitForSelector('#smart-filler-report', { timeout: 25000 });
    backgrounds.push(
      await page.evaluate(() => {
        const host = document.getElementById('smart-filler-report');
        const outer = getComputedStyle(host);
        const inner = getComputedStyle(host.shadowRoot.querySelector('.toast'));
        return [outer.position, outer.backgroundColor, outer.padding, inner.backgroundColor].join(' ');
      }),
    );
    await page.close();
  }
  const outer = 'fixed rgba(0, 0, 0, 0) 0px';
  return backgrounds.join('|') === `${outer} rgb(255, 255, 255)|${outer} rgb(28, 28, 31)`;
});

test('The toast closes after 15 seconds with errors and 4 seconds without', async () => {
  const outcomes = [];
  for (const [path, title, expected] of [
    ['details.html', /^1 error left/, 15000],
    ['forms.html', /^Form filled/, 4000],
  ]) {
    const page = await browser.newPage();
    await page.addInitScript(() => {
      const original = window.setTimeout;
      window.closeDelays = [];
      window.setTimeout = (run, delay, ...rest) => {
        if (delay < 4000) return original(run, delay, ...rest);
        window.closeDelays.push(delay);
        return original(run, 1000, ...rest);
      };
    });
    await page.goto(`http://127.0.0.1:${address.port}/${path}`);
    await loadExtension(page);
    await page.waitForSelector('#smart-filler-report', { timeout: 25000 });
    const text = await reportText(page);
    await page.waitForSelector('#smart-filler-report', { state: 'detached', timeout: 5000 });
    const delays = await page.evaluate(() => window.closeDelays);
    outcomes.push(title.test(text) && delays.join() === String(expected));
    await page.close();
  }
  return outcomes.every(Boolean);
});

test('The options page shows saved settings and saves changes', async () => {
  const page = await browser.newPage();
  await page.addInitScript(() => {
    window.saved = { locale: 'IN', voipProfile: true, fillWholePage: false, checkboxes: 'required', keepPerson: false };
    window.chrome = {
      storage: { sync: { get: (defaults, done) => done({ ...defaults, ...window.saved }), set: (value) => (window.saved = value) } },
      commands: { getAll: (done) => done([{ name: '_execute_action', shortcut: 'Alt+Shift+F' }]) },
    };
  });
  await page.goto(`http://127.0.0.1:${address.port}/options.html`);
  const shown = [
    await page.getByLabel('Country').inputValue(),
    await page.getByLabel('Telecom values').isChecked(),
    await page.getByLabel('Checkboxes and switches').inputValue(),
    (await page.locator('header p').textContent()).includes('press Alt+Shift+F or click the extension icon to fill it'),
  ];
  await page.getByLabel('Country').selectOption('US');
  await page.getByLabel('Keep using the same person').check();
  await page.getByLabel('Always fill the whole page').check();
  await page.getByLabel('Checkboxes and switches').selectOption('none');
  await page.getByLabel('Telecom values').uncheck();
  const saved = await page.evaluate(() => window.saved);
  await page.close();
  return (
    shown.join() === 'IN,true,required,true' &&
    saved.locale === 'US' &&
    saved.keepPerson &&
    saved.fillWholePage &&
    saved.checkboxes === 'none' &&
    !saved.voipProfile
  );
});

const openWidgets = async () => {
  const page = await openPage('widgets.html');
  const state = await page.evaluate(() => ({
    picked: window.picked,
    picks: window.picks,
    values: Object.fromEntries(['start', 'birth', 'moment', 'readonly', 'kept'].map((id) => [id, document.getElementById(id).value])),
    openCalendars: document.querySelectorAll('.react-datepicker').length,
  }));
  return { page, state };
};

test('React Select fields are filled once, also when options need typing', async () => {
  const { page, state } = await openWidgets();
  await page.close();
  return (
    state.picked.subjects?.length === 1 &&
    state.picks.subjects === 1 &&
    Boolean(state.picked.state?.value) &&
    state.picks.state === 1
  );
});

test('React Select fields that already have a choice are kept', async () => {
  const { page, state } = await openWidgets();
  await page.close();
  return !('chosen' in state.picked) && !('chosen-many' in state.picked);
});

test('Date pickers that show today by default get another date', async () => {
  const { page, state } = await openWidgets();
  await page.close();
  const { start, birth, moment, readonly, kept } = state.values;
  const now = new Date();
  const isToday = (text) => new Date(text).toDateString() === now.toDateString();
  const age = now.getFullYear() - new Date(birth).getFullYear();
  const problems = [
    !/^\d{2}\/\d{2}\/\d{4}$/.test(start) || isToday(start) ? `start ${start}` : '',
    !/^\d{2} [A-Z][a-z]{2} \d{4}$/.test(birth) || age < 18 ? `birth ${birth}` : '',
    !/^[A-Z][a-z]+ \d{1,2}, \d{4} \d{1,2}:\d{2} [AP]M$/.test(moment) || isToday(moment) ? `moment ${moment}` : '',
    isToday(readonly) ? `readonly ${readonly}` : '',
    kept !== '05/17/2020' || 'kept' in state.picked ? `kept ${kept}` : '',
    ['start', 'birth', 'moment', 'readonly'].every((name) => name in state.picked) ? '' : 'picker state not updated',
    state.openCalendars ? 'calendar left open' : '',
  ].filter(Boolean);
  if (problems.length) throw new Error(problems.join('; '));
  return true;
});

test('Undo restores a default date', async () => {
  const { page, state } = await openWidgets();
  await page.locator('#smart-filler-report button', { hasText: 'Undo' }).click();
  const [start] = await valuesOf(page, ['start']);
  await page.close();
  return start !== state.values.start && new Date(start).toDateString() === new Date().toDateString();
});

test('Default dates are recognised in common formats only when they are today', async () => {
  const page = await openPage('forms.html');
  const results = await page.evaluate(() => {
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const [y, m, d] = [now.getFullYear(), pad(now.getMonth() + 1), pad(now.getDate())];
    const replace = window.SmartFiller.replaceTodaysDate;
    return [
      replace(`${y}-${m}-${d}`, '2030-02-28'),
      replace(`${y}-${m}-${d}T10:30`, '2030-02-28'),
      replace(`${d}.${m}.${y}`, '2030-02-28'),
      replace(`${y - 1}-${m}-${d}`, '2030-02-28'),
      replace(`${y}-${m}-${d} report`, '2030-02-28'),
      replace('', '2030-02-28'),
    ];
  });
  await page.close();
  return results.join('|') === '2030-02-28|2030-02-28T10:30|28.02.2030|||';
});

test('Search boxes stay empty unless the form requires them', async () => {
  const page = await openPage('details.html');
  const [search, required] = await valuesOf(page, ['searchBox', 'required-search']);
  await page.close();
  return search === '' && Boolean(required);
});

await runQueue(4);
await browser.close();
await new Promise((resolveClose) => server.close(resolveClose));
process.stdout.write('Test name | Result\n');
process.stdout.write('--- | ---\n');
for (const result of results) process.stdout.write(`${result.name} | ${result.status}${result.detail ? ` (${result.detail})` : ''}\n`);
if (results.some((result) => result.status === 'FAIL')) process.exitCode = 1;

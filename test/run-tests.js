import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { chromium } from 'playwright';

const root = resolve(import.meta.dirname);
const project = resolve(root, '..');
const mime = { '.html': 'text/html', '.js': 'text/javascript' };
const server = createServer(async (request, response) => {
  const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
  const base = pathname.startsWith('/vendor/') ? project : root;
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
    'fill.js',
  ];
  for (const file of files) await target.addScriptTag({ path: resolve(project, file) });
};

const openPage = async (path, settings = {}, withProfile = false) => {
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${address.port}/${path}`);
  await page.evaluate((value) => {
    window.SmartFiller = { settings: { locale: 'NP', voipProfile: false, fillWholePage: false, ...value } };
  }, settings);
  await loadExtension(page, withProfile);
  await page.waitForSelector('#smart-filler-report', { timeout: 5000 });
  return page;
};

const test = async (name, run) => {
  let pass = false;
  let detail = '';
  try {
    pass = Boolean(await run());
  } catch (error) {
    detail = error.message;
  }
  results.push({ name, status: pass ? 'PASS' : 'FAIL', detail });
};

await test('Empty Tiptap editor is filled', async () => {
  const page = await openPage('tiptap.html');
  const result = await page.evaluate(() => window.editor.getText().length > 0);
  await page.close();
  return result;
});

await test('Existing editor text is left untouched', async () => {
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

await test('Minimum 300 characters is met', async () => {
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

await test('Editor with 50 character limit stays within limit', async () => {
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

await test('Editor content has at least two paragraphs', async () => {
  const page = await openPage('tiptap.html');
  const count = await page.locator('#editor .ProseMirror > p').count();
  await page.close();
  return count >= 2;
});

await test('Character counter updates after fill', async () => {
  const page = await openPage('tiptap.html');
  await page.waitForFunction(() => Number(document.getElementById('counter').textContent.split('/')[0].trim()) > 0);
  const counter = await page.locator('#counter').textContent();
  await page.close();
  return /[1-9]\d*\s*\/\s*5000/.test(counter || '');
});

await test('Two Tiptap editors are both filled', async () => {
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

await test('Autocomplete tokens produce OTP and card formats', async () => {
  const page = await openPage('forms.html');
  const values = await page.evaluate(() => [
    document.getElementById('otp').value,
    document.getElementById('card-number').value,
    document.getElementById('card-expiry').value,
  ]);
  await page.close();
  return /^\d{6}$/.test(values[0]) && values[1] === '4242424242424242' && /^\d{2}\/\d{2}$/.test(values[2]);
});

await test('US locale produces a US phone and ZIP', async () => {
  const page = await openPage('forms.html', { locale: 'US' });
  const values = await page.evaluate(() => [
    document.getElementById('locale-phone').value,
    document.getElementById('locale-postal').value,
  ]);
  await page.close();
  return /^20255501\d{2}$/.test(values[0]) && /^\d{5}$/.test(values[1]);
});

await test('Open shadow DOM input is filled', async () => {
  const page = await openPage('forms.html');
  const value = await page.evaluate(() => document.getElementById('shadow-host').shadowRoot.getElementById('shadow-name').value);
  await page.close();
  return Boolean(value);
});

await test('Input combobox selects a listed option', async () => {
  const page = await openPage('forms.html');
  const value = await page.locator('#input-combobox').inputValue();
  await page.close();
  return ['Alpha Service', 'Beta Service'].includes(value);
});

await test('Radix-style combobox selects an option', async () => {
  const page = await openPage('forms.html');
  const value = await page.locator('#radix-combobox').textContent();
  await page.close();
  return ['North', 'South'].includes(value?.trim() || '');
});

await test('Native select receives an option', async () => {
  const page = await openPage('forms.html');
  const value = await page.locator('#native-select').inputValue();
  await page.close();
  return ['NP', 'US'].includes(value);
});

await test('Same-origin iframe form is filled', async () => {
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

await test('Focused form scope leaves other forms untouched', async () => {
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

await test('VoIP profile values are absent when the profile is off', async () => {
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

await test('A number for every country is valid, including shared dial codes', async () => {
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

await test('Phone numbers follow the country code beside each field', async () => {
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

await test('A phone number that suits its country code is kept', async () => {
  const page = await openPage('phones.html');
  const value = await page.locator('#kept').inputValue();
  await page.close();
  return value === '9812345678';
});

await test('A phone number is replaced when the country code changes during the fill', async () => {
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

await test('Card and email fields beside a country code are not treated as phones', async () => {
  const page = await openPage('phones.html');
  const values = await page.evaluate(() => [
    document.getElementById('card').value,
    document.getElementById('email').value,
  ]);
  await page.close();
  return values[0] === '4242424242424242' && values[1].includes('@');
});

await browser.close();
await new Promise((resolveClose) => server.close(resolveClose));
process.stdout.write('Test name | Result\n');
process.stdout.write('--- | ---\n');
for (const result of results) process.stdout.write(`${result.name} | ${result.status}${result.detail ? ` (${result.detail})` : ''}\n`);
if (results.some((result) => result.status === 'FAIL')) process.exitCode = 1;

(() => {
  const SF = (globalThis.SmartFiller = globalThis.SmartFiller || {});

  const STYLES = `
    :host {
      all: initial !important;
      --surface: #ffffff;
      --text: #18181b;
      --muted: #63636e;
      --line: #e4e4e7;
      --hover: #f4f4f5;
      --success: #15803d;
      --success-soft: #dcfce7;
      --warning: #b45309;
      --warning-soft: #fef3c7;
      --error: #b91c1c;
      --focus: #2563eb;
      position: fixed !important;
      right: 16px !important;
      bottom: 16px !important;
      z-index: 2147483647 !important;
      width: min(340px, calc(100vw - 32px)) !important;
      pointer-events: auto !important;
      cursor: pointer;
    }
    @media (prefers-color-scheme: dark) {
      :host {
        --surface: #1c1c1f;
        --text: #fafafa;
        --muted: #a1a1aa;
        --line: #3a3a40;
        --hover: #2a2a2f;
        --success: #4ade80;
        --success-soft: #143d24;
        --warning: #fbbf24;
        --warning-soft: #45300b;
        --error: #fca5a5;
        --focus: #60a5fa;
      }
    }
    * { box-sizing: border-box; }
    .toast {
      padding: 14px;
      border: 1px solid var(--line);
      border-radius: 12px;
      background: var(--surface);
      color: var(--text);
      font: 13px/18px system-ui, sans-serif;
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.18);
    }
    .header { display: flex; align-items: center; gap: 10px; }
    .icon {
      display: grid;
      place-items: center;
      flex: none;
      width: 32px;
      height: 32px;
      border-radius: 50%;
      background: var(--success-soft);
      color: var(--success);
    }
    .icon.warning { background: var(--warning-soft); color: var(--warning); }
    .heading { flex: 1; min-width: 0; }
    .title { font-size: 14px; line-height: 20px; font-weight: 600; }
    .name { color: var(--muted); font-size: 12px; line-height: 16px; }
    button {
      border: 0;
      background: transparent;
      color: inherit;
      font: inherit;
      cursor: pointer;
    }
    button:hover { background: var(--hover); }
    button:focus-visible { outline: 2px solid var(--focus); outline-offset: 1px; }
    .close {
      display: grid;
      place-items: center;
      flex: none;
      align-self: flex-start;
      width: 28px;
      height: 28px;
      padding: 0;
      border-radius: 6px;
      color: var(--muted);
    }
    .counts { display: flex; gap: 16px; margin-top: 12px; color: var(--muted); }
    .counts strong { color: var(--text); font-weight: 600; font-variant-numeric: tabular-nums; }
    .errors {
      max-height: 240px;
      margin: 10px -8px 0;
      padding-top: 6px;
      border-top: 1px solid var(--line);
      overflow-y: auto;
    }
    .error {
      display: block;
      width: 100%;
      padding: 6px 8px;
      border-radius: 6px;
      color: var(--error);
      text-align: left;
      overflow-wrap: anywhere;
    }
    .error:focus-visible { outline-offset: -2px; }
    .note { margin-top: 10px; color: var(--muted); }
    .undo {
      margin-top: 12px;
      padding: 6px 12px;
      border: 1px solid var(--line);
      border-radius: 8px;
      font-weight: 600;
    }
  `;

  const ICONS = {
    success: 'M5 12.5l4.5 4.5L19 7.5',
    warning: 'M12 6.5v7M12 17.5v.01',
    close: 'M7 7l10 10M17 7L7 17',
  };

  const element = (tag, className, ...children) => {
    const node = document.createElement(tag);
    node.className = className;
    node.append(...children);
    return node;
  };

  const icon = (name, size) => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    const attributes = {
      viewBox: '0 0 24 24',
      width: size,
      height: size,
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': 2.5,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
    };
    for (const [key, value] of Object.entries(attributes)) svg.setAttribute(key, value);
    path.setAttribute('d', ICONS[name]);
    svg.append(path);
    return svg;
  };

  const button = (className, onClick, ...children) => {
    const node = element('button', className, ...children);
    node.type = 'button';
    node.addEventListener('click', (event) => {
      event.stopPropagation();
      onClick();
    });
    return node;
  };

  const count = (value, label) => element('span', '', element('strong', '', String(value)), ` ${label}`);

  const titleFor = ({ filled, fixed, errors }) => {
    if (errors.length) return `${errors.length} error${errors.length === 1 ? '' : 's'} left`;
    return filled || fixed ? 'Form filled' : 'Nothing to fill';
  };

  SF.createToast = (id) => {
    const host = document.createElement('div');
    host.id = id;
    const root = host.attachShadow({ mode: 'open' });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(STYLES);
    root.adoptedStyleSheets = [sheet];
    const toast = element('div', 'toast');
    toast.setAttribute('role', 'status');
    root.append(toast);

    const close = () => host.remove();
    host.addEventListener('click', close);
    host.addEventListener('pointerdown', (event) => event.stopPropagation());
    host.addEventListener('mousedown', (event) => {
      event.stopPropagation();
      event.preventDefault();
    });

    const header = (tone, title) => {
      const closeButton = button('close', close, icon('close', 16));
      closeButton.setAttribute('aria-label', 'Close');
      return element(
        'div',
        'header',
        element('div', `icon ${tone}`, icon(tone, 18)),
        element('div', 'heading', element('div', 'title', title), element('div', 'name', 'Smart Filler')),
        closeButton,
      );
    };

    const showResult = ({ filled, fixed, errors, onJump, onUndo }) => {
      toast.replaceChildren(
        header(errors.length ? 'warning' : 'success', titleFor({ filled, fixed, errors })),
        element('div', 'counts', count(filled, 'filled'), count(fixed, 'fixed')),
      );
      if (errors.length) {
        toast.append(element('div', 'errors', ...errors.map(({ text, el }) => button('error', () => onJump(el), text))));
      }
      if (onUndo) toast.append(button('undo', onUndo, 'Undo'));
    };

    const showUndone = (missed) => {
      toast.replaceChildren(header('success', 'Previous values restored'));
      if (missed) {
        toast.append(
          element('div', 'note', `${missed} dropdown, date, radio or editor change${missed === 1 ? '' : 's'} could not be undone.`),
        );
      }
    };

    return { host, close, showResult, showUndone };
  };
})();

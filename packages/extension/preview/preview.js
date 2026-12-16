/**
 * Fox Pilot - Popup preview
 *
 * Render popup.html in one frame per scenario and theme. Each frame gets the
 * HTML of the popup with a <base> element (so that popup.css, popup.js and
 * the icon load from src/popup/), the scenario, and mock.js before popup.js.
 */

const POPUP_URL = new URL('../src/popup/', window.location.href);
const MOCK_URL = new URL('mock.js', window.location.href);
const THEMES = ['light', 'dark'];

const sessions = {
  group: {
    id: 'docs-review',
    name: 'docs-review',
    anonymous: false,
    tabMode: 'group',
    container: null,
    agentTabId: 101,
    tabTitle: 'Fox Pilot: remote browser control for coding agents',
    tabUrl: 'https://github.com/studiometa/fox-pilot#readme',
    windowId: 1,
  },
  window: {
    id: 'anonymous:3f9c2a77-1d2e-4c55-9a0b-6f1e2d3c4b5a',
    name: 'anonymous 3f9c2a',
    anonymous: true,
    tabMode: 'window',
    container: 'Fox Pilot Temporary',
    agentTabId: 205,
    tabTitle: 'Checkout · Example Shop',
    tabUrl: 'https://shop.example.com/checkout/shipping?step=2&country=fr',
    windowId: 12,
  },
};

const connected = { connected: true, hostVersion: '0.4.1', endpoint: 'ws://127.0.0.1:9222' };

const scenarios = [
  {
    id: 'sessions',
    title: 'Connected, two sessions',
    description: 'One session in a tab group, one anonymous session in a window with a container.',
    scenario: { ...connected, sessions: [sessions.group, sessions.window] },
  },
  {
    id: 'empty',
    title: 'Connected, no session',
    description: 'The native host runs, no agent is connected.',
    scenario: { ...connected, sessions: [] },
  },
  {
    id: 'disconnected',
    title: 'Disconnected',
    description: 'No native host: version and address are unknown. Reconnect connects the mock.',
    scenario: { connected: false, sessions: [] },
  },
  {
    id: 'approval',
    title: 'Approval pending',
    description:
      'The agent waits for an answer; without one, the mock denies it after the countdown.',
    scenario: {
      ...connected,
      sessions: [sessions.group],
      confirmations: [
        {
          action: 'evaluate',
          detail: 'run JavaScript on github.com: document.title',
          expiresIn: 17_000,
        },
      ],
    },
  },
  {
    id: 'security',
    title: 'Security settings',
    description: 'Security section open, with an allowlist and policies.',
    scenario: {
      ...connected,
      sessions: [sessions.group],
      openSecurity: true,
      storage: {
        agentTabMode: 'window',
        securitySettings: {
          allowedDomains: ['example.com', 'docs.example.org'],
          contentBoundaries: true,
          policy: { evaluate: 'confirm', upload: 'deny', newDomain: 'allow' },
        },
      },
    },
  },
];

/**
 * Escape a value for a <script> element
 * @param {unknown} value
 * @returns {string}
 */
function toScriptJson(value) {
  return JSON.stringify(value).replaceAll('<', String.raw`\u003c`);
}

/**
 * Get the HTML of the popup for a frame
 * @param {string} popupHtml
 * @param {object} options
 * @returns {string}
 */
function getFrameHtml(popupHtml, options) {
  const head = [
    `<base href="${POPUP_URL.href}">`,
    `<script>window.foxPilotPreview = ${toScriptJson(options)};</script>`,
    `<script src="${MOCK_URL.href}"></script>`,
  ].join('');
  return popupHtml.replace(/<head>/i, `<head>${head}`);
}

/**
 * Fit the height of a frame to its content
 * @param {HTMLIFrameElement} frame
 */
function fitFrame(frame) {
  const doc = frame.contentDocument;
  if (!doc || !doc.body) {
    return;
  }
  const resize = () => {
    frame.style.height = `${Math.ceil(doc.body.getBoundingClientRect().height)}px`;
  };
  new frame.contentWindow.ResizeObserver(resize).observe(doc.body);
  resize();
}

/**
 * Render a scenario
 * @param {string} popupHtml
 * @param {object} entry
 * @param {HTMLTemplateElement} template
 * @returns {HTMLElement}
 */
function renderScenario(popupHtml, entry, template) {
  const section = template.content.firstElementChild.cloneNode(true);
  section.id = entry.id;
  section.querySelector('.scenario-title').textContent = entry.title;
  section.querySelector('.scenario-description').textContent = entry.description;
  const frames = section.querySelector('.frames');
  const logList = section.querySelector('.log-list');
  const logCount = section.querySelector('.log-count');

  const load = () => {
    logList.replaceChildren();
    logCount.textContent = '0';
    frames.replaceChildren(
      ...THEMES.map((theme) => {
        const figure = document.createElement('figure');
        figure.className = 'frame';
        const caption = document.createElement('figcaption');
        caption.textContent = theme;
        const frame = document.createElement('iframe');
        frame.title = `${entry.title}, ${theme} theme`;
        frame.dataset.theme = theme;
        frame.addEventListener('load', () => fitFrame(frame));
        frame.srcdoc = getFrameHtml(popupHtml, {
          frame: `${entry.id}/${theme}`,
          theme,
          scenario: entry.scenario,
        });
        figure.append(caption, frame);
        return figure;
      }),
    );
  };

  section.querySelector('.scenario-reset').addEventListener('click', load);
  /**
   * Add a line to the log of the scenario
   * @param {string} theme
   * @param {string} text
   */
  section.log = (theme, text) => {
    const item = document.createElement('li');
    item.textContent = `[${theme}] ${text}`;
    logList.append(item);
    logCount.textContent = String(logList.children.length);
  };
  load();
  return section;
}

/**
 * Render all scenarios, and show the log messages of the frames
 */
async function main() {
  const response = await fetch(new URL('popup.html', POPUP_URL));
  const popupHtml = await response.text();
  const template = document.querySelector('#scenarioTemplate');
  const container = document.querySelector('#scenarios');
  const sections = new Map();
  for (const entry of scenarios) {
    const section = renderScenario(popupHtml, entry, template);
    sections.set(entry.id, section);
    container.append(section);
  }

  window.addEventListener('message', (event) => {
    const { data } = event;
    if (event.origin !== window.location.origin || !data || data.source !== 'fox-pilot-preview') {
      return;
    }
    const [id, theme] = String(data.frame).split('/');
    const section = sections.get(id);
    if (section) {
      section.log(theme, data.text);
    }
  });
}

main();

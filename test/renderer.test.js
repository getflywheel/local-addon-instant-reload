/**
 * Built-artifact contract tests for the compiled renderer entry point (`lib/renderer.js`).
 *
 * Exercises real `@getflywheel/local-components`, React, Redux, and Apollo in jsdom
 * while mocking only Electron and the Local host runtime.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const React = require('react');
const ReactDOM = require('react-dom');
const { act, Simulate } = require('react-dom/test-utils');
const electron = require('electron');
const localRenderer = require('@getflywheel/local/renderer');

// Create a temporary GraphQL config so localGraphQLClient loads cleanly without errors.
const userDataPath = fs.mkdtempSync(path.join(os.tmpdir(), 'instant-reload-renderer-test-'));
fs.writeFileSync(
	path.join(userDataPath, 'graphql-connection-info.json'),
	JSON.stringify({
		url: 'http://localhost:4000/graphql',
		subscriptionUrl: 'ws://localhost:4000/graphql',
		authToken: 'test-token',
	}),
	'utf8',
);
process.electronPaths = { userDataPath };

// Inert in-memory WebSocket so subscriptions-transport-ws connects cleanly and
// clears its connect timeout without opening network sockets or reconnect timers.
class FakeWebSocket {
	constructor(url, protocols) {
		this.url = url;
		this.protocols = protocols;
		this.readyState = FakeWebSocket.OPEN;
		this.onopen = null;
		this.onclose = null;
		this.onerror = null;
		this.onmessage = null;

		Promise.resolve().then(() => {
			if (this.onopen && this.readyState === FakeWebSocket.OPEN) {
				this.onopen();
			}
		});
	}

	send(raw) {
		try {
			const msg = JSON.parse(raw);
			if (msg.type === 'connection_init' && this.onmessage) {
				this.onmessage({ data: JSON.stringify({ type: 'connection_ack' }) });
			}
		} catch (err) {
			// ignore non-JSON payloads
		}
	}

	close() {
		this.readyState = FakeWebSocket.CLOSED;
	}
}
FakeWebSocket.CONNECTING = 0;
FakeWebSocket.OPEN = 1;
FakeWebSocket.CLOSING = 2;
FakeWebSocket.CLOSED = 3;

const originalWebSocket = global.WebSocket;
const originalXMLHttpRequest = global.XMLHttpRequest;
const originalReact = global.React;

global.React = React;
global.WebSocket = FakeWebSocket;
window.WebSocket = FakeWebSocket;

// Inert in-memory XMLHttpRequest so cross-fetch resolves Apollo GraphQL queries
// cleanly inside jsdom without real network sockets or post-unmount warnings.
class FakeXMLHttpRequest {
	constructor() {
		this.headers = {};
		this.status = 200;
		this.statusText = 'OK';
		this.responseText = '';
		this.response = '';
		this.responseURL = '';
		this.onload = null;
		this.onerror = null;
		this.onabort = null;
		this.ontimeout = null;
	}

	open(method, url) {
		this.method = method;
		this.responseURL = url;
	}

	setRequestHeader(name, value) {
		this.headers[name.toLowerCase()] = value;
	}

	getAllResponseHeaders() {
		return 'content-type: application/json\r\n';
	}

	abort() {}

	send(rawBody) {
		const body = rawBody ? JSON.parse(rawBody) : {};
		const operationName = body.operationName || '';
		const siteID = (body.variables && body.variables.siteID) || 'site-1';

		let payload = { data: { site: { __typename: 'Site', id: siteID, status: 'stopped' } } };
		if (operationName === 'restartSite') {
			payload = { data: { restartSite: { __typename: 'Site', id: siteID, status: 'running' } } };
		}

		this.responseText = JSON.stringify(payload);
		this.response = this.responseText;

		Promise.resolve().then(() => {
			if (this.onload) {
				this.onload();
			}
		});
	}
}

global.XMLHttpRequest = FakeXMLHttpRequest;
window.XMLHttpRequest = FakeXMLHttpRequest;

const registerRenderer = require('../lib/renderer.js').default;

function createHooks() {
	const filters = {};
	const content = {};

	return {
		filters,
		content,
		addFilter(name, callback) {
			(filters[name] = filters[name] || []).push(callback);
		},
		addContent(name, callback) {
			(content[name] = content[name] || []).push(callback);
		},
	};
}

describe('renderer process (built lib/renderer.js)', () => {
	let container;

	beforeEach(() => {
		electron.ipcRenderer.__reset();
		localRenderer.ipcAsync.mockReset();
		delete global.localhostRouting;

		container = document.createElement('div');
		document.body.appendChild(container);
	});

	afterEach(() => {
		if (container) {
			act(() => {
				ReactDOM.unmountComponentAtNode(container);
			});
			container.remove();
			container = null;
		}
		delete global.localhostRouting;
	});

	afterAll(() => {
		global.React = originalReact;
		global.WebSocket = originalWebSocket;
		window.WebSocket = originalWebSocket;
		global.XMLHttpRequest = originalXMLHttpRequest;
		window.XMLHttpRequest = originalXMLHttpRequest;
		delete process.electronPaths;
		fs.rmSync(userDataPath, { recursive: true, force: true });
	});

	async function bootstrapRenderer(initialState = {
		autoEnableInstantReload: { 'site-1': false },
		instantReloadRunningBySite: { 'site-1': false },
		proxyUrl: {},
	}) {
		localRenderer.ipcAsync.mockImplementation(async (channel) => {
			if (channel === 'instant-reload:get-initial-state') {
				return initialState;
			}
			return true;
		});

		const hooks = createHooks();
		await registerRenderer({ React, hooks, electron });
		return hooks;
	}

	describe('hooks', () => {
		it('awaits GET_INITIAL_STATE, hydrates Redux state, and registers all five renderer hooks', async () => {
			const hooks = await bootstrapRenderer({
				autoEnableInstantReload: { 'site-1': true },
				instantReloadRunningBySite: { 'site-1': true },
				proxyUrl: { 'site-1': 'http://localhost:31234' },
			});

			expect(localRenderer.ipcAsync).toHaveBeenCalledWith('instant-reload:get-initial-state');

			expect(hooks.filters.siteInfoToolsItem).toHaveLength(1);
			expect(hooks.filters['SiteInfoOverview:localHostURLContent']).toHaveLength(1);
			expect(hooks.content.SiteInfo_Top_TopRight).toHaveLength(1);
			expect(hooks.filters.openSiteUrl).toHaveLength(1);
			expect(hooks.filters.openSiteAdminUrl).toHaveLength(1);

			const menu = hooks.filters.siteInfoToolsItem[0]([]);
			expect(menu).toHaveLength(1);
			expect(menu[0]).toMatchObject({
				path: '/instant-reload',
				menuItem: 'Instant Reload',
			});
			expect(typeof menu[0].render).toBe('function');

			// Hydrated state drives localhost routing filters
			global.localhostRouting = true;
			expect(hooks.filters['SiteInfoOverview:localHostURLContent'][0]('http://localhost:10004', 'site-1'))
				.toBe('http://localhost:31234');
			expect(hooks.filters.openSiteUrl[0]('http://localhost:10004', { id: 'site-1' }))
				.toBe('http://localhost:31234');
			expect(hooks.filters.openSiteAdminUrl[0]('http://localhost:10004/wp-admin/', { id: 'site-1' }))
				.toBe('http://localhost:31234/wp-admin/');
		});
	});

	describe('renders', () => {
		it('renders InstantReloadContent into jsdom with real local-components, React, Redux, and Apollo', async () => {
			const hooks = await bootstrapRenderer({
				autoEnableInstantReload: { 'site-1': true },
				instantReloadRunningBySite: { 'site-1': false },
				proxyUrl: {},
			});

			const menu = hooks.filters.siteInfoToolsItem[0]([]);
			const element = menu[0].render({ site: { id: 'site-1', name: 'Test Site' } });

			await act(async () => {
				ReactDOM.render(element, container);
				await Promise.resolve();
			});

			expect(container.textContent).toContain('Instant Reload');
			expect(container.textContent).toContain('Automatically run Instant Reload when starting this site.');
			expect(container.textContent).toContain('Session log');
			expect(container.textContent).toContain('Start editing to see changes logged here!');
		});

		it('renders StatusIndicator into jsdom and reflects running proxyUrl state', async () => {
			const hooks = await bootstrapRenderer({
				autoEnableInstantReload: { 'site-2': true },
				instantReloadRunningBySite: { 'site-2': true },
				proxyUrl: { 'site-2': 'http://localhost:32222' },
			});

			const statusElement = hooks.content.SiteInfo_Top_TopRight[0]({ id: 'site-2' });

			await act(async () => {
				ReactDOM.render(statusElement, container);
				await Promise.resolve();
			});

			expect(container.textContent).toContain('Instant Reload');
			const svg = container.querySelector('svg');
			expect(svg).not.toBeNull();
		});
	});

	describe('IPC', () => {
		it('updates Redux state, UI, and URL filters on SITE_INSTANCE_START, FILE_CHANGED, and SITE_INSTANCE_STOP', async () => {
			const hooks = await bootstrapRenderer({
				autoEnableInstantReload: { 'site-ipc': true },
				instantReloadRunningBySite: { 'site-ipc': false },
				proxyUrl: {},
			});

			const menu = hooks.filters.siteInfoToolsItem[0]([]);

			await act(async () => {
				ReactDOM.render(menu[0].render({ site: { id: 'site-ipc', name: 'IPC Site' } }), container);
				await Promise.resolve();
			});

			global.localhostRouting = true;
			expect(hooks.filters.openSiteUrl[0]('http://localhost:10004', { id: 'site-ipc' }))
				.toBe('http://localhost:10004');

			// SITE_INSTANCE_START enables proxy URL filtering and shows WP_CACHE alert
			await act(async () => {
				electron.ipcRenderer.__emit('instant-reload:site-instance-start', 'site-ipc', {
					proxyUrl: 'http://localhost:35555',
					hasWpCacheEnabled: true,
				});
				await Promise.resolve();
			});

			expect(hooks.filters['SiteInfoOverview:localHostURLContent'][0]('http://localhost:10004', 'site-ipc'))
				.toBe('http://localhost:35555');
			expect(hooks.filters.openSiteUrl[0]('http://localhost:10004', { id: 'site-ipc' }))
				.toBe('http://localhost:35555');
			expect(hooks.filters.openSiteAdminUrl[0]('http://localhost:10004/wp-admin/', { id: 'site-ipc' }))
				.toBe('http://localhost:35555/wp-admin/');
			expect(container.textContent).toContain('Live Reload works best when WP_CACHE is disabled.');

			// FILE_CHANGED appends entry to ChangeLog
			await act(async () => {
				electron.ipcRenderer.__emit('instant-reload:file-changed', 'site-ipc', {
					fileName: '/Users/dev/site/app/public/wp-content/themes/test/style.css',
					eventType: 'change',
					timeChanged: '11:22:33 AM',
					fileSize: '4kb',
				});
				await Promise.resolve();
			});

			expect(container.textContent).toContain('Last detected change: 11:22:33 AM');
			expect(container.textContent).toContain('/wp-content/themes/test/style.css');

			// SITE_INSTANCE_STOP clears running state and reverts URL filters
			await act(async () => {
				electron.ipcRenderer.__emit('instant-reload:site-instance-stop', 'site-ipc');
				await Promise.resolve();
			});

			expect(hooks.filters.openSiteUrl[0]('http://localhost:10004', { id: 'site-ipc' }))
				.toBe('http://localhost:10004');
			expect(hooks.filters.openSiteAdminUrl[0]('http://localhost:10004/wp-admin/', { id: 'site-ipc' }))
				.toBe('http://localhost:10004/wp-admin/');
		});

		it('persists Instant Reload toggle changes via ipcAsync and emits analytics event', async () => {
			const hooks = await bootstrapRenderer({
				autoEnableInstantReload: { 'site-toggle': false },
				instantReloadRunningBySite: { 'site-toggle': false },
				proxyUrl: {},
			});

			const menu = hooks.filters.siteInfoToolsItem[0]([]);

			await act(async () => {
				ReactDOM.render(menu[0].render({ site: { id: 'site-toggle', name: 'Toggle Site' } }), container);
				await Promise.resolve();
			});

			const toggleButton = container.querySelector('button[aria-pressed]');
			expect(toggleButton).not.toBeNull();
			expect(toggleButton.getAttribute('aria-pressed')).toBe('false');

			await act(async () => {
				Simulate.click(toggleButton);
				await Promise.resolve();
			});

			expect(localRenderer.ipcAsync).toHaveBeenCalledWith(
				'instant-reload:set-auto-enable-instant-reload',
				'site-toggle',
				true,
			);
			expect(toggleButton.getAttribute('aria-pressed')).toBe('true');
			expect(electron.ipcRenderer.send).toHaveBeenCalledWith(
				'analyticsV2:trackEvent',
				expect.stringMatching(/^v2_instant_reload_toggle_(on|off)$/),
				undefined,
			);
		});
	});
});

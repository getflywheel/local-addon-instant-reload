/**
 * @jest-environment node
 *
 * Built-artifact contract tests for the compiled main entry point (`lib/main.js`).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const localMain = require('@getflywheel/local/main');
const registerMain = require('../lib/main.js').default;

function createTempSite(overrides = {}) {
	const webRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'instant-reload-main-test-'));
	const wpCacheValue = overrides.wpCache ? 'true' : 'false';
	fs.writeFileSync(
		path.join(webRoot, 'wp-config.php'),
		`<?php define('WP_CACHE', ${wpCacheValue});`,
		'utf8',
	);

	return {
		id: overrides.id || 'site-1',
		name: overrides.name || 'Test Site',
		host: overrides.host || 'test-site.local',
		httpPort: overrides.httpPort || 10004,
		autoEnableInstantReload: overrides.autoEnableInstantReload ?? true,
		paths: { webRoot },
	};
}

function createFakeChildProcess() {
	const child = new EventEmitter();
	child.kill = jest.fn();
	return child;
}

describe('main process (built lib/main.js)', () => {
	const tempDirs = [];

	beforeEach(() => {
		localMain.__reset();
	});

	afterEach(() => {
		while (tempDirs.length) {
			fs.rmSync(tempDirs.pop(), { recursive: true, force: true });
		}
	});

	function trackSite(overrides) {
		const site = createTempSite(overrides);
		tempDirs.push(site.paths.webRoot);
		return site;
	}

	describe('hooks', () => {
		it('registers siteStarted/siteStopped actions and all four router/Live Links filters', () => {
			registerMain({});

			expect(localMain.HooksMain.__actions.get('siteStarted')).toHaveLength(1);
			expect(localMain.HooksMain.__actions.get('siteStopped')).toHaveLength(1);
			expect(localMain.HooksMain.__filters.get('routerServiceProxyPass')).toHaveLength(1);
			expect(localMain.HooksMain.__filters.get('routerServiceLocationBlocks')).toHaveLength(1);
			expect(localMain.HooksMain.__filters.get('liveLinksServiceStartPort')).toHaveLength(1);
			expect(localMain.HooksMain.__filters.get('liveLinksServiceStartHostname')).toHaveLength(1);
		});

		it('passes router and Live Links filter values through unchanged when no instance is active', () => {
			registerMain({});
			const site = trackSite({ id: 'inactive-site', autoEnableInstantReload: false });

			const proxyPass = localMain.HooksMain.__filters.get('routerServiceProxyPass')[0];
			const locationBlocks = localMain.HooksMain.__filters.get('routerServiceLocationBlocks')[0];
			const liveLinksPort = localMain.HooksMain.__filters.get('liveLinksServiceStartPort')[0];
			const liveLinksHost = localMain.HooksMain.__filters.get('liveLinksServiceStartHostname')[0];

			expect(proxyPass('proxy_pass http://127.0.0.1:10004;', site)).toBe('proxy_pass http://127.0.0.1:10004;');
			expect(locationBlocks('location / {}', site)).toBe('location / {}');
			expect(liveLinksPort(10004, site)).toBe(10004);
			expect(liveLinksHost('127.0.0.1', site)).toBe('127.0.0.1');
		});

		it('wires siteStarted, router/Live Links filters including BrowserSync WebSocket block, and siteStopped', async () => {
			const site = trackSite({ id: 'site-active', autoEnableInstantReload: true, wpCache: true });
			const fakeChild = createFakeChildProcess();
			const messageHelper = jest.fn(async (eventName) => {
				if (eventName === 'create-instance') {
					return 'http://localhost:31234';
				}
				return undefined;
			});

			localMain.siteData.getSite.mockReturnValue(site);
			localMain.workerFork.mockReturnValue(fakeChild);
			localMain.childProcessMessagePromiseFactory.mockReturnValue(messageHelper);

			registerMain({});

			const siteStarted = localMain.HooksMain.__actions.get('siteStarted')[0];
			const siteStopped = localMain.HooksMain.__actions.get('siteStopped')[0];
			const proxyPass = localMain.HooksMain.__filters.get('routerServiceProxyPass')[0];
			const locationBlocks = localMain.HooksMain.__filters.get('routerServiceLocationBlocks')[0];
			const liveLinksPort = localMain.HooksMain.__filters.get('liveLinksServiceStartPort')[0];
			const liveLinksHost = localMain.HooksMain.__filters.get('liveLinksServiceStartHostname')[0];

			await siteStarted(site);

			expect(localMain.workerFork).toHaveBeenCalledTimes(1);
			expect(messageHelper).toHaveBeenCalledWith(
				'create-instance',
				expect.objectContaining({
					site,
					webRoot: site.paths.webRoot,
					httpPort: site.httpPort,
					host: site.host,
				}),
			);
			expect(messageHelper).toHaveBeenCalledWith(
				'start-file-watchers',
				expect.objectContaining({
					webRoot: site.paths.webRoot,
					siteID: site.id,
				}),
			);

			expect(localMain.sendIPCEvent).toHaveBeenCalledWith(
				'instant-reload:site-instance-start',
				site.id,
				{
					proxyUrl: 'http://localhost:31234',
					hasWpCacheEnabled: true,
				},
			);

			expect(proxyPass('proxy_pass http://127.0.0.1:10004;', site)).toBe('proxy_pass http://localhost:31234;');

			const blocks = locationBlocks('location / {}', site);
			expect(blocks).toContain('location / {}');
			expect(blocks).toContain('location ^~ /browser-sync/socket.io/');
			expect(blocks).toContain('proxy_set_header Connection upgrade;');
			expect(blocks).toContain('proxy_set_header Upgrade $http_upgrade;');
			expect(blocks).toContain('proxy_pass http://localhost:31234;');

			expect(liveLinksPort(10004, site)).toBe('31234');
			expect(liveLinksHost('127.0.0.1', site)).toBe('localhost');

			// Child process file-changed event forwards over IPC
			fakeChild.emit('message', {
				name: 'file-changed',
				payload: {
					file: '/wp-content/themes/test/style.css',
					event: 'change',
					timeChanged: '10:00:00 AM',
					fileSize: '2kb',
				},
			});

			expect(localMain.sendIPCEvent).toHaveBeenCalledWith(
				'instant-reload:file-changed',
				site.id,
				{
					fileName: '/wp-content/themes/test/style.css',
					eventType: 'change',
					timeChanged: '10:00:00 AM',
					fileSize: '2kb',
				},
			);

			// Stopping site destroys instance and reverts filters
			await siteStopped(site);

			expect(messageHelper).toHaveBeenCalledWith('destroy-instance');
			expect(fakeChild.kill).toHaveBeenCalledTimes(1);
			expect(localMain.sendIPCEvent).toHaveBeenCalledWith('instant-reload:site-instance-stop', site.id);
			expect(proxyPass('proxy_pass http://127.0.0.1:10004;', site)).toBe('proxy_pass http://127.0.0.1:10004;');
		});

		it('does not fork a worker on siteStarted when autoEnableInstantReload is false', async () => {
			registerMain({});
			const site = trackSite({ id: 'site-disabled', autoEnableInstantReload: false });
			const siteStarted = localMain.HooksMain.__actions.get('siteStarted')[0];

			await siteStarted(site);

			expect(localMain.workerFork).not.toHaveBeenCalled();
		});
	});

	describe('IPC', () => {
		it('handles GET_INITIAL_STATE against siteData and running instances', async () => {
			const runningSite = trackSite({ id: 'site-running', autoEnableInstantReload: true });
			const stoppedSite = trackSite({ id: 'site-stopped', autoEnableInstantReload: false });
			const fakeChild = createFakeChildProcess();
			const messageHelper = jest.fn(async (eventName) => (
				eventName === 'create-instance' ? 'http://localhost:34567' : undefined
			));

			localMain.siteData.getSites.mockReturnValue({
				[runningSite.id]: runningSite,
				[stoppedSite.id]: stoppedSite,
			});
			localMain.siteData.getSite.mockReturnValue(runningSite);
			localMain.workerFork.mockReturnValue(fakeChild);
			localMain.childProcessMessagePromiseFactory.mockReturnValue(messageHelper);

			registerMain({});

			const siteStarted = localMain.HooksMain.__actions.get('siteStarted')[0];
			await siteStarted(runningSite);

			const getInitialState = localMain.__ipcAsyncListeners.get('instant-reload:get-initial-state');
			expect(typeof getInitialState).toBe('function');

			const initialState = getInitialState();

			expect(initialState).toEqual({
				autoEnableInstantReload: {
					'site-running': true,
					'site-stopped': false,
				},
				instantReloadRunningBySite: {
					'site-running': true,
					'site-stopped': false,
				},
				proxyUrl: {
					'site-running': 'http://localhost:34567',
				},
			});
		});

		it('handles SET_AUTO_ENABLE_INSTANT_RELOAD by updating siteData', () => {
			const updatedSite = { id: 'site-1', autoEnableInstantReload: true };
			localMain.siteData.updateSite.mockReturnValue(updatedSite);

			registerMain({});

			const setAutoEnable = localMain.__ipcAsyncListeners.get('instant-reload:set-auto-enable-instant-reload');
			expect(typeof setAutoEnable).toBe('function');

			const result = setAutoEnable('site-1', true);

			expect(localMain.siteData.updateSite).toHaveBeenCalledWith('site-1', {
				autoEnableInstantReload: true,
			});
			expect(result).toEqual(updatedSite);
		});

		it('handles siteData.updateSite errors gracefully in SET_AUTO_ENABLE_INSTANT_RELOAD', () => {
			const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
			localMain.siteData.updateSite.mockImplementation(() => {
				throw new Error('disk full');
			});

			registerMain({});

			const setAutoEnable = localMain.__ipcAsyncListeners.get('instant-reload:set-auto-enable-instant-reload');
			const result = setAutoEnable('site-1', false);

			expect(result).toBeUndefined();
			expect(errorSpy).toHaveBeenCalled();
			errorSpy.mockRestore();
		});
	});
});

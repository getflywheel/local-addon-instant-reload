/**
 * @jest-environment node
 *
 * Runtime lifecycle smoke tests for the compiled `lib/instantReloadProcess.js` worker.
 *
 * Exercises real `browser-sync`, `get-port`, `engine.io`, `ws`, and `chokidar`/`minimatch`
 * against a local stub HTTP server and temp theme directory, then verifies clean teardown
 * with zero open handles or leaked child processes.
 */
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { fork } = require('child_process');
const WebSocket = require('ws');

const WORKER_PATH = path.resolve(__dirname, '../lib/instantReloadProcess.js');

function httpGet(url, extraHeaders = {}) {
	return new Promise((resolve, reject) => {
		const req = http.get(url, {
			agent: false,
			headers: {
				connection: 'close',
				...extraHeaders,
			},
		}, (res) => {
			let body = '';
			res.setEncoding('utf8');
			res.on('data', (chunk) => {
				body += chunk;
			});
			res.on('end', () => {
				resolve({
					statusCode: res.statusCode,
					headers: res.headers,
					body,
				});
			});
		});

		req.on('error', reject);
	});
}

function startStubServer() {
	const receivedHosts = [];

	return new Promise((resolve, reject) => {
		const server = http.createServer((req, res) => {
			receivedHosts.push(req.headers.host);
			const port = server.address().port;
			res.writeHead(200, {
				'Content-Type': 'text/html; charset=utf-8',
				Connection: 'close',
			});
			res.end(`<!doctype html><html><body><a href="http://localhost:${port}/hello">Hello Instant Reload</a></body></html>`);
		});

		server.once('error', reject);
		server.listen(0, '127.0.0.1', () => {
			resolve({
				server,
				port: server.address().port,
				receivedHosts,
				close: () => new Promise((done) => {
					if (typeof server.closeAllConnections === 'function') {
						server.closeAllConnections();
					}
					server.close(() => done());
				}),
			});
		});
	});
}

function forkInstantReloadWorker() {
	const child = fork(WORKER_PATH, [], {
		env: {
			...process.env,
			JEST_WORKER_ID: process.env.JEST_WORKER_ID || '1',
		},
		silent: true,
	});

	const exitPromise = new Promise((resolve) => {
		child.once('exit', (code, signal) => resolve({ code, signal }));
	});

	function sendCommand(name, payload) {
		return new Promise((resolve, reject) => {
			const onMessage = (message) => {
				if (message && message.name === name) {
					cleanup();
					resolve(message.payload);
				}
			};
			const onExit = (code, signal) => {
				cleanup();
				reject(new Error(`Worker exited before replying to ${name} (code=${code}, signal=${signal})`));
			};
			const cleanup = () => {
				child.off('message', onMessage);
				child.off('exit', onExit);
			};

			child.on('message', onMessage);
			child.once('exit', onExit);
			child.send({ name, payload });
		});
	}

	async function terminate({ forceKill = false } = {}) {
		if (child.exitCode !== null || child.signalCode !== null) {
			return exitPromise;
		}

		if (forceKill) {
			child.kill();
			return exitPromise;
		}

		if (child.connected) {
			child.disconnect();
		}

		let fallbackTimer;
		const exited = await Promise.race([
			exitPromise.then((res) => ({ exited: true, ...res })),
			new Promise((resolve) => {
				fallbackTimer = setTimeout(() => resolve({ exited: false }), 1500);
			}),
		]);
		clearTimeout(fallbackTimer);

		if (!exited.exited) {
			child.kill();
			return exitPromise;
		}

		return { code: exited.code, signal: exited.signal };
	}

	return {
		child,
		sendCommand,
		terminate,
		exitPromise,
	};
}

describe('instantReloadProcess runtime lifecycle (built lib/instantReloadProcess.js)', () => {
	jest.setTimeout(20000);

	let stub;
	let worker;
	let tempWebRoot;
	let createdInstance = false;

	beforeEach(async () => {
		stub = await startStubServer();
		worker = forkInstantReloadWorker();
		tempWebRoot = null;
		createdInstance = false;
	});

	afterEach(async () => {
		if (worker) {
			if (createdInstance && worker.child.connected && worker.child.exitCode === null) {
				try {
					await worker.sendCommand('destroy-instance');
				} catch (err) {
					// worker may already be shutting down
				}
			}
			await worker.terminate();
			worker = null;
		}

		if (stub) {
			await stub.close();
			stub = null;
		}

		if (tempWebRoot) {
			fs.rmSync(tempWebRoot, { recursive: true, force: true });
			tempWebRoot = null;
		}
	});

	it('starts proxy on an ephemeral port under JEST_WORKER_ID and forwards HTTP traffic', async () => {
		const proxyUrl = await worker.sendCommand('create-instance', {
			siteID: 'site-proxy',
			httpPort: stub.port,
			host: 'proxy-test.local',
		});
		createdInstance = true;

		const parsed = new URL(proxyUrl);
		const proxyPort = Number(parsed.port);

		expect(parsed.protocol).toBe('http:');
		expect(parsed.hostname).toBe('localhost');
		expect(proxyPort).toBeGreaterThan(0);
		expect(proxyPort).not.toBe(stub.port);

		const response = await httpGet(`${proxyUrl}/`, { accept: 'text/html' });

		expect(response.statusCode).toBe(200);
		expect(response.body).toContain('Hello Instant Reload');
		expect(response.body).toContain(`localhost:${proxyPort}/hello`);
		expect(response.body).toContain('browser-sync-client.js');
		expect(stub.receivedHosts).toContain('proxy-test.local');
	});

	it('serves /browser-sync/socket.io/ polling and WebSocket endpoints via engine.io and ws', async () => {
		const proxyUrl = await worker.sendCommand('create-instance', {
			siteID: 'site-socket',
			httpPort: stub.port,
			host: 'socket-test.local',
		});
		createdInstance = true;

		const { port: proxyPort } = new URL(proxyUrl);

		// HTTP polling handshake exercises engine.io
		const polling = await httpGet(
			`http://127.0.0.1:${proxyPort}/browser-sync/socket.io/?EIO=4&transport=polling`,
		);

		expect(polling.statusCode).toBe(200);
		expect(polling.body).toMatch(/^0\{/);
		const handshake = JSON.parse(polling.body.slice(1));
		expect(typeof handshake.sid).toBe('string');
		expect(handshake.upgrades).toContain('websocket');

		// WebSocket upgrade exercises ws + engine.io
		const ws = new WebSocket(
			`ws://127.0.0.1:${proxyPort}/browser-sync/socket.io/?EIO=4&transport=websocket`,
		);

		try {
			const openFrame = await new Promise((resolve, reject) => {
				ws.once('message', (data) => resolve(data.toString()));
				ws.once('error', reject);
			});

			expect(openFrame).toMatch(/^0\{/);
			const wsHandshake = JSON.parse(openFrame.slice(1));
			expect(typeof wsHandshake.sid).toBe('string');
		} finally {
			if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
				await new Promise((resolve) => {
					ws.once('close', resolve);
					ws.close();
				});
			}
		}
	});

	it('watches wp-content/themes CSS changes via chokidar/minimatch and emits file-changed', async () => {
		tempWebRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'instant-reload-watch-')));
		const themeDir = path.join(tempWebRoot, 'wp-content', 'themes', 'test-theme');
		fs.mkdirSync(themeDir, { recursive: true });
		const cssFile = path.join(themeDir, 'style.css');
		fs.writeFileSync(cssFile, 'body { color: #111; }\n', 'utf8');

		await worker.sendCommand('create-instance', {
			siteID: 'site-watch',
			httpPort: stub.port,
			host: 'watch-test.local',
		});
		createdInstance = true;

		await worker.sendCommand('start-file-watchers', {
			webRoot: tempWebRoot,
			siteID: 'site-watch',
		});

		const fileChangedPromise = new Promise((resolve, reject) => {
			const timer = setTimeout(() => {
				worker.child.off('message', onMessage);
				reject(new Error('Timed out waiting for file-changed event'));
			}, 10000);

			const onMessage = (message) => {
				if (message && message.name === 'file-changed') {
					clearTimeout(timer);
					worker.child.off('message', onMessage);
					resolve(message.payload);
				}
			};

			worker.child.on('message', onMessage);
		});

		fs.writeFileSync(cssFile, 'body { color: #51bb7b; background: #fff; }\n', 'utf8');

		const change = await fileChangedPromise;

		expect(change).toMatchObject({
			siteID: 'site-watch',
			event: 'change',
		});
		expect(change.file).toContain(path.join('wp-content', 'themes', 'test-theme', 'style.css'));
		expect(typeof change.timeChanged).toBe('string');
		expect(change.fileSize).toMatch(/^\d+kb$/);
	});

	it('destroys browser-sync and terminates the forked child process cleanly', async () => {
		const proxyUrl = await worker.sendCommand('create-instance', {
			siteID: 'site-destroy',
			httpPort: stub.port,
			host: 'destroy-test.local',
		});
		createdInstance = true;

		// Confirm proxy is up before DESTROY
		const before = await httpGet(`${proxyUrl}/`);
		expect(before.statusCode).toBe(200);

		await worker.sendCommand('destroy-instance');
		createdInstance = false;

		// Confirm browser-sync listener is closed after DESTROY
		await expect(httpGet(`${proxyUrl}/`)).rejects.toThrow();

		// Disconnecting IPC lets the clean child exit with code 0
		const exitResult = await worker.terminate();
		expect(exitResult.code).toBe(0);
		expect(exitResult.signal).toBeNull();
	});
});

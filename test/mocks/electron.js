// Minimal stand-in for `electron`, exposing ipcMain / ipcRenderer for contract tests.
const ipcMainHandlers = new Map();
const ipcRendererHandlers = new Map();

const ipcMain = {
	on: jest.fn((channel, handler) => {
		ipcMainHandlers.set(channel, handler);
	}),
	removeListener: jest.fn((channel) => {
		ipcMainHandlers.delete(channel);
	}),
	__handlers: ipcMainHandlers,
};

const ipcRenderer = {
	send: jest.fn(),
	on: jest.fn((channel, handler) => {
		const list = ipcRendererHandlers.get(channel) || [];
		list.push(handler);
		ipcRendererHandlers.set(channel, list);
	}),
	removeListener: jest.fn((channel, handler) => {
		const list = ipcRendererHandlers.get(channel) || [];
		ipcRendererHandlers.set(
			channel,
			list.filter((fn) => fn !== handler),
		);
	}),
	__handlers: ipcRendererHandlers,
	__emit(channel, ...args) {
		const list = ipcRendererHandlers.get(channel) || [];
		list.forEach((handler) => handler({}, ...args));
	},
	__reset() {
		ipcMainHandlers.clear();
		ipcRendererHandlers.clear();
		ipcMain.on.mockClear();
		ipcMain.removeListener.mockClear();
		ipcRenderer.send.mockClear();
		ipcRenderer.on.mockClear();
		ipcRenderer.removeListener.mockClear();
	},
};

module.exports = { ipcMain, ipcRenderer };

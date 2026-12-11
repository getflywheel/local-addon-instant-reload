// Stand-in for `@getflywheel/local/main` used by built-artifact main contract tests.
const actions = new Map();
const filters = new Map();
const ipcAsyncListeners = new Map();

const siteData = {
	getSites: jest.fn(() => ({})),
	getSite: jest.fn(),
	updateSite: jest.fn(),
};

const sendIPCEvent = jest.fn();

const localLogger = {
	debug: jest.fn(),
	info: jest.fn(),
	warn: jest.fn(),
	error: jest.fn(),
};

const cradle = {
	siteData,
	sendIPCEvent,
	localLogger,
};

const getServiceContainer = jest.fn(() => ({ cradle }));

const HooksMain = {
	addAction: jest.fn((name, callback) => {
		const list = actions.get(name) || [];
		list.push(callback);
		actions.set(name, list);
	}),
	addFilter: jest.fn((name, callback) => {
		const list = filters.get(name) || [];
		list.push(callback);
		filters.set(name, list);
	}),
	__actions: actions,
	__filters: filters,
};

const addIpcAsyncListener = jest.fn((channel, handler) => {
	ipcAsyncListeners.set(channel, handler);
});

const workerFork = jest.fn();
const childProcessMessagePromiseFactory = jest.fn();

function __reset() {
	actions.clear();
	filters.clear();
	ipcAsyncListeners.clear();
	siteData.getSites.mockReset().mockReturnValue({});
	siteData.getSite.mockReset();
	siteData.updateSite.mockReset();
	sendIPCEvent.mockReset();
	localLogger.debug.mockReset();
	localLogger.info.mockReset();
	localLogger.warn.mockReset();
	localLogger.error.mockReset();
	HooksMain.addAction.mockClear();
	HooksMain.addFilter.mockClear();
	addIpcAsyncListener.mockClear();
	workerFork.mockReset();
	childProcessMessagePromiseFactory.mockReset();
}

module.exports = {
	getServiceContainer,
	HooksMain,
	addIpcAsyncListener,
	workerFork,
	childProcessMessagePromiseFactory,
	siteData,
	sendIPCEvent,
	localLogger,
	__ipcAsyncListeners: ipcAsyncListeners,
	__reset,
};

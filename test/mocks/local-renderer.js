// Stand-in for `@getflywheel/local/renderer` used by built-artifact renderer contract tests.
const ipcAsync = jest.fn();

const HooksRenderer = {
	addContent: jest.fn(),
	addFilter: jest.fn(),
	doContent: jest.fn(),
};

module.exports = {
	ipcAsync,
	HooksRenderer,
};

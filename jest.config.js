module.exports = {
	moduleDirectories: [
		'node_modules',
		'test',
		'src',
	],
	moduleNameMapper: {
		'^@getflywheel/local/renderer$': '<rootDir>/__mocks__/mockLocalRenderer.js',
		'\\.(css|sass|scss)$': 'identity-obj-proxy',
	},
	preset: 'ts-jest',
	setupFilesAfterEnv: ['jest-extended/all'],
	testEnvironment: 'jsdom',
	transform: {
		'^.+\\.tsx?$': ['ts-jest', { diagnostics: false }],
	},
};

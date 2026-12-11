module.exports = {
	clearMocks: true,
	moduleDirectories: [
		'node_modules',
		'test',
		'src',
	],
	moduleNameMapper: {
		'^electron$': '<rootDir>/test/mocks/electron.js',
		'^@getflywheel/local$': '<rootDir>/test/mocks/local.js',
		'^@getflywheel/local/main$': '<rootDir>/test/mocks/local-main.js',
		'^@getflywheel/local/renderer$': '<rootDir>/test/mocks/local-renderer.js',
		'\\.(css|sass|scss)$': 'identity-obj-proxy',
	},
	preset: 'ts-jest',
	setupFiles: ['<rootDir>/test/setup.js'],
	setupFilesAfterEnv: ['jest-extended/all'],
	testEnvironment: 'jsdom',
	transform: {
		'^.+\\.tsx?$': ['ts-jest', { diagnostics: false }],
	},
};

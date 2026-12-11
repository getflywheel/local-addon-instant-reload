// jsdom lacks a few browser/Node APIs touched by UI components on import/render.
const { TextDecoder, TextEncoder } = require('util');

if (typeof global.TextEncoder === 'undefined') {
	global.TextEncoder = TextEncoder;
}

if (typeof global.TextDecoder === 'undefined') {
	global.TextDecoder = TextDecoder;
}

if (typeof window !== 'undefined') {
	if (!window.matchMedia) {
		window.matchMedia = () => ({
			matches: false,
			media: '',
			onchange: null,
			addListener() {},
			removeListener() {},
			addEventListener() {},
			removeEventListener() {},
			dispatchEvent() {
				return false;
			},
		});
	}

	if (!window.ResizeObserver) {
		window.ResizeObserver = class ResizeObserver {
			observe() {}

			unobserve() {}

			disconnect() {}
		};
	}
}

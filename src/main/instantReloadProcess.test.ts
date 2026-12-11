/**
 * @jest-environment node
 */
import { addProtocol } from './instantReloadProcess';

describe('addProtocol', () => {
	it('prepends http:// by default when no protocol is present', () => {
		expect(addProtocol('example.local')).toBe('http://example.local');
		expect(addProtocol('localhost:10004')).toBe('http://localhost:10004');
	});

	it('prepends https:// when https flag is true', () => {
		expect(addProtocol('example.local', true)).toBe('https://example.local');
		expect(addProtocol('localhost:10004', true)).toBe('https://localhost:10004');
	});

	it('returns already-prefixed http:// and https:// URLs unchanged', () => {
		expect(addProtocol('http://example.local')).toBe('http://example.local');
		expect(addProtocol('https://example.local')).toBe('https://example.local');
		expect(addProtocol('http://example.local', true)).toBe('http://example.local');
	});
});

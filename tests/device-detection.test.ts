import { describe, expect, it } from 'vitest';
import {
  detectArchFromStrings,
  detectBrowserFromStrings,
  detectOSFromStrings,
  formatDeviceLabel,
} from '../src/core/device-detection';

describe('device-detection', () => {
  it('detects Windows, macOS, and Linux accurately', () => {
    expect(detectOSFromStrings('Win32', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe('windows');
    expect(detectOSFromStrings('MacIntel', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)')).toBe('macos');
    expect(detectOSFromStrings('Linux x86_64', 'Mozilla/5.0 (X11; Linux x86_64)')).toBe('linux');
    expect(detectOSFromStrings('', '')).toBe('unknown');
  });

  it('detects CPU architecture with explicit confidence', () => {
    expect(detectArchFromStrings('x86', '64', '')).toEqual({ arch: 'x64', confidence: 'high' });
    expect(detectArchFromStrings('arm', '64', '')).toEqual({ arch: 'arm64', confidence: 'high' });
    expect(detectArchFromStrings(undefined, undefined, 'Windows NT 10.0; Win64; x64')).toEqual({
      arch: 'x64',
      confidence: 'inferred',
    });
    expect(detectArchFromStrings(undefined, undefined, 'GenericBrowser')).toEqual({
      arch: 'unknown',
      confidence: 'unknown',
    });
  });

  it('detects Chrome, Edge, and Brave', () => {
    expect(detectBrowserFromStrings(undefined, 'Chrome/130.0 Edg/130.0')).toBe('edge');
    expect(detectBrowserFromStrings(undefined, 'Chrome/130.0', true)).toBe('brave');
    expect(detectBrowserFromStrings([{ brand: 'Google Chrome' }], 'Chrome/130.0')).toBe('chrome');
  });

  it('formats device labels cleanly', () => {
    expect(
      formatDeviceLabel({
        os: 'windows',
        arch: 'x64',
        browser: 'chrome',
        archConfidence: 'high',
        isOverridden: false,
      })
    ).toBe('Windows · x64');
  });
});

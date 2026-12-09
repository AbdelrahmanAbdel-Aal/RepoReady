import type { BrowserPlatform, CpuArchitecture, DeviceInfo, OperatingSystem } from '../types';

interface NavigatorUAData {
  platform?: string;
  brands?: Array<{ brand: string; version: string }>;
  getHighEntropyValues?: (hints: string[]) => Promise<{
    architecture?: string;
    bitness?: string;
    platform?: string;
    platformVersion?: string;
  }>;
}

export function detectOSFromStrings(platform: string, userAgent: string): OperatingSystem {
  const combined = `${platform} ${userAgent}`.toLowerCase();
  if (combined.includes('win')) return 'windows';
  if (combined.includes('mac') || combined.includes('darwin')) return 'macos';
  if (combined.includes('linux') || combined.includes('x11')) return 'linux';
  return 'unknown';
}

export function detectArchFromStrings(
  uaArch?: string,
  bitness?: string,
  userAgent = ''
): { arch: CpuArchitecture; confidence: 'high' | 'inferred' | 'unknown' } {
  if (uaArch) {
    const lower = uaArch.toLowerCase();
    if (lower.includes('arm') || lower.includes('aarch64')) {
      return { arch: 'arm64', confidence: 'high' };
    }
    if (lower === 'x86') {
      if (bitness === '64') return { arch: 'x64', confidence: 'high' };
      if (bitness === '32') return { arch: 'x86', confidence: 'high' };
      return { arch: 'x64', confidence: 'inferred' };
    }
  }

  const ua = userAgent.toLowerCase();
  if (ua.includes('arm64') || ua.includes('aarch64')) {
    return { arch: 'arm64', confidence: 'inferred' };
  }
  if (ua.includes('win64') || ua.includes('x64') || ua.includes('wow64') || ua.includes('x86_64')) {
    return { arch: 'x64', confidence: 'inferred' };
  }
  return { arch: 'unknown', confidence: 'unknown' };
}

export function detectBrowserFromStrings(
  brands: Array<{ brand: string }> | undefined,
  userAgent: string,
  hasBraveGlobal = false
): BrowserPlatform {
  if (hasBraveGlobal) return 'brave';
  const brandNames = (brands ?? []).map((b) => b.brand.toLowerCase()).join(' ');
  const combined = `${brandNames} ${userAgent.toLowerCase()}`;
  if (combined.includes('edg/') || combined.includes('microsoft edge')) return 'edge';
  if (combined.includes('brave')) return 'brave';
  if (combined.includes('google chrome') || combined.includes('chrome/')) return 'chrome';
  if (combined.includes('chromium')) return 'chromium';
  return 'unknown';
}

/**
 * Automatically detects OS, CPU architecture (when reliably exposed by UA-CH),
 * and browser platform. Never claims to detect installed local software.
 */
export async function detectDevice(
  override?: { os: OperatingSystem; arch: CpuArchitecture } | null
): Promise<DeviceInfo> {
  const nav = typeof navigator !== 'undefined' ? navigator : undefined;
  const uaData = (nav as Navigator & { userAgentData?: NavigatorUAData } | undefined)?.userAgentData;
  const userAgent = nav?.userAgent ?? '';
  const rawPlatform = uaData?.platform ?? nav?.platform ?? '';
  const hasBraveGlobal = Boolean((nav as Navigator & { brave?: unknown } | undefined)?.brave);

  let os = detectOSFromStrings(rawPlatform, userAgent);
  let archResult = detectArchFromStrings(undefined, undefined, userAgent);
  let osVersion: string | undefined;

  if (uaData?.getHighEntropyValues) {
    try {
      const highEntropy = await uaData.getHighEntropyValues([
        'architecture',
        'bitness',
        'platform',
        'platformVersion',
      ]);
      if (highEntropy.platform) {
        os = detectOSFromStrings(highEntropy.platform, userAgent);
      }
      archResult = detectArchFromStrings(highEntropy.architecture, highEntropy.bitness, userAgent);
      osVersion = highEntropy.platformVersion || undefined;
    } catch {
      // Gracefully fall back to standard navigator strings
    }
  }

  const browser = detectBrowserFromStrings(uaData?.brands, userAgent, hasBraveGlobal);

  if (override) {
    return {
      os: override.os,
      arch: override.arch,
      browser,
      osVersion,
      archConfidence: 'high',
      isOverridden: true,
    };
  }

  return {
    os,
    arch: archResult.arch,
    browser,
    osVersion,
    archConfidence: archResult.confidence,
    isOverridden: false,
  };
}

export function formatDeviceLabel(device: DeviceInfo): string {
  const osLabel: Record<OperatingSystem, string> = {
    windows: 'Windows',
    macos: 'macOS',
    linux: 'Linux',
    unknown: 'Unknown OS',
  };
  const archLabel: Record<CpuArchitecture, string> = {
    x64: 'x64',
    arm64: 'ARM64',
    x86: 'x86',
    unknown: 'Arch unknown',
  };
  return `${osLabel[device.os]} · ${archLabel[device.arch]}`;
}

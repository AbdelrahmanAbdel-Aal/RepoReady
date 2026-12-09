import registryData from '../data/software-registry.json';
import type {
  CpuArchitecture,
  OperatingSystem,
  SoftwarePlatformTarget,
  SoftwareRegistryEntry,
} from '../types';
import { isTrustedHttpsUrl } from './security-validator';

const REGISTRY: SoftwareRegistryEntry[] = registryData as SoftwareRegistryEntry[];

export function getAllRegistryEntries(): SoftwareRegistryEntry[] {
  return REGISTRY;
}

export function getSoftwareById(id: string): SoftwareRegistryEntry | undefined {
  return REGISTRY.find((entry) => entry.id === id);
}

export function getPlatformTarget(
  entry: SoftwareRegistryEntry,
  os: OperatingSystem,
  arch: CpuArchitecture
): SoftwarePlatformTarget | undefined {
  const targetOs: OperatingSystem = os === 'unknown' ? 'windows' : os;
  const exact = entry.platforms.find(
    (p) => p.os === targetOs && (arch === 'unknown' || p.arch.includes(arch))
  );
  return exact ?? entry.platforms.find((p) => p.os === targetOs);
}

export function resolveSafeDownloadAction(
  entry: SoftwareRegistryEntry,
  os: OperatingSystem,
  arch: CpuArchitecture
): {
  mode: 'direct' | 'official-page' | 'package-manager';
  url: string;
  wingetId?: string;
  alternativeInstallCommand?: string;
} {
  const platform = getPlatformTarget(entry, os, arch);
  if (platform?.directDownloadUrl && isTrustedHttpsUrl(platform.directDownloadUrl)) {
    return {
      mode: 'direct',
      url: platform.directDownloadUrl,
      wingetId: platform.wingetId,
      alternativeInstallCommand: platform.alternativeInstallCommand,
    };
  }
  const pageUrl =
    platform?.officialDownloadPage && isTrustedHttpsUrl(platform.officialDownloadPage)
      ? platform.officialDownloadPage
      : entry.homepage;

  return {
    mode: platform?.alternativeInstallCommand ? 'package-manager' : 'official-page',
    url: pageUrl,
    wingetId: platform?.wingetId,
    alternativeInstallCommand: platform?.alternativeInstallCommand,
  };
}

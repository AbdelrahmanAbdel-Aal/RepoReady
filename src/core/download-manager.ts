import type { DetectedRequirement, DeviceInfo, DownloadProgressItem } from '../types';
import { resolveSafeDownloadAction } from './software-registry';
import { isTrustedHttpsUrl } from './security-validator';

const activeDownloadsByUrl = new Set<string>();

export async function triggerBrowserDownload(
  url: string,
  filename?: string
): Promise<{ downloadId?: number; openedTab?: boolean; error?: string }> {
  if (!url.startsWith('blob:') && !isTrustedHttpsUrl(url)) {
    return { error: `Blocked untrusted download URL: ${url}` };
  }

  if (activeDownloadsByUrl.has(url)) {
    return { error: 'Download is already in progress for this file.' };
  }

  if (typeof chrome !== 'undefined' && chrome.downloads?.download) {
    activeDownloadsByUrl.add(url);
    try {
      const downloadId = await chrome.downloads.download({
        url,
        filename,
        saveAs: false,
      });
      return { downloadId };
    } catch (err) {
      return { error: err instanceof Error ? err.message : 'Download failed.' };
    } finally {
      setTimeout(() => activeDownloadsByUrl.delete(url), 4000);
    }
  }

  // Fallback for non-extension preview contexts
  const anchor = document.createElement('a');
  anchor.href = url;
  if (filename) anchor.download = filename;
  anchor.target = '_blank';
  anchor.rel = 'noopener noreferrer';
  anchor.click();
  return { openedTab: true };
}

export async function downloadSoftwareRequirement(
  req: DetectedRequirement,
  device: DeviceInfo
): Promise<DownloadProgressItem> {
  const entry = req.registryEntry;
  if (!entry) {
    return {
      id: req.softwareId,
      softwareId: req.softwareId,
      label: req.name,
      url: '',
      status: 'failed',
      bytesReceived: 0,
      totalBytes: 0,
      error: 'No verified software registry entry available.',
    };
  }

  const action = resolveSafeDownloadAction(entry, device.os, device.arch);

  if (action.mode === 'direct') {
    const res = await triggerBrowserDownload(action.url);
    return {
      id: `${req.softwareId}-${Date.now()}`,
      softwareId: req.softwareId,
      label: req.name,
      url: action.url,
      downloadId: res.downloadId,
      status: res.error ? 'failed' : 'downloading',
      bytesReceived: 0,
      totalBytes: 0,
      error: res.error,
    };
  }

  // Official download page or package manager (never fabricate direct installer binaries)
  if (typeof chrome !== 'undefined' && chrome.tabs?.create) {
    await chrome.tabs.create({ url: action.url, active: false });
  } else {
    window.open(action.url, '_blank', 'noopener,noreferrer');
  }

  return {
    id: `${req.softwareId}-${Date.now()}`,
    softwareId: req.softwareId,
    label: req.name,
    url: action.url,
    status: 'manual-page',
    bytesReceived: 0,
    totalBytes: 0,
  };
}

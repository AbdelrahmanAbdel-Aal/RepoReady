import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Info, RefreshCw, Search } from 'lucide-react';
import type {
  CpuArchitecture,
  DetectedRequirement,
  DeviceInfo,
  DownloadProgressItem,
  ExtensionSettings,
  OperatingSystem,
  RepositoryAnalysis,
  SecurityAuditReport,
} from '../types';
import { detectDevice } from '../core/device-detection';
import { parseGitHubRepoUrl, sanitizeFolderName } from '../core/security-validator';
import { analyzeRepositorySecurity, generateSecurityAuditMarkdown } from '../core/security-scanner';
import { fetchRepoSnapshot, getPinnedZipArchiveUrl, normalizeGitHubToken } from '../core/github-client';
import { analyzeRepositorySnapshot } from '../core/repository-analyzer';
import { evaluateLaunchReadiness } from '../core/repo-archetype';
import { evaluateCompatibility } from '../core/compatibility-engine';
import { downloadSoftwareRequirement, triggerBrowserDownload } from '../core/download-manager';
import { buildCompleteSetupPackage } from '../core/setup-package-generator';
import { Header } from './components/Header';
import { DeviceCard } from './components/DeviceCard';
import { SoftwareList } from './components/SoftwareList';
import { ActionButtons } from './components/ActionButtons';
import { DetailsAccordion } from './components/DetailsAccordion';
import { SecurityAuditCard } from './components/SecurityAuditCard';
import { TokenGuideModal } from './components/TokenGuideModal';

export const App: React.FC = () => {
  const [settings, setSettings] = useState<ExtensionSettings>({ theme: 'dark' });
  const [showSettings, setShowSettings] = useState(false);
  const [showTokenGuide, setShowTokenGuide] = useState(false);
  const [device, setDevice] = useState<DeviceInfo>({
    os: 'unknown',
    arch: 'unknown',
    browser: 'unknown',
    archConfidence: 'unknown',
    isOverridden: false,
  });

  const [urlInput, setUrlInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<RepositoryAnalysis | null>(null);
  const [securityAudit, setSecurityAudit] = useState<SecurityAuditReport | null>(null);
  const [scanningSecurity, setScanningSecurity] = useState(false);
  const [securityAckChecked, setSecurityAckChecked] = useState(false);
  const [requirements, setRequirements] = useState<DetectedRequirement[]>([]);
  const [downloads, setDownloads] = useState<Record<string, DownloadProgressItem>>({});
  const [isBuildingPackage, setIsBuildingPackage] = useState(false);
  const tokenDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (tokenDebounceRef.current) {
        clearTimeout(tokenDebounceRef.current);
      }
    };
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', settings.theme);
  }, [settings.theme]);

  const runAnalysis = useCallback(
    async (rawUrl: string, token?: string, bypassCache = false) => {
      const coords = parseGitHubRepoUrl(rawUrl);
      if (!coords) {
        setError('Please enter a valid public GitHub repository URL (e.g., https://github.com/owner/repo).');
        return;
      }
      setLoading(true);
      setError(null);
      setStatusMessage(null);
      setSecurityAudit(null);
      setSecurityAckChecked(false);
      const cleanToken = normalizeGitHubToken(token);
      try {
        const snapshot = await fetchRepoSnapshot(coords, cleanToken, bypassCache);
        const result = analyzeRepositorySnapshot({
          ...snapshot,
          ...(coords.isReleaseUrl ? { isReleaseUrl: true } : {}),
        });
        setAnalysis(result);
        setRequirements(result.requirements);
        setScanningSecurity(true);
        try {
          const audit = await analyzeRepositorySecurity({ snapshot, analysis: result });
          setSecurityAudit(audit);
        } finally {
          setScanningSecurity(false);
        }
      } catch (err) {
        setAnalysis(null);
        setSecurityAudit(null);
        setRequirements([]);
        setError(err instanceof Error ? err.message : 'Failed to analyze repository.');
      } finally {
        setLoading(false);
      }
    },
    []
  );

  // Initialize settings, device detection, and active GitHub tab URL
  useEffect(() => {
    (async () => {
      let savedSettings: ExtensionSettings = { theme: 'dark' };
      if (typeof chrome !== 'undefined' && chrome.storage?.local) {
        const stored = await chrome.storage.local.get('reporeadySettings');
        if (stored.reporeadySettings) {
          savedSettings = stored.reporeadySettings as ExtensionSettings;
          setSettings(savedSettings);
        }
      }

      const detected = await detectDevice(savedSettings.deviceOverride ?? null);
      setDevice(detected);

      if (typeof chrome !== 'undefined' && chrome.storage?.session) {
        const sess = await chrome.storage.session.get('activeRepoUrl');
        if (typeof sess.activeRepoUrl === 'string' && parseGitHubRepoUrl(sess.activeRepoUrl)) {
          setUrlInput(sess.activeRepoUrl);
          runAnalysis(sess.activeRepoUrl, savedSettings.githubToken);
          return;
        }
      }

      if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
        chrome.runtime.sendMessage({ type: 'GET_ACTIVE_TAB_URL' }, (res) => {
          if (res?.url && parseGitHubRepoUrl(res.url)) {
            setUrlInput(res.url);
            runAnalysis(res.url, savedSettings.githubToken);
          }
        });
      }
    })();
  }, [runAnalysis]);

  // Track Chrome Downloads API status updates
  useEffect(() => {
    if (typeof chrome === 'undefined' || !chrome.runtime?.onMessage) return;
    const listener = (msg: { type?: string; downloadId?: number; state?: string; error?: string }) => {
      if (msg.type !== 'DOWNLOAD_PROGRESS' || !msg.downloadId) return;
      setDownloads((prev) => {
        const next = { ...prev };
        for (const key of Object.keys(next)) {
          if (next[key].downloadId === msg.downloadId) {
            next[key] = {
              ...next[key],
              status: msg.state === 'complete' ? 'complete' : msg.error ? 'failed' : next[key].status,
              error: msg.error,
            };
          }
        }
        return next;
      });
    };
    chrome.runtime.onMessage.addListener(listener);
    return () => chrome.runtime.onMessage.removeListener(listener);
  }, []);

  const persistSettings = (next: ExtensionSettings) => {
    setSettings(next);
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      chrome.storage.local.set({ reporeadySettings: next }).catch(() => {});
    }
  };

  const compatibility = useMemo(
    () => (analysis ? evaluateCompatibility(analysis, device) : undefined),
    [analysis, device]
  );

  const selectedRequirements = useMemo(
    () => requirements.filter((r) => r.selected),
    [requirements]
  );

  const handleOverrideDevice = async (os: OperatingSystem, arch: CpuArchitecture) => {
    const nextSettings: ExtensionSettings = { ...settings, deviceOverride: { os, arch } };
    persistSettings(nextSettings);
    const updated = await detectDevice({ os, arch });
    setDevice(updated);
  };

  const handleToggleRequirement = (softwareId: string) => {
    setRequirements((prev) =>
      prev.map((r) => (r.softwareId === softwareId ? { ...r, selected: !r.selected } : r))
    );
  };

  const handleSelectAlternative = (group: string, softwareId: string) => {
    setRequirements((prev) =>
      prev.map((r) =>
        r.alternativeGroup === group ? { ...r, selected: r.softwareId === softwareId } : r
      )
    );
  };

  const handleDownloadOne = async (req: DetectedRequirement) => {
    const progress = await downloadSoftwareRequirement(req, device);
    setDownloads((prev) => ({ ...prev, [req.softwareId]: progress }));
  };

  const handleDownloadAllSoftware = async () => {
    setStatusMessage(null);
    for (const req of selectedRequirements) {
      await handleDownloadOne(req);
    }
    setStatusMessage(`Processed ${selectedRequirements.length} selected software item(s).`);
  };

  const handleDownloadCompleteSetup = async () => {
    if (!analysis || !compatibility) return;
    setIsBuildingPackage(true);
    setError(null);
    setStatusMessage(null);
    try {
      const pkg = await buildCompleteSetupPackage(
        analysis,
        device,
        compatibility,
        selectedRequirements,
        undefined,
        settings.githubToken,
        securityAudit ?? undefined
      );
      const blobUrl = URL.createObjectURL(pkg.blob);
      const res = await triggerBrowserDownload(blobUrl, pkg.filename);
      setTimeout(() => URL.revokeObjectURL(blobUrl), 30_000);
      if (res.error) {
        setError(res.error);
      } else {
        const safeRepoName = sanitizeFolderName(analysis.repo.repo);
        const setupEntry =
          device.os === 'macos'
            ? `Start ${safeRepoName}.app`
            : device.os === 'linux'
              ? `START-${safeRepoName}.desktop`
              : `START-${safeRepoName}.bat`;
        setStatusMessage(
          pkg.repoDownloadWarning
            ? `Setup ZIP downloaded with warning: ${pkg.repoDownloadWarning}`
            : `Downloaded ${pkg.filename} (${pkg.includedRepoFiles} project files bundled). Extract and run ${setupEntry}.`
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate setup package.');
    } finally {
      setIsBuildingPackage(false);
    }
  };

  const handleDownloadRepoOnly = async () => {
    if (!analysis) return;
    const zipUrl = getPinnedZipArchiveUrl(
      analysis.repo.owner,
      analysis.repo.repo,
      analysis.repo.commitSha
    );
    const res = await triggerBrowserDownload(zipUrl, `${analysis.repo.repo}-${analysis.repo.commitSha.slice(0, 7)}.zip`);
    if (res.error) setError(res.error);
    else setStatusMessage('Started pinned repository ZIP download.');
  };

  const handleExportSecurityReport = async () => {
    if (!analysis || !securityAudit) return;
    const md = generateSecurityAuditMarkdown(analysis, securityAudit);
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const blobUrl = URL.createObjectURL(blob);
    const filename = `RepoReady-Security-Audit-${sanitizeFolderName(analysis.repo.repo)}.md`;
    const res = await triggerBrowserDownload(blobUrl, filename);
    setTimeout(() => URL.revokeObjectURL(blobUrl), 30_000);
    if (res.error) setError(res.error);
    else setStatusMessage(`Exported security audit report: ${filename}`);
  };

  const requiresSecurityAck = Boolean(
    securityAudit &&
      (securityAudit.riskLevel === 'high' ||
        securityAudit.findings.some((f) => f.severity === 'critical'))
  );

  return (
    <div className="panel-shell">
      <Header
        repoFullName={analysis?.repo.fullName}
        theme={settings.theme}
        onToggleTheme={() =>
          persistSettings({ ...settings, theme: settings.theme === 'dark' ? 'light' : 'dark' })
        }
        onToggleSettings={() => setShowSettings((v) => !v)}
      />

      {showSettings && (
        <section className="card">
          <div className="section-label">
            <span>Advanced Settings</span>
            <button
              type="button"
              className="info-icon-btn"
              aria-label="How to get a GitHub token"
              title="How to get a GitHub token"
              onClick={() => setShowTokenGuide(true)}
            >
              <Info size={13} />
            </button>
          </div>
          <label style={{ display: 'block', fontSize: 11, color: 'var(--text-muted)', marginBottom: 4 }}>
            Optional GitHub Personal Access Token (increases API rate limit from 60 to 5,000 req/hr; stored locally only)
          </label>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <input
              type="password"
              className="url-input"
              style={{ flex: 1 }}
              placeholder="ghp_..."
              value={settings.githubToken ?? ''}
              onChange={(e) => {
                const normalizedToken = normalizeGitHubToken(e.target.value);
                persistSettings({ ...settings, githubToken: normalizedToken });
                if (tokenDebounceRef.current) {
                  clearTimeout(tokenDebounceRef.current);
                  tokenDebounceRef.current = null;
                }
                if (normalizedToken && parseGitHubRepoUrl(urlInput)) {
                  const targetUrl = urlInput;
                  tokenDebounceRef.current = setTimeout(() => {
                    runAnalysis(targetUrl, normalizedToken, true);
                  }, 400);
                }
              }}
            />
            <button
              type="button"
              className="btn-secondary"
              disabled={!normalizeGitHubToken(settings.githubToken)}
              onClick={() => {
                if (tokenDebounceRef.current) {
                  clearTimeout(tokenDebounceRef.current);
                  tokenDebounceRef.current = null;
                }
                persistSettings({ ...settings, githubToken: undefined });
              }}
            >
              Clear
            </button>
          </div>
          <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>
            {normalizeGitHubToken(settings.githubToken) ? 'Token saved locally' : 'No token set'}
          </div>
        </section>
      )}

      <form
        className="url-form"
        onSubmit={(e) => {
          e.preventDefault();
          runAnalysis(urlInput, settings.githubToken, true);
        }}
      >
        <input
          type="text"
          className="url-input"
          placeholder="Paste GitHub repository URL..."
          value={urlInput}
          onChange={(e) => setUrlInput(e.target.value)}
        />
        <button className="icon-btn" type="submit" disabled={loading} title="Analyze repository">
          {loading ? <RefreshCw size={15} /> : <Search size={15} />}
        </button>
      </form>

      <DeviceCard
        device={device}
        compatibility={compatibility}
        onOverrideDevice={handleOverrideDevice}
      />

      {error && <div className="error-banner">{error}</div>}
      {statusMessage && <div className="status-banner">{statusMessage}</div>}

      {(scanningSecurity || (analysis && securityAudit)) && (
        <SecurityAuditCard
          audit={securityAudit}
          scanning={scanningSecurity}
          os={device.os}
          onExportReport={handleExportSecurityReport}
        />
      )}

      {analysis && compatibility && (
        <>
          <SoftwareList
            requirements={requirements}
            device={device}
            downloads={downloads}
            onToggleRequirement={handleToggleRequirement}
            onSelectAlternative={handleSelectAlternative}
            onDownloadOne={handleDownloadOne}
          />

          <ActionButtons
            launchReadiness={evaluateLaunchReadiness(analysis, device.os)}
            hasSelectedSoftware={selectedRequirements.length > 0}
            isBuildingPackage={isBuildingPackage}
            requiresSecurityAck={requiresSecurityAck}
            securityAckChecked={securityAckChecked}
            onToggleSecurityAck={setSecurityAckChecked}
            onDownloadAllSoftware={handleDownloadAllSoftware}
            onDownloadCompleteSetup={handleDownloadCompleteSetup}
            onDownloadRepoOnly={handleDownloadRepoOnly}
          />

          <DetailsAccordion analysis={analysis} compatibility={compatibility} os={device.os} />
        </>
      )}
      <TokenGuideModal isOpen={showTokenGuide} onClose={() => setShowTokenGuide(false)} />
    </div>
  );
};

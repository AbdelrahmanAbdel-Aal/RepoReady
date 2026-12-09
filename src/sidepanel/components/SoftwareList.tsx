import React from 'react';
import { Download, ExternalLink } from 'lucide-react';
import type { DetectedRequirement, DeviceInfo, DownloadProgressItem } from '../../types';
import { resolveSafeDownloadAction } from '../../core/software-registry';

interface SoftwareListProps {
  requirements: DetectedRequirement[];
  device: DeviceInfo;
  downloads: Record<string, DownloadProgressItem>;
  onToggleRequirement: (softwareId: string) => void;
  onSelectAlternative: (group: string, softwareId: string) => void;
  onDownloadOne: (req: DetectedRequirement) => void;
}

export const SoftwareList: React.FC<SoftwareListProps> = ({
  requirements,
  device,
  downloads,
  onToggleRequirement,
  onSelectAlternative,
  onDownloadOne,
}) => {
  if (requirements.length === 0) {
    return (
      <section className="card">
        <div className="section-label">Required software</div>
        <div style={{ color: 'var(--text-muted)', fontSize: 12 }}>
          No external software runtime was detected as required for this repository.
        </div>
      </section>
    );
  }

  return (
    <section className="card">
      <div className="section-label">
        <span>Required software</span>
        <span>{requirements.filter((r) => r.selected).length} selected</span>
      </div>

      {requirements.map((req) => {
        const dl = downloads[req.softwareId];
        const action = req.registryEntry
          ? resolveSafeDownloadAction(req.registryEntry, device.os, device.arch)
          : null;
        const isAlt = req.status === 'alternative' && Boolean(req.alternativeGroup);

        return (
          <div key={req.softwareId} className="software-row">
            <div className="software-meta">
              <input
                type={isAlt ? 'radio' : 'checkbox'}
                name={isAlt ? req.alternativeGroup : req.softwareId}
                checked={req.selected}
                onChange={() =>
                  isAlt && req.alternativeGroup
                    ? onSelectAlternative(req.alternativeGroup, req.softwareId)
                    : onToggleRequirement(req.softwareId)
                }
              />
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span className="software-name">{req.name}</span>
                  {(req.requiredVersion || req.recommendedVersion) && (
                    <span className="badge">{req.requiredVersion ?? req.recommendedVersion}</span>
                  )}
                  <span className="badge">{isAlt ? 'choose one' : req.status}</span>
                </div>
                <div className="software-desc" title={req.shortDescription}>
                  {dl?.status === 'downloading'
                    ? 'Downloading...'
                    : dl?.status === 'complete'
                      ? 'Downloaded'
                      : dl?.status === 'manual-page'
                        ? 'Opened official download page'
                        : dl?.error
                          ? dl.error
                          : req.shortDescription}
                </div>
              </div>
            </div>

            <button
              className="icon-btn"
              onClick={() => onDownloadOne(req)}
              title={
                action?.mode === 'direct'
                  ? `Download ${req.name}`
                  : `Open official download page for ${req.name}`
              }
            >
              {action?.mode === 'direct' ? <Download size={14} /> : <ExternalLink size={14} />}
            </button>
          </div>
        );
      })}
    </section>
  );
};

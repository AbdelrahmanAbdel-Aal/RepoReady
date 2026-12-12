import React from 'react';
import { Archive, ExternalLink, Package } from 'lucide-react';
import type { LaunchReadinessInfo } from '../../core/repo-archetype';

interface ActionButtonsProps {
  launchReadiness: LaunchReadinessInfo;
  hasSelectedSoftware: boolean;
  isBuildingPackage: boolean;
  requiresSecurityAck: boolean;
  securityAckChecked: boolean;
  onToggleSecurityAck: (checked: boolean) => void;
  onDownloadAllSoftware: () => void;
  onDownloadCompleteSetup: () => void;
  onDownloadRepoOnly: () => void;
}

export const ActionButtons: React.FC<ActionButtonsProps> = ({
  launchReadiness,
  hasSelectedSoftware,
  isBuildingPackage,
  requiresSecurityAck,
  securityAckChecked,
  onToggleSecurityAck,
  onDownloadAllSoftware,
  onDownloadCompleteSetup,
  onDownloadRepoOnly,
}) => (
  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
    {requiresSecurityAck && (
      <div className="error-banner" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div>
          <strong>High-Risk Repository Warning:</strong> Critical or high-risk security findings were detected. Review the Security Audit above before downloading.
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer', color: 'var(--text-primary)' }}>
          <input
            type="checkbox"
            checked={securityAckChecked}
            onChange={(e) => onToggleSecurityAck(e.target.checked)}
          />
          <span>I have reviewed the security warnings</span>
        </label>
      </div>
    )}

    <div
      className={`launch-readiness ${launchReadiness.status}`}
      role="status"
      aria-live="polite"
    >
      <div className="launch-readiness-label">{launchReadiness.label}</div>
      <div className="launch-readiness-subtext">{launchReadiness.subtext}</div>
    </div>

    <button
      className="btn-primary"
      disabled={isBuildingPackage || (requiresSecurityAck && !securityAckChecked)}
      onClick={onDownloadCompleteSetup}
    >
      <span style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
        <Package size={16} />
        {isBuildingPackage ? 'Building Setup Package...' : 'Download Complete Setup'}
      </span>
      <span className="btn-subtext">Project files · Installer · Launcher</span>
    </button>

    <button
      className="btn-secondary"
      disabled={!hasSelectedSoftware}
      onClick={onDownloadAllSoftware}
    >
      <ExternalLink size={15} />
      <span>Open Official Install Pages</span>
    </button>

    <button className="btn-secondary" onClick={onDownloadRepoOnly}>
      <Archive size={14} />
      <span>Download Repository ZIP</span>
    </button>
  </div>
);

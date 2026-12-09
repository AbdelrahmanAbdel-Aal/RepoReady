import React from 'react';
import { Archive, ExternalLink, Package } from 'lucide-react';

interface ActionButtonsProps {
  hasSelectedSoftware: boolean;
  isBuildingPackage: boolean;
  onDownloadAllSoftware: () => void;
  onDownloadCompleteSetup: () => void;
  onDownloadRepoOnly: () => void;
}

export const ActionButtons: React.FC<ActionButtonsProps> = ({
  hasSelectedSoftware,
  isBuildingPackage,
  onDownloadAllSoftware,
  onDownloadCompleteSetup,
  onDownloadRepoOnly,
}) => (
  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
    <button
      className="btn-primary"
      disabled={isBuildingPackage}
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

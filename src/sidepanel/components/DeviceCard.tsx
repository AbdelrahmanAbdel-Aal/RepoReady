import React, { useState } from 'react';
import { Monitor, Pencil } from 'lucide-react';
import type { CompatibilityReport, CpuArchitecture, DeviceInfo, OperatingSystem } from '../../types';
import { formatDeviceLabel } from '../../core/device-detection';

interface DeviceCardProps {
  device: DeviceInfo;
  compatibility?: CompatibilityReport;
  onOverrideDevice: (os: OperatingSystem, arch: CpuArchitecture) => void;
}

function formatOsDisplayName(os: OperatingSystem): string {
  if (os === 'windows') return 'Windows';
  if (os === 'macos') return 'macOS';
  if (os === 'linux') return 'Linux';
  return 'your device';
}

function getCompatibilityTooltipLines(
  compatibility: CompatibilityReport,
  device: DeviceInfo
): string[] {
  if (compatibility.level === 'compatible') {
    return [`All detected dependencies and scripts support ${formatOsDisplayName(device.os)}`];
  }

  const reasons = [...compatibility.blockers, ...compatibility.warnings].filter(Boolean);
  if (reasons.length > 0) {
    return reasons.slice(0, 3);
  }

  if (compatibility.deviceNotes.length > 0) {
    return compatibility.deviceNotes.slice(0, 2);
  }

  return [compatibility.summary];
}

export const DeviceCard: React.FC<DeviceCardProps> = ({
  device,
  compatibility,
  onOverrideDevice,
}) => {
  const [editing, setEditing] = useState(false);
  const [os, setOs] = useState<OperatingSystem>(device.os === 'unknown' ? 'windows' : device.os);
  const [arch, setArch] = useState<CpuArchitecture>(device.arch === 'unknown' ? 'x64' : device.arch);

  const tooltipLines = compatibility ? getCompatibilityTooltipLines(compatibility, device) : [];
  const tooltipTitle = tooltipLines.join(' · ');

  return (
    <section className="card">
      <div className="header-row">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Monitor size={16} color="#8b949e" />
          <div>
            <div style={{ fontWeight: 600 }}>{formatDeviceLabel(device)}</div>
            <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
              {device.isOverridden ? 'Manual device selection' : 'Detected device'}
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {compatibility && (
            <span className="badge-tooltip-wrap">
              <span
                className={`badge ${compatibility.level} badge-help`}
                tabIndex={0}
                title={tooltipTitle}
                aria-label={`${compatibility.level}: ${tooltipTitle}`}
              >
                {compatibility.level}
              </span>
              <span className="badge-tooltip" role="tooltip">
                {tooltipLines.map((line, i) => (
                  <span key={i} className="badge-tooltip-line">
                    {line}
                  </span>
                ))}
              </span>
            </span>
          )}
          <button
            className="icon-btn"
            onClick={() => setEditing((v) => !v)}
            title="Correct detected OS or CPU architecture"
          >
            <Pencil size={13} />
          </button>
        </div>
      </div>

      {editing && (
        <div style={{ display: 'flex', gap: 6, marginTop: 10 }}>
          <select
            className="url-input"
            value={os}
            onChange={(e) => setOs(e.target.value as OperatingSystem)}
          >
            <option value="windows">Windows</option>
            <option value="macos">macOS</option>
            <option value="linux">Linux</option>
          </select>
          <select
            className="url-input"
            value={arch}
            onChange={(e) => setArch(e.target.value as CpuArchitecture)}
          >
            <option value="x64">x64</option>
            <option value="arm64">ARM64</option>
            <option value="x86">x86</option>
          </select>
          <button
            className="icon-btn"
            style={{ padding: '0 10px', fontSize: 12, fontWeight: 600 }}
            onClick={() => {
              onOverrideDevice(os, arch);
              setEditing(false);
            }}
          >
            Apply
          </button>
        </div>
      )}
    </section>
  );
};

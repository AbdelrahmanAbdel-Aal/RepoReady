import React, { useState } from 'react';
import { ChevronDown, ChevronRight, Download, ShieldAlert, ShieldCheck, ShieldQuestion } from 'lucide-react';
import type { OperatingSystem, SecurityAuditReport } from '../../types';

interface SecurityAuditCardProps {
  audit: SecurityAuditReport | null;
  scanning: boolean;
  os: OperatingSystem;
  onExportReport: () => void;
}

export const SecurityAuditCard: React.FC<SecurityAuditCardProps> = ({
  audit,
  scanning,
  os,
  onExportReport,
}) => {
  const [expanded, setExpanded] = useState(false);

  if (scanning) {
    return (
      <section className="card">
        <div className="section-label">
          <span>Trust &amp; Security Audit</span>
          <span className="badge">Scanning...</span>
        </div>
        <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
          Auditing dependencies (OSV.dev), install hooks, scripts, and lockfiles...
        </div>
      </section>
    );
  }

  if (!audit) return null;

  const badgeClass =
    audit.riskLevel === 'low'
      ? 'compatible'
      : audit.riskLevel === 'moderate'
        ? 'partial'
        : 'incompatible';

  const riskLabel =
    audit.riskLevel === 'low'
      ? 'Low Risk'
      : audit.riskLevel === 'moderate'
        ? 'Moderate Risk'
        : 'High Risk';

  const ShieldIcon =
    audit.riskLevel === 'low'
      ? ShieldCheck
      : audit.riskLevel === 'moderate'
        ? ShieldQuestion
        : ShieldAlert;

  const targetOs: OperatingSystem = os === 'unknown' ? 'windows' : os;

  return (
    <section className="card">
      <div className="section-label" style={{ marginBottom: 6 }}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--text-primary)' }}>
          <ShieldIcon size={15} />
          Trust &amp; Security Audit
        </span>
        <span className={`badge ${badgeClass}`}>
          {audit.trustScore}/100 · {riskLabel}
        </span>
      </div>

      <div className="audit-grid">
        <div className="audit-cell">
          <span>CVE Check</span>
          <strong>{audit.categoryScores.cve}/25</strong>
        </div>
        <div className="audit-cell">
          <span>Scripts &amp; Hooks</span>
          <strong>{audit.categoryScores.scriptSafety}/30</strong>
        </div>
        <div className="audit-cell">
          <span>Hygiene</span>
          <strong>{audit.categoryScores.hygiene}/25</strong>
        </div>
        <div className="audit-cell">
          <span>Provenance</span>
          <strong>{audit.categoryScores.provenance}/20</strong>
        </div>
      </div>

      {audit.officialSources.length > 0 && (
        <div style={{ marginTop: 8 }}>
          <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 4 }}>
            Official Binary Sources ({targetOs === 'macos' ? 'macOS' : targetOs === 'linux' ? 'Linux' : 'Windows'}):
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
            {audit.officialSources.map((src) => {
              const pkgId =
                targetOs === 'macos'
                  ? src.macosBrew ?? src.npmGlobalPackage
                  : targetOs === 'linux'
                    ? src.linuxPackages ?? src.npmGlobalPackage
                    : src.windowsWinget ?? src.npmGlobalPackage;
              return (
                <span
                  key={src.softwareId}
                  className={`badge ${src.verified ? 'compatible' : ''}`}
                  title={pkgId ? `Verified: ${pkgId}` : `Official site: ${src.officialPage}`}
                >
                  {src.name}: {pkgId ?? 'Official site'}
                </span>
              );
            })}
          </div>
        </div>
      )}

      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 10 }}>
        <button
          type="button"
          className="accordion-trigger"
          style={{ flex: 1, fontSize: 12 }}
          onClick={() => setExpanded((v) => !v)}
        >
          <span>
            {audit.findings.length === 0
              ? 'No security warnings found'
              : `View ${audit.findings.length} security finding(s)`}
          </span>
          {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </button>

        <button
          type="button"
          className="btn-secondary"
          style={{ width: 'auto', padding: '5px 10px', fontSize: 11 }}
          onClick={onExportReport}
          title="Export standalone security audit report without downloading the repository"
        >
          <Download size={12} />
          <span>Export Security Report</span>
        </button>
      </div>

      {expanded && audit.findings.length > 0 && (
        <div className="audit-findings">
          {audit.findings.map((f) => (
            <div key={f.id} className="audit-finding-row">
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                <strong style={{ fontSize: 11, color: 'var(--text-primary)' }}>{f.title}</strong>
                <span
                  className={`badge ${
                    f.severity === 'critical' || f.severity === 'high'
                      ? 'incompatible'
                      : f.severity === 'medium'
                        ? 'partial'
                        : ''
                  }`}
                >
                  {f.severity}
                </span>
              </div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>
                {f.description}
              </div>
              {f.filePath && (
                <div style={{ fontSize: 10, color: 'var(--accent)', marginTop: 2 }}>
                  <code>{f.filePath}</code>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
};

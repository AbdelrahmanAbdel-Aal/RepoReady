import React, { useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, Download, ShieldAlert, ShieldCheck, ShieldQuestion } from 'lucide-react';
import type { OperatingSystem, SecurityAuditReport } from '../../types';
import { formatRiskLabel } from '../../core/security-scanner';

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
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [findingsOpen, setFindingsOpen] = useState(false);

  useEffect(() => {
    if (!audit) return;
    setDetailsOpen(audit.riskLevel === 'high');
    setFindingsOpen(audit.riskLevel === 'high');
  }, [audit]);

  if (scanning) {
    return (
      <section className="card">
        <div className="section-label">
          <span>Security Check</span>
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

  const statusLabel = formatRiskLabel(audit.riskLevel);

  const summaryText =
    audit.riskLevel === 'low'
      ? 'Verified official sources · No malicious scripts detected'
      : audit.riskLevel === 'moderate'
        ? 'Some dependency or config warnings · Click to inspect'
        : 'High-risk patterns detected · Review details before running';

  const ShieldIcon =
    audit.riskLevel === 'low'
      ? ShieldCheck
      : audit.riskLevel === 'moderate'
        ? ShieldQuestion
        : ShieldAlert;

  const targetOs: OperatingSystem = os === 'unknown' ? 'windows' : os;

  const categories = [
    { label: 'CVE Check', score: audit.categoryScores.cve, max: 25 },
    { label: 'Scripts & Hooks', score: audit.categoryScores.scriptSafety, max: 30 },
    { label: 'Hygiene', score: audit.categoryScores.hygiene, max: 25 },
    { label: 'Provenance', score: audit.categoryScores.provenance, max: 20 },
  ];

  return (
    <section className="card">
      <button
        type="button"
        className="audit-header-btn"
        aria-expanded={detailsOpen}
        onClick={() => setDetailsOpen((v) => !v)}
      >
        <div className="audit-header-top">
          <span className="audit-header-title">
            <ShieldIcon size={15} />
            <span>Security Check</span>
            <span className={`badge ${badgeClass}`}>{statusLabel}</span>
          </span>
          <span className="audit-toggle-hint">
            {detailsOpen ? 'Hide \u25B4' : 'Details \u25BE'}
          </span>
        </div>
        <div className="audit-summary">{summaryText}</div>
      </button>

      {detailsOpen && (
        <div className="audit-details">
          <div className="audit-score-row">
            <span>Numeric Trust Score</span>
            <strong>{audit.trustScore}/100</strong>
          </div>

          <div className="audit-grid">
            {categories.map((cat) => {
              const pct = Math.round((cat.score / cat.max) * 100);
              return (
                <div key={cat.label} className="audit-cell-col">
                  <div className="audit-cell-head">
                    <span>{cat.label}</span>
                    <strong>
                      {cat.score}/{cat.max}
                    </strong>
                  </div>
                  <div className="audit-bar-track">
                    <div
                      className="audit-bar-fill"
                      style={{
                        width: `${pct}%`,
                        background:
                          pct >= 80
                            ? 'var(--success)'
                            : pct >= 50
                              ? 'var(--warning)'
                              : 'var(--danger)',
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          {audit.officialSources.length > 0 && (
            <div style={{ marginTop: 10 }}>
              <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 4 }}>
                Official Binary Sources (
                {targetOs === 'macos' ? 'macOS' : targetOs === 'linux' ? 'Linux' : 'Windows'}):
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
              onClick={() => setFindingsOpen((v) => !v)}
            >
              <span>
                {audit.findings.length === 0
                  ? 'No security warnings found'
                  : `View ${audit.findings.length} security finding(s)`}
              </span>
              {findingsOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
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

          {findingsOpen && audit.findings.length > 0 && (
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
        </div>
      )}
    </section>
  );
};

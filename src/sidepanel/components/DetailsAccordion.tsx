import React, { useState } from 'react';
import { ChevronDown, ChevronRight, FileText, ShieldCheck, Wrench } from 'lucide-react';
import type { CompatibilityReport, OperatingSystem, RepositoryAnalysis } from '../../types';

import { localizeNextStepsForOs } from '../../core/repo-archetype';
import { sanitizeFolderName } from '../../core/security-validator';

interface DetailsAccordionProps {
  analysis: RepositoryAnalysis;
  compatibility: CompatibilityReport;
  os: OperatingSystem;
}

export const DetailsAccordion: React.FC<DetailsAccordionProps> = ({
  analysis,
  compatibility,
  os,
}) => {
  const [openKey, setOpenKey] = useState<string | null>('guide');
  const toggle = (key: string) => setOpenKey((cur) => (cur === key ? null : key));
  const safeRepoName = sanitizeFolderName(analysis.repo.repo);
  const nextSteps = localizeNextStepsForOs(analysis.nextSteps ?? [], analysis, os);

  return (
    <section className="card">
      <div className="accordion-item">
        <button className="accordion-trigger" onClick={() => toggle('guide')}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <FileText size={14} /> How to use this project
          </span>
          {openKey === 'guide' ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
        </button>
        {openKey === 'guide' && (
          <div className="accordion-body">
            <p style={{ marginTop: 0, color: 'var(--text-primary)' }}>{analysis.purpose}</p>
            <ol style={{ paddingLeft: 18, margin: '6px 0' }}>
              <li>Click <strong>Download Complete Setup</strong> above.</li>
              <li>Extract the downloaded ZIP file to a folder.</li>
              {os === 'macos' ? (
                <>
                  <li>Double-click <code>Start {safeRepoName}.app</code> (first time: right-click → <strong>Open</strong>).</li>
                  <li>First run sets up dependencies in <code>{safeRepoName}/</code> and launches ({analysis.projectType}); repeat runs open immediately.</li>
                </>
              ) : os === 'linux' ? (
                <>
                  <li>Run or double-click <code>START-{safeRepoName}.desktop</code> (or run <code>./{safeRepoName}/_repoready/run.sh</code>).</li>
                  <li>First run sets up dependencies in <code>{safeRepoName}/</code> and launches ({analysis.projectType}); repeat runs open immediately.</li>
                </>
              ) : (
                <>
                  <li>Double-click <code>START-{safeRepoName}.bat</code>.</li>
                  <li>First run sets up dependencies in <code>{safeRepoName}/</code> and launches ({analysis.projectType}); repeat runs open immediately.</li>
                </>
              )}
            </ol>
            {nextSteps.length > 0 && (
              <div style={{ marginTop: 8, padding: '8px 10px', borderRadius: 7, background: 'var(--bg-canvas)', border: '1px solid var(--border-default)' }}>
                <strong style={{ color: 'var(--text-primary)' }}>Next Steps for This Project:</strong>
                <ul style={{ paddingLeft: 16, margin: '4px 0 0 0' }}>
                  {nextSteps.map((s) => (
                    <li key={s.archetype} style={{ marginTop: 3 }}>
                      <strong style={{ color: 'var(--text-primary)' }}>{s.title}:</strong> {s.description}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {analysis.accountsAndKeys.length > 0 && (
              <p>
                <strong>Accounts / API Keys:</strong> {analysis.accountsAndKeys.join('; ')}
              </p>
            )}
          </div>
        )}
      </div>

      <div className="accordion-item">
        <button className="accordion-trigger" onClick={() => toggle('evidence')}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <Wrench size={14} /> Installation requirements &amp; evidence
          </span>
          {openKey === 'evidence' ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
        </button>
        {openKey === 'evidence' && (
          <div className="accordion-body">
            <div>Confidence: <strong>{analysis.analysisConfidence}</strong> · Inspected {analysis.inspectedFiles.length} files</div>
            {analysis.requirements.map((r) => (
              <div key={r.softwareId} style={{ marginTop: 6 }}>
                <strong style={{ color: 'var(--text-primary)' }}>{r.name}</strong> —{' '}
                {r.evidence.map((e) => `${e.sourceFile} (${e.reason})`).join('; ')}
              </div>
            ))}
            {analysis.completenessNotes.map((n, i) => (
              <div key={i} style={{ marginTop: 6, color: 'var(--warning)' }}>• {n}</div>
            ))}
          </div>
        )}
      </div>

      <div className="accordion-item">
        <button className="accordion-trigger" onClick={() => toggle('security')}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <ShieldCheck size={14} /> Compatibility &amp; Security
          </span>
          {openKey === 'security' ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
        </button>
        {openKey === 'security' && (
          <div className="accordion-body">
            <div><strong>{compatibility.summary}</strong></div>
            {compatibility.blockers.map((b, i) => (
              <div key={i} style={{ color: 'var(--danger)', marginTop: 4 }}>Blocker: {b}</div>
            ))}
            {compatibility.deviceNotes.map((n, i) => (
              <div key={i} style={{ marginTop: 4 }}>• {n}</div>
            ))}
            {analysis.securityWarnings.map((w, i) => (
              <div key={i} style={{ marginTop: 6 }}>
                <strong style={{ color: w.severity === 'blocked' ? 'var(--danger)' : 'var(--text-primary)' }}>
                  [{w.severity.toUpperCase()}] {w.title}:
                </strong>{' '}
                {w.detail}
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
};

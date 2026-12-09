import React, { useState } from 'react';
import { ChevronDown, ChevronRight, FileText, ShieldCheck, Wrench } from 'lucide-react';
import type { CompatibilityReport, OperatingSystem, RepositoryAnalysis } from '../../types';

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
                  <li>Double-click <code>1-SETUP.command</code> (or run <code>chmod +x *.command &amp;&amp; ./1-SETUP.command</code>).</li>
                  <li>Run <code>2-VERIFY.command</code> to check your setup.</li>
                  <li>Run <code>3-START.command</code> to launch ({analysis.projectType}).</li>
                </>
              ) : os === 'linux' ? (
                <>
                  <li>Run <code>chmod +x *.sh &amp;&amp; ./1-SETUP.sh</code> and approve required installations.</li>
                  <li>Run <code>./2-VERIFY.sh</code> to check your setup.</li>
                  <li>Run <code>./3-START.sh</code> to launch ({analysis.projectType}).</li>
                </>
              ) : (
                <>
                  <li>Double-click <code>1-SETUP.bat</code> and approve required installations.</li>
                  <li>Double-click <code>2-VERIFY.bat</code> to check your setup.</li>
                  <li>Double-click <code>3-START.bat</code> to launch ({analysis.projectType}).</li>
                </>
              )}
            </ol>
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

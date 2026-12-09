import React, { useEffect } from 'react';
import { ExternalLink, X } from 'lucide-react';

interface TokenGuideModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const TokenGuideModal: React.FC<TokenGuideModalProps> = ({ isOpen, onClose }) => {
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="token-guide-title"
      onClick={onClose}
    >
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2 id="token-guide-title" className="modal-title">
            How to Get a GitHub Token
          </h2>
          <button
            type="button"
            className="info-icon-btn"
            aria-label="Close token guide"
            title="Close"
            onClick={onClose}
          >
            <X size={13} />
          </button>
        </div>

        <div className="modal-section">
          <div className="modal-section-title">Recommended (Easiest — Classic Token)</div>
          <ol className="modal-steps">
            <li>
              Open GitHub{' '}
              <strong>Settings → Developer settings → Personal access tokens → Tokens (classic)</strong>{' '}
              or open{' '}
              <a
                href="https://github.com/settings/tokens/new"
                target="_blank"
                rel="noopener noreferrer"
                className="modal-link"
              >
                github.com/settings/tokens/new
                <ExternalLink size={11} style={{ marginLeft: 3, verticalAlign: 'middle' }} />
              </a>
              .
            </li>
            <li>
              Click <strong>Generate new token (classic)</strong>, give it a note (e.g.,{' '}
              <code>RepoReady</code>), and check the <code>repo</code> box.
            </li>
            <li>
              Click <strong>Generate token</strong>, copy the <code>ghp_...</code> token, and paste
              it into RepoReady (analysis runs automatically).
            </li>
          </ol>
        </div>

        <div className="modal-section">
          <div className="modal-section-title">Alternative (Fine-grained Token)</div>
          <p className="modal-text">
            If using a Fine-grained token (<code>github_pat_...</code>), select the specific
            repository under <strong>Repository access</strong> AND set{' '}
            <strong>Permissions → Repository permissions → Contents</strong> to{' '}
            <strong>Read-only</strong>.
          </p>
        </div>

        <div className="modal-privacy">
          <strong>Privacy Note:</strong> Your token is stored locally in your browser only and is
          never sent anywhere except GitHub&apos;s API.
        </div>
      </div>
    </div>
  );
};

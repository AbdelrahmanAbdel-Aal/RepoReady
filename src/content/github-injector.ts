const BUTTON_ID = 'repoready-github-btn';

function isGitHubRepoPage(): boolean {
  const parts = window.location.pathname.split('/').filter(Boolean);
  if (parts.length < 2) return false;
  const reserved = new Set([
    'settings', 'marketplace', 'explore', 'topics', 'trending',
    'notifications', 'issues', 'pulls', 'organizations', 'orgs', 'login', 'signup',
  ]);
  return !reserved.has(parts[0].toLowerCase());
}

function createRepoReadyButton(): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.id = BUTTON_ID;
  btn.type = 'button';
  btn.textContent = 'RepoReady';
  btn.title = 'Open RepoReady Setup Assistant for this repository';
  btn.style.cssText = [
    'display: inline-flex',
    'align-items: center',
    'gap: 6px',
    'height: 28px',
    'padding: 0 12px',
    'margin-left: 8px',
    'border-radius: 6px',
    'border: 1px solid rgba(56, 139, 253, 0.55)',
    'background: #1f6feb',
    'color: #ffffff',
    'font-size: 12px',
    'font-weight: 600',
    'cursor: pointer',
    'line-height: 1',
    'vertical-align: middle',
  ].join(';');

  btn.addEventListener('mouseenter', () => {
    btn.style.background = '#388bfd';
  });
  btn.addEventListener('mouseleave', () => {
    btn.style.background = '#1f6feb';
  });

  btn.addEventListener('click', () => {
    chrome.runtime.sendMessage({
      type: 'OPEN_REPOREADY_PANEL',
      repoUrl: window.location.href,
    });
  });

  return btn;
}

function injectButton() {
  if (!isGitHubRepoPage()) return;
  if (document.getElementById(BUTTON_ID)) return;

  const actionsContainer =
    document.querySelector('ul.pagehead-actions') ||
    document.querySelector('#repository-details-container ul') ||
    document.querySelector('[data-testid="repository-container-header"] .d-flex');

  if (!actionsContainer) return;

  const btn = createRepoReadyButton();
  if (actionsContainer.tagName === 'UL') {
    const li = document.createElement('li');
    li.appendChild(btn);
    actionsContainer.prepend(li);
  } else {
    actionsContainer.appendChild(btn);
  }
}

injectButton();
document.addEventListener('turbo:load', injectButton);

const observer = new MutationObserver(() => {
  if (!document.getElementById(BUTTON_ID)) {
    injectButton();
  }
});
observer.observe(document.documentElement, { childList: true, subtree: true });

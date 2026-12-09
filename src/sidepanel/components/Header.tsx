import React from 'react';
import { Box, Moon, Settings, Sun } from 'lucide-react';

interface HeaderProps {
  repoFullName?: string;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  onToggleSettings: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  repoFullName,
  theme,
  onToggleTheme,
  onToggleSettings,
}) => (
  <header className="header-row">
    <div className="brand-group">
      <Box size={22} color="#58a6ff" />
      <div>
        <h1 className="brand-title">RepoReady</h1>
        <p className="brand-subtitle">
          {repoFullName ? repoFullName : 'From GitHub to ready to use'}
        </p>
      </div>
    </div>
    <div style={{ display: 'flex', gap: 6 }}>
      <button className="icon-btn" onClick={onToggleTheme} title="Toggle light/dark mode">
        {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
      </button>
      <button className="icon-btn" onClick={onToggleSettings} title="Settings">
        <Settings size={15} />
      </button>
    </div>
  </header>
);

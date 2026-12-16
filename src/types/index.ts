export type OperatingSystem = 'windows' | 'macos' | 'linux' | 'unknown';
export type CpuArchitecture = 'x64' | 'arm64' | 'x86' | 'unknown';
export type BrowserPlatform = 'chrome' | 'edge' | 'brave' | 'chromium' | 'unknown';

export interface DeviceInfo {
  os: OperatingSystem;
  arch: CpuArchitecture;
  browser: BrowserPlatform;
  osVersion?: string;
  archConfidence: 'high' | 'inferred' | 'unknown';
  isOverridden: boolean;
}

export interface RepoCoordinates {
  owner: string;
  repo: string;
  branch?: string;
  url: string;
  isReleaseUrl?: boolean;
}

export interface RepoMetadata {
  owner: string;
  repo: string;
  fullName: string;
  description: string;
  defaultBranch: string;
  commitSha: string;
  htmlUrl: string;
  homepage?: string;
  license?: string;
  stars: number;
  language?: string;
  topics: string[];
  sizeKb: number;
  updatedAt: string;
}

export type RequirementCategory = 'required' | 'optional' | 'recommended' | 'alternative';

export interface RequirementEvidence {
  sourceFile: string;
  snippet: string;
  reason: string;
}

export interface SoftwarePlatformTarget {
  os: OperatingSystem;
  arch: CpuArchitecture[];
  /** Verified direct installer URL only when official & stable; otherwise null */
  directDownloadUrl: string | null;
  officialDownloadPage: string;
  wingetId?: string;
  brewFormula?: string;
  brewCask?: string;
  aptPackage?: string;
  dnfPackage?: string;
  pacmanPackage?: string;
  npmGlobalPackage?: string;
  alternativeInstallCommand?: string;
  checksumUrl?: string;
}

export interface SoftwareRegistryEntry {
  id: string;
  name: string;
  shortDescription: string;
  category: 'runtime' | 'package-manager' | 'vcs' | 'container' | 'ai-agent' | 'build-tool' | 'shell';
  iconKey: string;
  homepage: string;
  recommendedVersion?: string;
  versionCheckCommand: string;
  versionRegex: string;
  platforms: SoftwarePlatformTarget[];
}

export interface DetectedRequirement {
  softwareId: string;
  name: string;
  shortDescription: string;
  requiredVersion?: string;
  recommendedVersion?: string;
  status: RequirementCategory;
  /** Non-empty when status === 'alternative' (e.g. 'ai-coding-agent') */
  alternativeGroup?: string;
  selected: boolean;
  evidence: RequirementEvidence[];
  registryEntry?: SoftwareRegistryEntry;
}

export type ProjectType =
  | 'web-app'
  | 'python-app'
  | 'node-app'
  | 'cli-tool'
  | 'ai-agent-workflow'
  | 'docker-app'
  | 'java-app'
  | 'rust-app'
  | 'go-app'
  | 'dotnet-app'
  | 'library'
  | 'documentation'
  | 'unknown';

export interface EnvVariableRequirement {
  name: string;
  required: boolean;
  description?: string;
  sourceFile: string;
  isSecretLikely: boolean;
}

export interface CommandStep {
  label: string;
  command: string;
  sourceFile: string;
  safe: boolean;
  riskReason?: string;
  requiresApproval: boolean;
}

export interface McpConfiguration {
  serverName: string;
  description: string;
  commandHint?: string;
  configPathHint?: string;
  sourceFile: string;
}

export type RepoArchetypeId =
  | 'release-url'
  | 'no-start-command'
  | 'library-sdk'
  | 'requires-api-keys'
  | 'requires-database-docker'
  | 'mobile-game'
  | 'embedded-hardware'
  | 'gpu-ml-heavy'
  | 'os-locked'
  | 'monorepo'
  | 'docs-only';

export interface RepoNextStepItem {
  archetype: RepoArchetypeId;
  title: string;
  description: string;
  actionItems?: string[];
}

export interface RepositoryAnalysis {
  repo: RepoMetadata;
  analyzedAt: string;
  analysisConfidence: 'high' | 'partial' | 'low';
  completenessNotes: string[];
  purpose: string;
  projectType: ProjectType;
  isExecutable: boolean;
  supportedOS: OperatingSystem[];
  osNotes: string[];
  requirements: DetectedRequirement[];
  frameworks: string[];
  externalServices: string[];
  envVariables: EnvVariableRequirement[];
  accountsAndKeys: string[];
  mcpConfigs: McpConfiguration[];
  installCommands: CommandStep[];
  verifyCommands: CommandStep[];
  launchCommands: CommandStep[];
  manualSteps: string[];
  inspectedFiles: string[];
  securityWarnings: SecurityFinding[];
  isReleaseUrl?: boolean;
  hasRunnableEntry?: boolean;
  nextSteps?: RepoNextStepItem[];
}

export type CompatibilityLevel = 'compatible' | 'partial' | 'incompatible' | 'unknown';

export interface CompatibilityReport {
  level: CompatibilityLevel;
  summary: string;
  warnings: string[];
  blockers: string[];
  deviceNotes: string[];
}

export interface SecurityFinding {
  severity: 'info' | 'warning' | 'blocked';
  title: string;
  detail: string;
  sourceFile?: string;
}

export type AuditSeverity = 'critical' | 'high' | 'medium' | 'low' | 'info';
export type AuditRiskLevel = 'low' | 'moderate' | 'high';
export type AuditPlatformScope = 'all' | 'windows' | 'macos' | 'linux';
export type AuditCategory = 'cve' | 'install-hooks' | 'script-safety' | 'hygiene' | 'provenance' | 'official-sources';

export interface SecurityAuditFinding {
  id: string;
  severity: AuditSeverity;
  category: AuditCategory;
  title: string;
  description: string;
  filePath?: string;
  platform: AuditPlatformScope;
}

export interface OfficialSourceVerification {
  softwareId: string;
  name: string;
  windowsWinget?: string;
  macosBrew?: string;
  linuxPackages?: string;
  npmGlobalPackage?: string;
  officialPage: string;
  verified: boolean;
}

export interface SecurityAuditReport {
  trustScore: number;
  riskLevel: AuditRiskLevel;
  categoryScores: {
    cve: number;
    scriptSafety: number;
    hygiene: number;
    provenance: number;
  };
  osvStatus: 'checked' | 'unavailable';
  osvQueriedCount: number;
  osvVulnerabilityCount: number;
  findings: SecurityAuditFinding[];
  officialSources: OfficialSourceVerification[];
  hasLockfile: boolean;
  auditedAt: string;
}

export type DownloadStatus = 'idle' | 'downloading' | 'complete' | 'failed' | 'manual-page';

export interface DownloadProgressItem {
  id: string;
  softwareId?: string;
  label: string;
  url: string;
  downloadId?: number;
  status: DownloadStatus;
  bytesReceived: number;
  totalBytes: number;
  error?: string;
}

export interface ExtensionSettings {
  theme: 'dark' | 'light';
  githubToken?: string;
  deviceOverride?: {
    os: OperatingSystem;
    arch: CpuArchitecture;
  } | null;
}

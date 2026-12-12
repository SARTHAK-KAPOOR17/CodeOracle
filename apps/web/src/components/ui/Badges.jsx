import { Globe, Lock, Bot } from 'lucide-react';
import { riskLevel } from '../../lib/format.js';

const pill =
  'inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium';

const STATUS = {
  queued:
    'border-zinc-400 dark:border-zinc-600 bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300',
  running:
    'border-sky-300 dark:border-sky-700 bg-sky-50 dark:bg-sky-950 text-sky-700 dark:text-sky-300',
  completed:
    'border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300',
  failed:
    'border-red-300 dark:border-red-700 bg-red-50 dark:bg-red-950 text-red-700 dark:text-red-300',
};

export function StatusBadge({ status }) {
  return (
    <span className={`${pill} ${STATUS[status] ?? STATUS.queued}`}>
      {status === 'running' && (
        <span aria-hidden="true" className="h-1.5 w-1.5 animate-pulse rounded-full bg-sky-400" />
      )}
      {status}
    </span>
  );
}

export const SEVERITY_STYLES = {
  critical: {
    badge:
      'border-red-300 dark:border-red-700 bg-red-50 dark:bg-red-950 text-red-700 dark:text-red-300',
    dot: 'bg-red-500',
    text: 'text-red-700 dark:text-red-400',
  },
  high: {
    badge:
      'border-orange-300 dark:border-orange-700 bg-orange-50 dark:bg-orange-950 text-orange-700 dark:text-orange-300',
    dot: 'bg-orange-500',
    text: 'text-orange-700 dark:text-orange-400',
  },
  medium: {
    badge:
      'border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950 text-amber-700 dark:text-amber-300',
    dot: 'bg-amber-400',
    text: 'text-amber-700 dark:text-amber-300',
  },
  low: {
    badge:
      'border-sky-200 dark:border-sky-800 bg-sky-50 dark:bg-sky-950 text-sky-700 dark:text-sky-300',
    dot: 'bg-sky-400',
    text: 'text-sky-700 dark:text-sky-300',
  },
};

export function SeverityBadge({ severity }) {
  return <span className={`${pill} ${SEVERITY_STYLES[severity]?.badge ?? ''}`}>{severity}</span>;
}

const SOURCE = {
  gitleaks: 'text-rose-700 dark:text-rose-300 bg-rose-500/10 ring-rose-500/30',
  eslint: 'text-violet-700 dark:text-violet-300 bg-violet-500/10 ring-violet-500/30',
  semgrep: 'text-teal-700 dark:text-teal-300 bg-teal-500/10 ring-teal-500/30',
  llm: 'text-orange-700 dark:text-orange-300 bg-orange-500/10 ring-orange-500/30',
};

/** Marks AI-written content (findings from the LLM, fixes). See /legal/ai. */
export function AiBadge({ label = 'AI-generated' }) {
  return (
    <span
      title="Written by an AI model. It can be wrong: review it before acting on it."
      className="inline-flex items-center gap-1 rounded-full bg-violet-100 px-2 py-0.5 text-[11px] font-medium text-violet-800 ring-1 ring-inset ring-violet-200 dark:bg-violet-500/15 dark:text-violet-200 dark:ring-violet-500/30"
    >
      <Bot className="h-3 w-3" aria-hidden="true" />
      {label}
    </span>
  );
}

export function SourceTag({ source }) {
  return (
    <span
      className={`inline-flex rounded px-1.5 py-0.5 font-mono text-[11px] ring-1 ring-inset ${SOURCE[source] ?? 'text-zinc-700 dark:text-zinc-300 ring-zinc-300 dark:ring-zinc-700'}`}
    >
      {source}
    </span>
  );
}

const RISK = {
  none: 'border-zinc-300 dark:border-zinc-700 bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400',
  low: 'border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300',
  medium:
    'border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950 text-amber-700 dark:text-amber-300',
  high: 'border-red-300 dark:border-red-700 bg-red-50 dark:bg-red-950 text-red-700 dark:text-red-300',
};

export function RiskChip({ score }) {
  const level = riskLevel(score);
  return (
    <span
      className={`${pill} ${RISK[level]} tabular-nums`}
      title={level === 'none' ? 'Risk score not available yet' : `Risk ${score}/100`}
    >
      {level === 'none' ? 'risk —' : `risk ${score}`}
    </span>
  );
}

export function VisibilityBadge({ isPrivate }) {
  const Icon = isPrivate ? Lock : Globe;
  return (
    <span
      className={`${pill} border-zinc-300 dark:border-zinc-700 bg-zinc-100 dark:bg-zinc-800/80 text-zinc-700 dark:text-zinc-300`}
    >
      <Icon className="h-3 w-3" aria-hidden="true" />
      {isPrivate ? 'Private' : 'Public'}
    </span>
  );
}

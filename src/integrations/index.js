/**
 * integrations/index.js — Sync engine.
 *
 * Defines a plugin interface for pulling data from external business
 * systems and converting each "event" into a permanent, linked Markdown
 * record in /archive/ or /org/decisions/.
 *
 * Each integration is a function that:
 *   1. Fetches events from an external system.
 *   2. Returns an array of MarkdownRecord objects.
 *   3. The sync engine writes them to disk and links them into the graph.
 */

import { writeFile, mkdir } from "fs/promises";
import { join, dirname } from "path";
import { existsSync } from "fs";

// ── Registry of all business integration adapters ────────────────

export const INTEGRATION_REGISTRY = {
  // ── Communication ──
  email: {
    name: "Email / Mail",
    targetDir: "archive/email",
    description: "Inbound/outbound email threads",
  },
  slack: {
    name: "Slack / Chat",
    targetDir: "archive/slack",
    description: "Channel messages, DMs, threads",
  },
  calendar: {
    name: "Calendar",
    targetDir: "archive/calendar",
    description: "Meeting events, invites, agendas",
  },

  // ── Finance & Legal ──
  accounting: {
    name: "Accounting / ERP",
    targetDir: "archive/accounting",
    description: "Invoices, expenses, journal entries",
  },
  tax: {
    name: "Tax Filing",
    targetDir: "archive/tax",
    description: "Tax returns, compliance records",
  },
  banking: {
    name: "Banking / Treasury",
    targetDir: "archive/banking",
    description: "Bank statements, transactions, reconciliation",
  },
  payroll: {
    name: "Payroll",
    targetDir: "archive/payroll",
    description: "Pay runs, deductions, benefits",
  },
  billing: {
    name: "Billing / Invoicing",
    targetDir: "archive/billing",
    description: "Customer invoices, payment tracking",
  },
  contracts: {
    name: "Contracts / Legal",
    targetDir: "archive/contracts",
    description: "Signed agreements, NDAs, amendments",
  },

  // ── People & HR ──
  hr: {
    name: "HR / People Ops",
    targetDir: "archive/hr",
    description: "Onboarding, reviews, PTO, org changes",
  },
  timeTracking: {
    name: "Time Tracking",
    targetDir: "archive/time",
    description: "Logged hours, timesheets, utilization",
  },
  recruiting: {
    name: "Recruiting / ATS",
    targetDir: "archive/recruiting",
    description: "Candidates, interviews, offers",
  },

  // ── Product & Engineering ──
  projectManagement: {
    name: "Project Management",
    targetDir: "archive/pm",
    description: "Tickets, sprints, epics (Jira, Linear, etc.)",
  },
  git: {
    name: "Git / Version Control",
    targetDir: "archive/git",
    description: "Commits, PRs, releases",
  },
  cicd: {
    name: "CI/CD",
    targetDir: "archive/cicd",
    description: "Build results, deployments, incidents",
  },
  monitoring: {
    name: "Monitoring / Observability",
    targetDir: "archive/monitoring",
    description: "Alerts, incidents, SLA breaches",
  },

  // ── Sales & Marketing ──
  crm: {
    name: "CRM",
    targetDir: "archive/crm",
    description: "Deals, contacts, pipeline changes",
  },
  marketing: {
    name: "Marketing Automation",
    targetDir: "archive/marketing",
    description: "Campaigns, leads, attribution",
  },
  analytics: {
    name: "Analytics",
    targetDir: "archive/analytics",
    description: "Traffic, conversions, dashboards snapshots",
  },
  support: {
    name: "Customer Support",
    targetDir: "archive/support",
    description: "Tickets, CSAT, escalations",
  },

  // ── Infrastructure & Operations ──
  cloud: {
    name: "Cloud / Infra",
    targetDir: "archive/cloud",
    description: "Resource provisioning, cost reports",
  },
  security: {
    name: "Security / Compliance",
    targetDir: "archive/security",
    description: "Audits, vulnerability scans, compliance checks",
  },
  procurement: {
    name: "Procurement / Vendors",
    targetDir: "archive/procurement",
    description: "Purchase orders, vendor evaluations",
  },

  // ── Knowledge & Documentation ──
  wiki: {
    name: "Wiki / Knowledge Base",
    targetDir: "archive/wiki",
    description: "Confluence, Notion exports, internal docs",
  },
  fileStorage: {
    name: "File Storage",
    targetDir: "archive/files",
    description: "Drive, Dropbox, SharePoint document index",
  },
};

/**
 * Convert an external event into a Markdown record.
 *
 * @param {Object} event — normalized event from any integration
 * @param {string} event.id — unique event identifier
 * @param {string} event.title — human-readable title
 * @param {string} event.source — integration key (e.g. "email")
 * @param {string} event.date — ISO date string
 * @param {string} event.body — event content / description
 * @param {string[]} [event.relatedNodes] — wikilinks to related graph nodes
 * @param {Object} [event.metadata] — additional frontmatter fields
 * @returns {string} Markdown content
 */
export function eventToMarkdown(event) {
  const fm = {
    title: event.title,
    type: "archive",
    source: event.source,
    sourceId: event.id,
    created: event.date,
    status: "archived",
    ...event.metadata,
  };

  const yamlLines = Object.entries(fm)
    .map(([k, v]) => {
      if (Array.isArray(v)) return `${k}:\n${v.map((i) => `  - ${i}`).join("\n")}`;
      return `${k}: ${typeof v === "string" && v.includes(":") ? `"${v}"` : v}`;
    })
    .join("\n");

  const links =
    event.relatedNodes?.length > 0
      ? `\n## Related\n${event.relatedNodes.map((n) => `- [[${n}]]`).join("\n")}\n`
      : "";

  return `---\n${yamlLines}\n---\n\n# ${event.title}\n\n${event.body || ""}${links}`;
}

/**
 * Write a batch of events to disk as Markdown files.
 *
 * @param {string} rootDir — vault root
 * @param {string} integrationKey — key from INTEGRATION_REGISTRY
 * @param {Object[]} events — array of normalized event objects
 * @returns {string[]} — list of created file paths (relative)
 */
export async function syncEvents(rootDir, integrationKey, events) {
  const reg = INTEGRATION_REGISTRY[integrationKey];
  if (!reg) throw new Error(`Unknown integration: ${integrationKey}`);

  const targetDir = join(rootDir, reg.targetDir);
  if (!existsSync(targetDir)) {
    await mkdir(targetDir, { recursive: true });
  }

  const created = [];

  for (const event of events) {
    const slug = slugify(event.title || event.id);
    const datePrefix = (event.date || new Date().toISOString()).slice(0, 10);
    const filename = `${datePrefix}-${slug}.md`;
    const filePath = join(targetDir, filename);

    const content = eventToMarkdown({ ...event, source: integrationKey });
    await writeFile(filePath, content, "utf-8");
    created.push(join(reg.targetDir, filename).replace(/\\/g, "/"));
  }

  return created;
}

function slugify(text) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);
}

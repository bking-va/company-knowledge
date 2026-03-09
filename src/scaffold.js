/**
 * scaffold.js — Vault initializer.
 *
 * Creates the mandatory directory structure and seed template files
 * so a new company vault is immediately usable.
 */

import { mkdir, writeFile } from "fs/promises";
import { join } from "path";
import { existsSync } from "fs";

const DIRS = [
  "org/decisions",
  "org/strategy",
  "org/people",
  "projects",
  "research",
  "transcripts",
  "archive",
];

const SEED_FILES = {
  "org/decisions/_moc.md": `---
title: Decisions MOC
type: moc
status: active
---

# Decisions — Map of Content

This index tracks all architectural, business, and organizational decisions.

## How to Add a Decision

1. Create a new file: \`org/decisions/YYYY-MM-DD-title.md\`
2. Use frontmatter: \`type: decision\`, \`status: draft|active|superseded\`
3. Link related context with \`[[wikilinks]]\`

## Active Decisions

<!-- Auto-populated by graph crawler -->
`,

  "org/strategy/_moc.md": `---
title: Strategy MOC
type: moc
status: active
---

# Strategy — Map of Content

Company-level strategic documents, OKRs, and planning artifacts.
`,

  "org/people/_moc.md": `---
title: People MOC
type: moc
status: active
---

# People — Map of Content

Skill graphs, role definitions, and team structure.

## Adding a Person

Create \`org/people/firstname-lastname.md\` with:
\`\`\`yaml
type: person
status: active
role: "Job Title"
team: "Team Name"
skills:
  - skill-1
  - skill-2
\`\`\`
`,

  "org/people/_template.md": `---
title: "Person Name"
type: person
status: active
role: ""
team: ""
skills: []
created: YYYY-MM-DD
---

# Person Name

## Skills & Expertise

## Current Projects

## Notes
`,

  "projects/_moc.md": `---
title: Projects MOC
type: moc
status: active
---

# Projects — Map of Content

Each project directory must contain:
- \`prd.md\` — Graph-based product requirement document
- \`repo/\` — Symlink to the actual code repository

## Active Projects

<!-- Auto-populated by graph crawler -->
`,

  "projects/_template-prd.md": `---
title: "Project Name — PRD"
type: project
status: draft
owner: []
created: YYYY-MM-DD
---

# Project Name — Product Requirements

## Problem Statement

## Stakeholders
<!-- Link to people: [[org/people/name]] -->

## Requirements

### Must Have

### Should Have

### Nice to Have

## Related Decisions
<!-- Link to decisions: [[org/decisions/date-title]] -->

## Success Metrics
`,

  "research/_moc.md": `---
title: Research MOC
type: moc
status: active
---

# Research — Map of Content

ICP profiles, competitive analysis, and domain knowledge.

## Ideal Customer Profiles

## Competitive Intelligence

## Domain Knowledge
`,

  "transcripts/_moc.md": `---
title: Transcripts MOC
type: moc
status: active
---

# Transcripts — Map of Content

Processed team conversations with extracted claims and action items.

## Processing Template

1. Record or paste raw transcript
2. Extract: claims, decisions, action items, questions
3. Link each extracted item to relevant nodes with \`[[wikilinks]]\`
`,

  "transcripts/_template.md": `---
title: "Meeting/Conversation Title"
type: transcript
status: processed
date: YYYY-MM-DD
participants: []
---

# Transcript Title

## Extracted Claims

## Decisions Made
<!-- Link to: [[org/decisions/...]] -->

## Action Items

## Open Questions
`,
};

/**
 * Initialize a new company vault at the given root directory.
 * @param {string} rootDir
 * @returns {string[]} list of created paths
 */
export async function initVault(rootDir) {
  const created = [];

  // Create directories
  for (const dir of DIRS) {
    const fullPath = join(rootDir, dir);
    if (!existsSync(fullPath)) {
      await mkdir(fullPath, { recursive: true });
      created.push(dir + "/");
    }
  }

  // Write seed files (only if they don't exist)
  for (const [relPath, content] of Object.entries(SEED_FILES)) {
    const fullPath = join(rootDir, relPath);
    if (!existsSync(fullPath)) {
      await mkdir(join(rootDir, relPath, ".."), { recursive: true });
      await writeFile(fullPath, content, "utf-8");
      created.push(relPath);
    }
  }

  return created;
}

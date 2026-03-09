/**
 * parser.js — Markdown-to-Node parser.
 *
 * Responsibilities:
 *   1. Extract YAML frontmatter (via gray-matter) into structured metadata.
 *   2. Extract all [[wikilinks]] (with optional alias [[target|alias]]).
 *   3. Extract #tags from body text.
 *   4. Return a normalized Node object for the graph.
 */

import matter from "gray-matter";
import { basename, dirname, relative, extname } from "path";

// Matches [[target]] and [[target|alias]]
const WIKILINK_RE = /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g;

// Matches standalone #tags (not inside frontmatter or code blocks)
const TAG_RE = /(?:^|\s)#([a-zA-Z0-9_/-]+)/g;

/**
 * Parse a single .md file's raw content into a graph node.
 *
 * @param {string} filePath  — absolute path to the .md file
 * @param {string} raw       — raw file contents (utf-8)
 * @param {string} rootDir   — absolute path to the vault root
 * @returns {GraphNode}
 */
export function parseFile(filePath, raw, rootDir) {
  const { data: frontmatter, content } = matter(raw);

  const relPath = relative(rootDir, filePath).replace(/\\/g, "/");
  const id = relPath.replace(extname(relPath), "");
  const title = frontmatter.title || basename(filePath, ".md");
  const dir = dirname(relPath).replace(/\\/g, "/");

  // Derive the "zone" from the top-level directory (org, projects, research, etc.)
  const zone = dir.split("/")[0] || "root";

  // Strip code blocks and inline code before extracting wikilinks
  const contentNoCode = content.replace(/```[\s\S]*?```/g, "").replace(/`[^`]+`/g, "");

  // Extract wikilinks
  const links = [];
  let m;
  while ((m = WIKILINK_RE.exec(contentNoCode)) !== null) {
    links.push({
      target: m[1].trim(),
      alias: m[2]?.trim() || null,
    });
  }

  // Extract tags from body (skip code fences)
  const tags = [];
  const bodyNoCode = content.replace(/```[\s\S]*?```/g, "");
  while ((m = TAG_RE.exec(bodyNoCode)) !== null) {
    tags.push(m[1]);
  }

  // Merge with any frontmatter tags
  const allTags = [...new Set([...(frontmatter.tags || []), ...tags])];

  return {
    id,
    title,
    path: relPath,
    zone,
    directory: dir,
    frontmatter: sanitizeFrontmatter(frontmatter),
    links,
    tags: allTags,
    wordCount: content.split(/\s+/).filter(Boolean).length,
    bodyPreview: content.slice(0, 500).trim(),
  };
}

/**
 * Normalize frontmatter values for consistent downstream use.
 */
function sanitizeFrontmatter(fm) {
  const out = { ...fm };

  // Normalize 'type' to lowercase singular
  if (out.type) out.type = String(out.type).toLowerCase().trim();

  // Ensure 'status' is a string
  if (out.status) out.status = String(out.status).toLowerCase().trim();

  // Ensure 'owner' is always an array
  if (out.owner && !Array.isArray(out.owner)) {
    out.owner = [out.owner];
  }

  // Parse dates to ISO strings if present
  for (const key of ["created", "updated", "due", "date"]) {
    if (out[key] instanceof Date) {
      out[key] = out[key].toISOString().slice(0, 10);
    }
  }

  return out;
}

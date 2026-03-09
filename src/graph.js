/**
 * graph.js — The core Graph Crawler.
 *
 * Builds an in-memory directed graph from parsed nodes,
 * resolves wikilinks to actual file IDs, computes backlinks,
 * and exposes traversal/query methods.
 */

import { readFile } from "fs/promises";
import { resolve, join } from "path";
import { glob } from "glob";
import { parseFile } from "./parser.js";

export class CompanyGraph {
  constructor(rootDir) {
    this.rootDir = resolve(rootDir);
    /** @type {Map<string, GraphNode>} id -> node */
    this.nodes = new Map();
    /** @type {Map<string, Set<string>>} target id -> set of source ids */
    this.backlinks = new Map();
    /** @type {Map<string, string>} lowercase basename -> full id (for fuzzy link resolution) */
    this.nameIndex = new Map();
  }

  // ── Build ──────────────────────────────────────────────────────

  /**
   * Crawl the rootDir, parse every .md file, and build the graph.
   */
  async build() {
    const pattern = join(this.rootDir, "**/*.md").replace(/\\/g, "/");
    const files = await glob(pattern, { nodir: true });

    // Parse all files in parallel
    const entries = await Promise.all(
      files.map(async (filePath) => {
        const raw = await readFile(filePath, "utf-8");
        return parseFile(filePath, raw, this.rootDir);
      })
    );

    // Index nodes
    this.nodes.clear();
    this.nameIndex.clear();
    this.backlinks.clear();

    for (const node of entries) {
      this.nodes.set(node.id, node);
      this.nameIndex.set(node.title.toLowerCase(), node.id);
      // Also index by basename (e.g. "people/alice" -> findable by "alice")
      const base = node.id.split("/").pop().toLowerCase();
      if (!this.nameIndex.has(base)) {
        this.nameIndex.set(base, node.id);
      }
    }

    // Resolve links and compute backlinks
    for (const node of this.nodes.values()) {
      for (const link of node.links) {
        const resolvedId = this.resolveLink(link.target, node);
        link.resolvedId = resolvedId; // mutate in place

        if (resolvedId) {
          if (!this.backlinks.has(resolvedId)) {
            this.backlinks.set(resolvedId, new Set());
          }
          this.backlinks.get(resolvedId).add(node.id);
        }
      }
    }

    return this;
  }

  /**
   * Resolve a [[wikilink]] target string to a node ID.
   *
   * Resolution order:
   *   1. Exact match on node.id (e.g. "org/people/alice")
   *   2. Basename match (e.g. "alice" -> "org/people/alice")
   *   3. Title match (case-insensitive)
   *   4. null (unresolved / broken link)
   */
  resolveLink(target, sourceNode) {
    const normalized = target.replace(/\\/g, "/").replace(/\.md$/, "");

    // 1. Exact id match
    if (this.nodes.has(normalized)) return normalized;

    // 2. Relative to source directory
    const relative = sourceNode.directory + "/" + normalized;
    if (this.nodes.has(relative)) return relative;

    // 3. Basename / title index
    const lower = normalized.toLowerCase();
    const byName = this.nameIndex.get(lower);
    if (byName) return byName;

    // 4. Fuzzy: check if any node id ends with the target
    for (const id of this.nodes.keys()) {
      if (id.endsWith("/" + normalized) || id === normalized) return id;
    }

    // 5. Project alias: "project-foo" -> "projects/foo/prd"
    const projectMatch = normalized.match(/^project-(.+)$/i);
    if (projectMatch) {
      const projectPrd = `projects/${projectMatch[1]}/prd`;
      if (this.nodes.has(projectPrd)) return projectPrd;
      // Also try without the hyphen-to-slash conversion
      for (const id of this.nodes.keys()) {
        if (id.startsWith("projects/") && id.endsWith("/prd")) {
          const projName = id.split("/")[1];
          if (projName === projectMatch[1]) return id;
        }
      }
    }

    return null; // broken link
  }

  // ── Query ──────────────────────────────────────────────────────

  /** Get all nodes in a given zone (top-level directory). */
  getZone(zone) {
    return [...this.nodes.values()].filter((n) => n.zone === zone);
  }

  /** Get nodes matching a frontmatter query. */
  query(predicateFn) {
    return [...this.nodes.values()].filter(predicateFn);
  }

  /** Get immediate outbound neighbors of a node. */
  getOutbound(nodeId) {
    const node = this.nodes.get(nodeId);
    if (!node) return [];
    return node.links
      .map((l) => l.resolvedId)
      .filter(Boolean)
      .map((id) => this.nodes.get(id))
      .filter(Boolean);
  }

  /** Get all nodes that link TO this node. */
  getInbound(nodeId) {
    const sources = this.backlinks.get(nodeId);
    if (!sources) return [];
    return [...sources].map((id) => this.nodes.get(id)).filter(Boolean);
  }

  /** BFS traversal from a starting node, up to maxDepth. */
  traverse(startId, maxDepth = 3) {
    const visited = new Set();
    const result = [];
    const queue = [{ id: startId, depth: 0 }];

    while (queue.length > 0) {
      const { id, depth } = queue.shift();
      if (visited.has(id) || depth > maxDepth) continue;
      visited.add(id);

      const node = this.nodes.get(id);
      if (!node) continue;

      result.push({ ...node, depth });

      for (const link of node.links) {
        if (link.resolvedId && !visited.has(link.resolvedId)) {
          queue.push({ id: link.resolvedId, depth: depth + 1 });
        }
      }
    }

    return result;
  }

  /** Return all broken (unresolved) links across the graph. */
  getBrokenLinks() {
    const broken = [];
    for (const node of this.nodes.values()) {
      for (const link of node.links) {
        if (!link.resolvedId) {
          broken.push({ source: node.id, target: link.target });
        }
      }
    }
    return broken;
  }

  /** Return graph-level statistics. */
  getStats() {
    let totalLinks = 0;
    let brokenLinks = 0;
    const zones = {};

    for (const node of this.nodes.values()) {
      totalLinks += node.links.length;
      brokenLinks += node.links.filter((l) => !l.resolvedId).length;
      zones[node.zone] = (zones[node.zone] || 0) + 1;
    }

    return {
      totalNodes: this.nodes.size,
      totalLinks,
      brokenLinks,
      zones,
    };
  }

  // ── Export ──────────────────────────────────────────────────────

  /**
   * Export the full graph as a JSON-serializable object
   * suitable for feeding to an LLM as context.
   */
  toJSON({ includeBody = false, maxNodes = Infinity } = {}) {
    const nodes = [];
    let count = 0;

    for (const node of this.nodes.values()) {
      if (count >= maxNodes) break;

      const entry = {
        id: node.id,
        title: node.title,
        zone: node.zone,
        type: node.frontmatter.type || null,
        status: node.frontmatter.status || null,
        owner: node.frontmatter.owner || null,
        tags: node.tags,
        outbound: node.links.map((l) => l.resolvedId).filter(Boolean),
        inbound: [...(this.backlinks.get(node.id) || [])],
        frontmatter: node.frontmatter,
      };

      if (includeBody) {
        entry.bodyPreview = node.bodyPreview;
      }

      nodes.push(entry);
      count++;
    }

    return {
      rootDir: this.rootDir,
      crawledAt: new Date().toISOString(),
      stats: this.getStats(),
      nodes,
      edges: this.getEdgeList(),
    };
  }

  /** Flat list of edges for graph visualization / LLM consumption. */
  getEdgeList() {
    const edges = [];
    for (const node of this.nodes.values()) {
      for (const link of node.links) {
        if (link.resolvedId) {
          edges.push({
            source: node.id,
            target: link.resolvedId,
            alias: link.alias,
          });
        }
      }
    }
    return edges;
  }
}

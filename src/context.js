/**
 * context.js — LLM Context Builder.
 *
 * Takes a built CompanyGraph and produces a focused JSON payload
 * designed to fit within an LLM's context window. Supports:
 *   - Full dump (all nodes, no bodies)
 *   - Focused context (BFS from a seed node)
 *   - Zone slice (single zone like "org" or "projects")
 *   - Query-based extraction (filter by frontmatter predicates)
 */

/**
 * Build a full context payload from the graph.
 *
 * @param {import('./graph.js').CompanyGraph} graph
 * @param {Object} [opts]
 * @param {"full"|"zone"|"focus"|"query"} [opts.mode="full"]
 * @param {string} [opts.zone]       — zone name for mode="zone"
 * @param {string} [opts.focusNode]  — node id for mode="focus"
 * @param {number} [opts.depth=2]    — BFS depth for mode="focus"
 * @param {Object} [opts.filter]     — frontmatter filter for mode="query"
 * @param {boolean} [opts.includeBody=false]
 * @param {number} [opts.maxTokenEstimate=80000] — soft cap on output size
 * @returns {Object} JSON-serializable context
 */
export function buildContext(graph, opts = {}) {
  const {
    mode = "full",
    zone,
    focusNode,
    depth = 2,
    filter,
    includeBody = false,
    maxTokenEstimate = 80000,
  } = opts;

  let selectedNodes;

  switch (mode) {
    case "zone":
      if (!zone) throw new Error("mode=zone requires opts.zone");
      selectedNodes = graph.getZone(zone);
      break;

    case "focus":
      if (!focusNode) throw new Error("mode=focus requires opts.focusNode");
      selectedNodes = graph.traverse(focusNode, depth);
      break;

    case "query":
      if (!filter) throw new Error("mode=query requires opts.filter");
      selectedNodes = graph.query((node) => {
        return Object.entries(filter).every(([key, value]) => {
          const actual = node.frontmatter[key];
          if (Array.isArray(actual)) return actual.includes(value);
          return actual === value;
        });
      });
      break;

    case "full":
    default:
      selectedNodes = [...graph.nodes.values()];
      break;
  }

  // Build compact node representations
  const contextNodes = selectedNodes.map((node) => {
    const entry = {
      id: node.id,
      title: node.title,
      zone: node.zone,
      type: node.frontmatter.type || null,
      status: node.frontmatter.status || null,
      owner: node.frontmatter.owner || null,
      tags: node.tags.length > 0 ? node.tags : undefined,
      links_to: node.links
        .map((l) => l.resolvedId)
        .filter(Boolean),
      linked_from: [...(graph.backlinks.get(node.id) || [])],
    };

    if (includeBody) {
      entry.content_preview = node.bodyPreview;
    }

    // Include extra frontmatter fields not already extracted
    const extraFm = {};
    for (const [k, v] of Object.entries(node.frontmatter)) {
      if (!["type", "status", "owner", "tags", "title"].includes(k)) {
        extraFm[k] = v;
      }
    }
    if (Object.keys(extraFm).length > 0) {
      entry.metadata = extraFm;
    }

    return entry;
  });

  // Rough token estimation (~4 chars per token)
  const jsonStr = JSON.stringify(contextNodes);
  const estimatedTokens = Math.ceil(jsonStr.length / 4);

  // If over budget, trim body previews first, then truncate nodes
  let finalNodes = contextNodes;
  if (estimatedTokens > maxTokenEstimate) {
    // Strip body previews
    finalNodes = contextNodes.map(({ content_preview, ...rest }) => rest);

    // If still over, take highest-connectivity nodes
    const reEstimate = Math.ceil(JSON.stringify(finalNodes).length / 4);
    if (reEstimate > maxTokenEstimate) {
      finalNodes.sort((a, b) => {
        const aConn = (a.links_to?.length || 0) + (a.linked_from?.length || 0);
        const bConn = (b.links_to?.length || 0) + (b.linked_from?.length || 0);
        return bConn - aConn;
      });

      // Binary search for how many nodes fit
      let lo = 1, hi = finalNodes.length;
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        const size = JSON.stringify(finalNodes.slice(0, mid)).length / 4;
        if (size <= maxTokenEstimate) lo = mid;
        else hi = mid - 1;
      }
      finalNodes = finalNodes.slice(0, lo);
    }
  }

  return {
    _meta: {
      generated: new Date().toISOString(),
      mode,
      totalNodesInGraph: graph.nodes.size,
      nodesIncluded: finalNodes.length,
      estimatedTokens: Math.ceil(JSON.stringify(finalNodes).length / 4),
    },
    stats: graph.getStats(),
    nodes: finalNodes,
  };
}

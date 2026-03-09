/**
 * validate.js — Graph integrity validator.
 *
 * Checks:
 *   1. Every file has valid YAML frontmatter with required fields.
 *   2. All wikilinks resolve to existing nodes.
 *   3. Directory structure matches the mandatory contract.
 *   4. MOC files exist in each zone.
 *   5. Project directories contain prd.md.
 */

const REQUIRED_ZONES = ["org", "projects", "research", "transcripts"];
const REQUIRED_SUBDIRS = {
  org: ["decisions", "strategy", "people"],
};

/**
 * Validate a built graph and return a report.
 * @param {import('./graph.js').CompanyGraph} graph
 * @returns {ValidationReport}
 */
export function validateGraph(graph) {
  const errors = [];
  const warnings = [];

  // 1. Check required zones exist
  const existingZones = new Set([...graph.nodes.values()].map((n) => n.zone));
  for (const zone of REQUIRED_ZONES) {
    if (!existingZones.has(zone)) {
      errors.push({
        rule: "missing-zone",
        message: `Required zone /${zone}/ has no files`,
      });
    }
  }

  // 2. Check required subdirectories
  const existingDirs = new Set([...graph.nodes.values()].map((n) => n.directory));
  for (const [zone, subdirs] of Object.entries(REQUIRED_SUBDIRS)) {
    for (const sub of subdirs) {
      const expected = `${zone}/${sub}`;
      const hasFiles = [...existingDirs].some((d) => d === expected || d.startsWith(expected + "/"));
      if (!hasFiles) {
        warnings.push({
          rule: "missing-subdir",
          message: `Expected subdirectory /${expected}/ has no files`,
        });
      }
    }
  }

  // 3. Check MOC files in each zone
  for (const zone of existingZones) {
    const hasMoc = [...graph.nodes.values()].some(
      (n) => n.zone === zone && (n.frontmatter.type === "moc" || n.id.endsWith("/_moc"))
    );
    if (!hasMoc) {
      warnings.push({
        rule: "missing-moc",
        message: `Zone /${zone}/ has no Map of Content file (type: moc)`,
      });
    }
  }

  // 4. Check frontmatter on all files
  for (const node of graph.nodes.values()) {
    if (!node.frontmatter.type) {
      warnings.push({
        rule: "missing-type",
        message: `${node.path} is missing frontmatter 'type' field`,
        file: node.path,
      });
    }
  }

  // 5. Check broken links (skip CLAUDE.md and template files)
  const broken = graph.getBrokenLinks();
  for (const { source, target } of broken) {
    const isGenerated = source === "CLAUDE" || source.endsWith("/CLAUDE");
    const isTemplate = source.includes("_template");
    if (isGenerated || isTemplate) continue;

    errors.push({
      rule: "broken-link",
      message: `${source} links to [[${target}]] which does not exist`,
      file: source,
    });
  }

  // 6. Check project directories have prd.md
  const projectDirs = new Set();
  for (const node of graph.nodes.values()) {
    if (node.zone === "projects") {
      const projectName = node.directory.split("/")[1];
      if (projectName) projectDirs.add(projectName);
    }
  }
  for (const proj of projectDirs) {
    const hasPrd = graph.nodes.has(`projects/${proj}/prd`);
    if (!hasPrd) {
      warnings.push({
        rule: "missing-prd",
        message: `Project /${proj}/ is missing prd.md`,
      });
    }
  }

  // 7. Check for orphan nodes (no links in or out)
  for (const node of graph.nodes.values()) {
    const outbound = node.links.filter((l) => l.resolvedId).length;
    const inbound = graph.backlinks.get(node.id)?.size || 0;
    if (outbound === 0 && inbound === 0 && node.frontmatter.type !== "moc") {
      warnings.push({
        rule: "orphan-node",
        message: `${node.path} has no incoming or outgoing links`,
        file: node.path,
      });
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    summary: {
      totalNodes: graph.nodes.size,
      errorCount: errors.length,
      warningCount: warnings.length,
    },
  };
}

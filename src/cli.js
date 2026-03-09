#!/usr/bin/env node

/**
 * cli.js — Command-line interface for the Company Graph engine.
 *
 * Commands:
 *   init      — Scaffold a new company vault
 *   crawl     — Build the graph and regenerate CLAUDE.md
 *   context   — Export graph as JSON for LLM consumption
 *   validate  — Check graph integrity
 *   sync      — Pull events from an integration (demo mode)
 *   stats     — Print graph statistics
 */

import { program } from "commander";
import { resolve } from "path";
import { writeFile } from "fs/promises";
import { CompanyGraph } from "./graph.js";
import { generateKernel } from "./kernel.js";
import { buildContext } from "./context.js";
import { validateGraph } from "./validate.js";
import { initVault } from "./scaffold.js";
import { syncEvents, INTEGRATION_REGISTRY } from "./integrations/index.js";

program
  .name("company-graph")
  .description("File-based Company Knowledge Graph engine")
  .version("1.0.0");

// ── init ──────────────────────────────────────────────────────────

program
  .command("init")
  .description("Initialize a new company vault with directory structure and templates")
  .argument("[dir]", "Target directory", ".")
  .action(async (dir) => {
    const rootDir = resolve(dir);
    console.log(`Initializing vault at: ${rootDir}\n`);

    const created = await initVault(rootDir);

    if (created.length === 0) {
      console.log("Vault already initialized — no files created.");
    } else {
      console.log("Created:");
      for (const path of created) {
        console.log(`  + ${path}`);
      }
    }

    // Build graph and generate CLAUDE.md
    const graph = new CompanyGraph(rootDir);
    await graph.build();
    const kernel = generateKernel(graph);
    await writeFile(resolve(rootDir, "CLAUDE.md"), kernel, "utf-8");
    console.log("\n  + CLAUDE.md (kernel generated)");
    console.log(`\nVault ready. ${graph.nodes.size} nodes indexed.`);
  });

// ── crawl ─────────────────────────────────────────────────────────

program
  .command("crawl")
  .description("Crawl vault, rebuild graph, and regenerate CLAUDE.md")
  .argument("[dir]", "Vault root directory", ".")
  .option("--json", "Also output graph.json")
  .action(async (dir, opts) => {
    const rootDir = resolve(dir);
    const graph = new CompanyGraph(rootDir);
    await graph.build();

    const stats = graph.getStats();
    console.log(`Crawled: ${stats.totalNodes} nodes, ${stats.totalLinks} edges`);
    console.log(`Zones: ${JSON.stringify(stats.zones)}`);

    if (stats.brokenLinks > 0) {
      console.log(`\nBroken links: ${stats.brokenLinks}`);
      for (const { source, target } of graph.getBrokenLinks().slice(0, 10)) {
        console.log(`  ${source} -> [[${target}]]`);
      }
    }

    // Regenerate CLAUDE.md
    const kernel = generateKernel(graph);
    await writeFile(resolve(rootDir, "CLAUDE.md"), kernel, "utf-8");
    console.log("\nCLAUDE.md regenerated.");

    if (opts.json) {
      const json = graph.toJSON({ includeBody: true });
      const outPath = resolve(rootDir, "graph.json");
      await writeFile(outPath, JSON.stringify(json, null, 2), "utf-8");
      console.log(`Graph exported to: ${outPath}`);
    }
  });

// ── context ───────────────────────────────────────────────────────

program
  .command("context")
  .description("Export graph context as JSON for LLM consumption")
  .argument("[dir]", "Vault root directory", ".")
  .option("-m, --mode <mode>", "Context mode: full|zone|focus|query", "full")
  .option("-z, --zone <zone>", "Zone name (for mode=zone)")
  .option("-f, --focus <nodeId>", "Node ID (for mode=focus)")
  .option("-d, --depth <n>", "BFS depth (for mode=focus)", "2")
  .option("--filter <json>", "Frontmatter filter as JSON (for mode=query)")
  .option("--body", "Include body previews", false)
  .option("--max-tokens <n>", "Soft token limit", "80000")
  .option("-o, --output <file>", "Output file (default: stdout)")
  .action(async (dir, opts) => {
    const rootDir = resolve(dir);
    const graph = new CompanyGraph(rootDir);
    await graph.build();

    const contextOpts = {
      mode: opts.mode,
      zone: opts.zone,
      focusNode: opts.focus,
      depth: parseInt(opts.depth),
      filter: opts.filter ? JSON.parse(opts.filter) : undefined,
      includeBody: opts.body,
      maxTokenEstimate: parseInt(opts.maxTokens),
    };

    const context = buildContext(graph, contextOpts);
    const json = JSON.stringify(context, null, 2);

    if (opts.output) {
      await writeFile(resolve(opts.output), json, "utf-8");
      console.error(`Context written to: ${opts.output}`);
      console.error(`Nodes: ${context._meta.nodesIncluded}, Est. tokens: ${context._meta.estimatedTokens}`);
    } else {
      process.stdout.write(json + "\n");
    }
  });

// ── validate ──────────────────────────────────────────────────────

program
  .command("validate")
  .description("Check graph integrity and report issues")
  .argument("[dir]", "Vault root directory", ".")
  .action(async (dir) => {
    const rootDir = resolve(dir);
    const graph = new CompanyGraph(rootDir);
    await graph.build();

    const report = validateGraph(graph);

    console.log(`Validation: ${report.valid ? "PASS" : "FAIL"}`);
    console.log(`Nodes: ${report.summary.totalNodes} | Errors: ${report.summary.errorCount} | Warnings: ${report.summary.warningCount}\n`);

    if (report.errors.length > 0) {
      console.log("ERRORS:");
      for (const e of report.errors) {
        console.log(`  [${e.rule}] ${e.message}`);
      }
    }

    if (report.warnings.length > 0) {
      console.log("\nWARNINGS:");
      for (const w of report.warnings) {
        console.log(`  [${w.rule}] ${w.message}`);
      }
    }

    process.exitCode = report.valid ? 0 : 1;
  });

// ── sync (demo) ───────────────────────────────────────────────────

program
  .command("sync")
  .description("Sync events from an external integration (provide events via stdin JSON)")
  .argument("<integration>", `Integration key: ${Object.keys(INTEGRATION_REGISTRY).join(", ")}`)
  .argument("[dir]", "Vault root directory", ".")
  .action(async (integration, dir) => {
    if (!INTEGRATION_REGISTRY[integration]) {
      console.error(`Unknown integration: ${integration}`);
      console.error(`Available: ${Object.keys(INTEGRATION_REGISTRY).join(", ")}`);
      process.exit(1);
    }

    const rootDir = resolve(dir);

    // Read events from stdin
    const chunks = [];
    for await (const chunk of process.stdin) {
      chunks.push(chunk);
    }
    const input = Buffer.concat(chunks).toString("utf-8");
    const events = JSON.parse(input);

    const created = await syncEvents(rootDir, integration, Array.isArray(events) ? events : [events]);

    console.log(`Synced ${created.length} records from ${INTEGRATION_REGISTRY[integration].name}:`);
    for (const path of created) {
      console.log(`  + ${path}`);
    }

    // Rebuild graph
    const graph = new CompanyGraph(rootDir);
    await graph.build();
    const kernel = generateKernel(graph);
    await writeFile(resolve(rootDir, "CLAUDE.md"), kernel, "utf-8");
    console.log("CLAUDE.md regenerated.");
  });

// ── stats ─────────────────────────────────────────────────────────

program
  .command("stats")
  .description("Print graph statistics")
  .argument("[dir]", "Vault root directory", ".")
  .action(async (dir) => {
    const rootDir = resolve(dir);
    const graph = new CompanyGraph(rootDir);
    await graph.build();

    const stats = graph.getStats();
    console.log(JSON.stringify(stats, null, 2));
  });

// ── integrations list ─────────────────────────────────────────────

program
  .command("integrations")
  .description("List all available integration adapters")
  .action(() => {
    console.log("Available integrations:\n");
    for (const [key, info] of Object.entries(INTEGRATION_REGISTRY)) {
      console.log(`  ${key.padEnd(22)} ${info.name.padEnd(28)} ${info.description}`);
    }
  });

program.parse();

/**
 * index.js — Public API for the Company Graph engine.
 *
 * Re-exports all modules for programmatic use.
 */

export { CompanyGraph } from "./graph.js";
export { parseFile } from "./parser.js";
export { generateKernel } from "./kernel.js";
export { buildContext } from "./context.js";
export { validateGraph } from "./validate.js";
export { initVault } from "./scaffold.js";
export {
  INTEGRATION_REGISTRY,
  syncEvents,
  eventToMarkdown,
} from "./integrations/index.js";

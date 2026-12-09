// Global arktype configuration for every ClawHub runtime (Convex, site, CLI, admin CLI).
// It must run before any Type exists: arktype 3 freezes its config when the first Type
// is created and throws if configure() is called with a different config afterwards.
// Every module that imports a value from "arktype" imports this module first, which a
// guard test enforces. See specs/arktype-validation-contract.md.
import { configure } from "arktype/config";

configure({
  // arktype 2 accepted Infinity and -Infinity for `number`; arktype 3 rejects them by
  // default. Publishers can send them (YAML `.inf`, JSON `1e999`), and several fields
  // rely on ClawHub's own finite checks and error codes, so keep arktype 2's behavior.
  numberAllowsInfinity: true,
});

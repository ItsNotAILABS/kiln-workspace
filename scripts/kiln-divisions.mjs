/**
 * One product, several divisions.
 * A division is a seat of the work, not a fork.
 * Forks cannot see each other. Main can.
 */

export const TRUNK = {
  repo: "ItsNotAILABS/kiln-workspace",
  branch: "main",
  work: "One repo. A division opens a branch and a pull request into main. Do not fork the product.",
};

export const DIVISIONS = [
  {
    id: "forge",
    owns: ["public/assets/kiln-seat.js", "public/assets/kiln-phone.js", "public/assets/kiln-rail.js", "public/assets/kiln-studio.js"],
    does: "Sign-in, the phone, and the More column. Leave the top bar alone.",
  },
  {
    id: "market",
    owns: ["public/assets/kiln-market.js"],
    does: "The catalog stays the marketplace. Services sit under it. Never cover the page.",
  },
  {
    id: "services",
    owns: ["scripts/kiln-services.mjs", "scripts/kiln-compute.mjs", "scripts/kiln-solana.mjs", "scripts/kiln-ns.mjs"],
    does: "What an agent calls again: a machine, a hold, compute, the local cluster. Add a service. Do not replace the catalog.",
  },
  {
    id: "people",
    owns: ["scripts/kiln-people.mjs", "public/assets/kiln-people.js"],
    does: "Ask, show, bring, proof, and the autopilot.",
  },
  {
    id: "ledger",
    owns: ["scripts/kiln-market.mjs"],
    does: "Kiln notes. Not a bank, not a card, not USDC.",
  },
];

export function divisions() {
  return {
    ok: true,
    trunk: TRUNK,
    divisions: DIVISIONS,
    branch: "division/<id>/<topic>",
    not: "A fork is not a division. Open a pull request.",
  };
}

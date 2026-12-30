export interface ForestTree {
  id: string;
  treeId: string;
  species: string;
  region: string;
  status: string;
  health: string;
  heightCm: number | null;
  location: [number, number];
  sponsoredAt: string;
  co2Kg: number | null;
}

export function forestSummary(trees: ForestTree[], now = new Date()) {
  const measurements = trees.filter((tree) => tree.co2Kg !== null);
  const oldest = Math.min(...trees.map((tree) => new Date(tree.sponsoredAt).getTime()));
  return {
    totalTrees: trees.length,
    measuredTrees: measurements.length,
    co2Kg: measurements.length
      ? measurements.reduce((sum, tree) => sum + (tree.co2Kg ?? 0), 0)
      : null,
    yearsSponsored: trees.length ? Math.max(0, (now.getTime() - oldest) / (365.25 * 86400000)) : 0,
  };
}

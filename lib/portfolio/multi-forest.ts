import type { Tree, TreeStatus } from '@/lib/types/tree';

const ACTIVE: TreeStatus[] = ['planted', 'verified', 'completed'];

export interface PortfolioTree {
  id: string;
  treeId: string;
  species: Tree['species'];
  region: string;
  status: TreeStatus;
  annualCo2Kg: number;
  location: [number, number] | null;
  healthScore: number | null;
}

export interface PortfolioMetrics {
  trees: number;
  species: number;
  annualCo2Kg: number;
  active: number;
  pending: number;
  failed: number;
  observed: number;
  averageHealth: number | null;
}

export interface ForestProject {
  name: string;
  color: string;
  metrics: PortfolioMetrics;
  trees: PortfolioTree[];
}

export interface MultiForestData {
  projects: ForestProject[];
  totals: PortfolioMetrics;
}

function locationFor(tree: Tree): [number, number] | null {
  const { lat, lng } = tree;
  return Number.isFinite(lat) && Number.isFinite(lng) &&
    Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && (lat !== 0 || lng !== 0)
    ? [lat, lng]
    : null;
}

function metrics(trees: PortfolioTree[]): PortfolioMetrics {
  const scores = trees.flatMap((tree) => tree.healthScore === null ? [] : [tree.healthScore]);
  return {
    trees: trees.length,
    species: new Set(trees.map((tree) => tree.species)).size,
    annualCo2Kg: trees.reduce((sum, tree) => sum + tree.annualCo2Kg, 0),
    active: trees.filter((tree) => ACTIVE.includes(tree.status)).length,
    pending: trees.filter((tree) => tree.status === 'funded').length,
    failed: trees.filter((tree) => tree.status === 'failed').length,
    observed: scores.length,
    averageHealth: scores.length ? scores.reduce((sum, score) => sum + score, 0) / scores.length : null,
  };
}

/** Records must already be attributed to one sponsor by the source. */
export function buildMultiForestPortfolio(
  records: readonly Tree[],
  healthScores: ReadonlyMap<string, number> = new Map()
): MultiForestData {
  const grouped = new Map<string, PortfolioTree[]>();
  const seen = new Set<string>();
  for (const tree of records) {
    if (seen.has(tree.id)) continue;
    seen.add(tree.id);
    const name = tree.projectName.trim() || 'Unassigned project';
    const score = healthScores.get(tree.id);
    const entry: PortfolioTree = {
      id: tree.id,
      treeId: tree.treeId,
      species: tree.species,
      region: tree.region,
      status: tree.status,
      annualCo2Kg: ACTIVE.includes(tree.status) && Number.isFinite(tree.co2OffsetKgPerYear) &&
        tree.co2OffsetKgPerYear >= 0 ? tree.co2OffsetKgPerYear : 0,
      location: locationFor(tree),
      healthScore: score !== undefined && Number.isFinite(score) && score >= 0 && score <= 100 ? score : null,
    };
    const group = grouped.get(name) ?? [];
    group.push(entry);
    grouped.set(name, group);
  }
  const projects = [...grouped.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, trees], index) => ({
      name,
      color: `hsl(${(index * 137.508) % 360}, 65%, 38%)`,
      metrics: metrics(trees),
      trees,
    }));
  return { projects, totals: metrics(projects.flatMap((project) => project.trees)) };
}

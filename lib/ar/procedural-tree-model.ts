import type { ARSpeciesAsset } from '@/components/ar/arSpeciesData';

interface Point3D {
  x: number;
  y: number;
  z: number;
}

export interface TreeModelTriangle {
  points: [Point3D, Point3D, Point3D];
  color: string;
}

function triangle(
  triangles: TreeModelTriangle[],
  a: Point3D,
  b: Point3D,
  c: Point3D,
  color: string
) {
  triangles.push({ points: [a, b, c], color });
}

function addCylinder(
  triangles: TreeModelTriangle[],
  start: Point3D,
  end: Point3D,
  startRadius: number,
  endRadius: number,
  color: string,
  sides = 10
) {
  const length = Math.hypot(end.x - start.x, end.y - start.y, end.z - start.z) || 1;
  const axis = {
    x: (end.x - start.x) / length,
    y: (end.y - start.y) / length,
    z: (end.z - start.z) / length,
  };
  const reference = Math.abs(axis.y) < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };
  const u = {
    x: axis.y * reference.z - axis.z * reference.y,
    y: axis.z * reference.x - axis.x * reference.z,
    z: axis.x * reference.y - axis.y * reference.x,
  };
  const uLength = Math.hypot(u.x, u.y, u.z) || 1;
  u.x /= uLength;
  u.y /= uLength;
  u.z /= uLength;
  const v = {
    x: axis.y * u.z - axis.z * u.y,
    y: axis.z * u.x - axis.x * u.z,
    z: axis.x * u.y - axis.y * u.x,
  };
  const ring = (origin: Point3D, radius: number, index: number): Point3D => {
    const angle = (index / sides) * Math.PI * 2;
    return {
      x: origin.x + radius * (u.x * Math.cos(angle) + v.x * Math.sin(angle)),
      y: origin.y + radius * (u.y * Math.cos(angle) + v.y * Math.sin(angle)),
      z: origin.z + radius * (u.z * Math.cos(angle) + v.z * Math.sin(angle)),
    };
  };
  for (let side = 0; side < sides; side += 1) {
    const a = ring(start, startRadius, side);
    const b = ring(start, startRadius, side + 1);
    const c = ring(end, endRadius, side + 1);
    const d = ring(end, endRadius, side);
    triangle(triangles, a, b, c, color);
    triangle(triangles, a, c, d, color);
  }
}

function addEllipsoid(
  triangles: TreeModelTriangle[],
  center: Point3D,
  radii: Point3D,
  color: string,
  segments = 12,
  rings = 8
) {
  const points: Point3D[][] = [];
  for (let ring = 0; ring <= rings; ring += 1) {
    const latitude = (ring / rings) * Math.PI;
    const row: Point3D[] = [];
    for (let segment = 0; segment <= segments; segment += 1) {
      const longitude = (segment / segments) * Math.PI * 2;
      row.push({
        x: center.x + radii.x * Math.sin(latitude) * Math.cos(longitude),
        y: center.y + radii.y * Math.cos(latitude),
        z: center.z + radii.z * Math.sin(latitude) * Math.sin(longitude),
      });
    }
    points.push(row);
  }
  for (let ring = 0; ring < rings; ring += 1) {
    for (let segment = 0; segment < segments; segment += 1) {
      const a = points[ring][segment];
      const b = points[ring + 1][segment];
      const c = points[ring + 1][segment + 1];
      const d = points[ring][segment + 1];
      triangle(triangles, a, b, c, color);
      triangle(triangles, a, c, d, color);
    }
  }
}

function addCone(
  triangles: TreeModelTriangle[],
  centerY: number,
  radius: number,
  height: number,
  color: string,
  sides = 12
) {
  const top = { x: 0, y: centerY + height, z: 0 };
  const base = Array.from({ length: sides }, (_, index) => {
    const angle = (index / sides) * Math.PI * 2;
    return { x: Math.cos(angle) * radius, y: centerY, z: Math.sin(angle) * radius };
  });
  for (let index = 0; index < sides; index += 1) {
    triangle(triangles, base[index], base[(index + 1) % sides], top, color);
  }
}

function addPalmFronds(triangles: TreeModelTriangle[], foliage: string) {
  const crown = { x: 0, y: 2.5, z: 0 };
  for (let index = 0; index < 10; index += 1) {
    const angle = (index / 10) * Math.PI * 2;
    const end = {
      x: Math.cos(angle) * 1.05,
      y: 2.1 + (index % 2) * 0.12,
      z: Math.sin(angle) * 1.05,
    };
    const side = { x: -Math.sin(angle) * 0.13, y: 0, z: Math.cos(angle) * 0.13 };
    triangle(
      triangles,
      crown,
      { x: (crown.x + end.x) / 2 + side.x, y: 2.3, z: (crown.z + end.z) / 2 + side.z },
      end,
      foliage
    );
    triangle(
      triangles,
      crown,
      end,
      { x: (crown.x + end.x) / 2 - side.x, y: 2.3, z: (crown.z + end.z) / 2 - side.z },
      foliage
    );
  }
}

export function createProceduralTreeModel(profile: ARSpeciesAsset, scale = 1): TreeModelTriangle[] {
  const treeScale = Math.max(0.08, Math.min(scale, 1.25)) * profile.scale[0];
  const triangles: TreeModelTriangle[] = [];
  const trunkWidth =
    profile.canopyStyle === 'baobab' ? 0.42 : profile.canopyStyle === 'palm' ? 0.14 : 0.2;
  const trunkTop =
    profile.canopyStyle === 'palm' ? 2.45 : profile.canopyStyle === 'conical' ? 2.4 : 1.8;
  addCylinder(
    triangles,
    { x: 0, y: 0, z: 0 },
    { x: 0, y: trunkTop, z: 0 },
    trunkWidth,
    trunkWidth * 0.58,
    '#80522f'
  );

  const foliage = profile.foliageColor;
  if (profile.canopyStyle === 'palm') {
    addPalmFronds(triangles, foliage);
  } else if (profile.canopyStyle === 'conical') {
    addCone(triangles, 1.05, 0.95, 1.3, foliage);
    addCone(triangles, 1.65, 0.67, 1.0, foliage);
    addCone(triangles, 2.1, 0.38, 0.75, foliage);
  } else if (profile.canopyStyle === 'columnar') {
    addEllipsoid(triangles, { x: 0, y: 2.0, z: 0 }, { x: 0.62, y: 1.05, z: 0.58 }, foliage);
    addEllipsoid(triangles, { x: 0, y: 2.55, z: 0 }, { x: 0.48, y: 0.62, z: 0.45 }, foliage);
  } else if (profile.canopyStyle === 'umbrella') {
    addCylinder(
      triangles,
      { x: 0, y: 1.6, z: 0 },
      { x: -0.34, y: 2.05, z: 0 },
      0.11,
      0.06,
      '#80522f'
    );
    addCylinder(
      triangles,
      { x: 0, y: 1.6, z: 0 },
      { x: 0.38, y: 2.03, z: 0 },
      0.11,
      0.06,
      '#80522f'
    );
    addEllipsoid(triangles, { x: 0, y: 2.3, z: 0 }, { x: 1.2, y: 0.58, z: 0.92 }, foliage);
  } else if (profile.canopyStyle === 'baobab') {
    addCylinder(
      triangles,
      { x: 0, y: 1.9, z: 0 },
      { x: -0.62, y: 2.5, z: 0 },
      0.16,
      0.08,
      '#80522f'
    );
    addCylinder(
      triangles,
      { x: 0, y: 1.9, z: 0 },
      { x: 0.62, y: 2.5, z: 0 },
      0.16,
      0.08,
      '#80522f'
    );
    addEllipsoid(triangles, { x: 0, y: 2.65, z: 0 }, { x: 0.72, y: 0.42, z: 0.68 }, foliage);
  } else if (profile.canopyStyle === 'mangrove') {
    for (let index = 0; index < 5; index += 1) {
      const offset = (index - 2) * 0.28;
      addCylinder(
        triangles,
        { x: offset * 0.35, y: 1.15, z: (index % 2) * 0.18 },
        { x: offset, y: 0.04, z: (index % 2) * 0.48 - 0.24 },
        0.09,
        0.025,
        '#80522f',
        6
      );
    }
    addEllipsoid(triangles, { x: 0, y: 2.15, z: 0 }, { x: 0.9, y: 0.72, z: 0.82 }, foliage);
  } else if (profile.canopyStyle === 'round') {
    addEllipsoid(triangles, { x: 0, y: 2.1, z: 0 }, { x: 0.94, y: 0.95, z: 0.9 }, foliage);
  } else {
    addEllipsoid(triangles, { x: 0, y: 2.05, z: 0 }, { x: 1.0, y: 0.9, z: 0.84 }, foliage);
    addEllipsoid(triangles, { x: -0.48, y: 2.15, z: 0.12 }, { x: 0.58, y: 0.68, z: 0.6 }, foliage);
    addEllipsoid(triangles, { x: 0.48, y: 2.15, z: -0.12 }, { x: 0.58, y: 0.68, z: 0.6 }, foliage);
  }

  return triangles.map((item) => ({
    ...item,
    points: item.points.map((point) => ({
      x: point.x * treeScale,
      y: point.y * treeScale,
      z: point.z * treeScale,
    })) as TreeModelTriangle['points'],
  }));
}

export function drawProceduralTreeModel(
  context: CanvasRenderingContext2D,
  profile: ARSpeciesAsset,
  width: number,
  height: number,
  scale: number,
  rotationDegrees = 0
): void {
  context.clearRect(0, 0, width, height);
  const triangles = createProceduralTreeModel(profile, scale);
  const rotation = (rotationDegrees * Math.PI) / 180;
  const cosine = Math.cos(rotation);
  const sine = Math.sin(rotation);
  const modelHeight = Math.max(...triangles.flatMap((item) => item.points.map((point) => point.y)));
  const unit = Math.min(width * 0.36, (height * 0.72) / modelHeight);
  const project = (point: Point3D) => {
    const x = point.x * cosine + point.z * sine;
    const z = point.z * cosine - point.x * sine;
    const perspective = 4 / (4 + z);
    return {
      x: width / 2 + x * unit * perspective,
      y: height * 0.9 - point.y * unit * perspective,
      z,
    };
  };

  triangles
    .map((item) => ({ item, points: item.points.map(project) }))
    .sort(
      (a, b) =>
        a.points.reduce((sum, point) => sum + point.z, 0) / 3 -
        b.points.reduce((sum, point) => sum + point.z, 0) / 3
    )
    .forEach(({ item, points }) => {
      context.beginPath();
      context.moveTo(points[0].x, points[0].y);
      context.lineTo(points[1].x, points[1].y);
      context.lineTo(points[2].x, points[2].y);
      context.closePath();
      context.fillStyle = item.color;
      context.fill();
      if (item.color !== '#80522f') {
        context.strokeStyle = 'rgba(10, 50, 25, 0.12)';
        context.lineWidth = 0.7;
        context.stroke();
      }
    });
}

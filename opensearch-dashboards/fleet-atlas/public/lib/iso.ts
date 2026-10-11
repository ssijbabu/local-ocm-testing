// A small orthographic 3D projection for the map: world x/y on the ground, z up. The camera orbits
// around z (yaw) and looks down at an angle (tilt); boxes are drawn as their visible faces, far to
// near.

export type Vec3 = [number, number, number];

export interface Camera {
  // Degrees. yaw 0 shows the classic isometric diamond (world axes at 45°).
  yaw: number;
  tilt: number;
  zoom: number;
  panX: number;
  panY: number;
}

export const DEFAULT_CAMERA: Camera = { yaw: 0, tilt: 30, zoom: 1, panX: 0, panY: 0 };

const rad = (d: number) => (d * Math.PI) / 180;

export class Projector {
  private c: number;
  private s: number;
  private ct: number;
  private st: number;
  // origin: the world point the camera orbits around (drawn at cx, cy).
  constructor(public cam: Camera, public scale: number, public cx: number, public cy: number, public origin: Vec3 = [0, 0, 0]) {
    const y = rad(cam.yaw + 45);
    this.c = Math.cos(y);
    this.s = Math.sin(y);
    this.ct = Math.cos(rad(cam.tilt));
    this.st = Math.sin(rad(cam.tilt));
  }
  rotate([x, y, z]: Vec3): Vec3 {
    return [x * this.c - y * this.s, x * this.s + y * this.c, z];
  }
  private local(v: Vec3): Vec3 {
    return this.rotate([v[0] - this.origin[0], v[1] - this.origin[1], v[2] - this.origin[2]]);
  }
  // Screen position.
  p(v: Vec3): [number, number] {
    const [rx, ry, z] = this.local(v);
    const k = this.scale * this.cam.zoom;
    return [this.cx + this.cam.panX + rx * k, this.cy + this.cam.panY + (ry * this.st - z * this.ct) * k];
  }
  // How near the viewer (larger = nearer): draw ascending.
  depth(v: Vec3): number {
    const [, ry, z] = this.local(v);
    return ry * this.ct + z * this.st;
  }
  // Whether a face with this world normal faces the viewer.
  facing(n: Vec3): boolean {
    const [, ry, z] = this.rotate(n);
    return ry * this.ct + z * this.st > 1e-6;
  }
  // Light: from the upper left of the screen.
  shade(n: Vec3): number {
    if (n[2] > 0.5) return 1;
    const [rx] = this.rotate(n);
    return 0.78 - 0.14 * rx;
  }
}

export interface Box {
  id: string;
  // Minimum corner and size.
  at: Vec3;
  size: Vec3;
  color: string;
  // Drawn after everything with the same group, with a dashed outline.
  outline?: string;
  dashed?: boolean;
  opacity?: number;
  title?: string;
  group: string;
  // 0 platform, 1 regions on the platform, 2 blocks.
  layer: number;
  onClick?: () => void;
  onHover?: (on: boolean) => void;
}

export interface Face {
  key: string;
  points: string;
  fill: string;
  stroke: string;
  box: Box;
}

const FACES: Array<{ n: Vec3; corners: number[] }> = [
  // Corner index bits: x (1), y (2), z (4).
  { n: [0, 0, 1], corners: [4, 5, 7, 6] },
  { n: [0, 0, -1], corners: [0, 2, 3, 1] },
  { n: [1, 0, 0], corners: [1, 3, 7, 5] },
  { n: [-1, 0, 0], corners: [0, 4, 6, 2] },
  { n: [0, 1, 0], corners: [2, 6, 7, 3] },
  { n: [0, -1, 0], corners: [0, 1, 5, 4] },
];

export function mix(hex: string, f: number): string {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) return hex;
  const c = m.slice(1).map((x) => Math.max(0, Math.min(255, Math.round(parseInt(x, 16) * f))));
  return `rgb(${c.join(',')})`;
}

// The visible faces of a box, as SVG polygons.
export function boxFaces(pr: Projector, b: Box): Face[] {
  const [x, y, z] = b.at;
  const [w, d, h] = b.size;
  const corners: Vec3[] = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [x + (i & 1 ? w : 0), y + (i & 2 ? d : 0), z + (i & 4 ? h : 0)]);
  const out: Face[] = [];
  for (const f of FACES) {
    if (!pr.facing(f.n)) continue;
    const s = pr.shade(f.n);
    out.push({
      key: `${b.id}:${f.n.join('')}`,
      points: f.corners.map((i) => pr.p(corners[i]).map((v) => v.toFixed(1)).join(',')).join(' '),
      fill: mix(b.color, s),
      stroke: mix(b.color, s * 0.82),
      box: b,
    });
  }
  return out;
}

// Boxes in drawing order: groups far to near; in a group, by layer, then far to near.
export function order(pr: Projector, boxes: Box[], groupCenter: (g: string) => Vec3): Box[] {
  const gd = new Map<string, number>();
  const center = (b: Box): Vec3 => [b.at[0] + b.size[0] / 2, b.at[1] + b.size[1] / 2, b.at[2] + b.size[2] / 2];
  return boxes
    .map((b) => {
      if (!gd.has(b.group)) gd.set(b.group, pr.depth(groupCenter(b.group)));
      return { b, g: gd.get(b.group)!, d: pr.depth(center(b)) };
    })
    .sort((a, b) => a.g - b.g || a.b.layer - b.b.layer || a.d - b.d)
    .map((x) => x.b);
}

import { MeshRenderer, Node, SpriteRenderer, Vec3 } from 'cc';
import { PersonRuntime } from './ToySceneTypes';

const _localCorner = new Vec3();
const _quadEdge1 = new Vec3();
const _quadEdge2 = new Vec3();
const _quadNormal = new Vec3();
const _quadDir = new Vec3();
const _quadTemp = new Vec3();
const _quadHit = new Vec3();

export function shortestAngle(a: number): number {
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
}

export function pendulumStep(
    state: { swingTheta: number; swingOmega: number; phase: number },
    height: number,
    dt: number,
    drive: number,
    elapsed: number,
): void {
    const length = Math.max(height * 0.6, 20);
    const gravity = 9.81 * 30 / length;
    const damping = 1.2;
    const theta = state.swingTheta;
    // Centrifugal acceleration grows with the square of spin speed, and
    // pulls tangentially with cos(theta), so a slight turn barely moves
    // the toy while a fast spin leans it out smoothly.
    const driveGain = 1.0;
    const accel = -gravity * Math.sin(theta)
        + drive * drive * driveGain * gravity * Math.cos(theta)
        - damping * state.swingOmega;
    const idle = Math.sin(elapsed * 1.1 + state.phase) * 0.08;
    state.swingOmega += (accel + idle) * dt;
    state.swingTheta += state.swingOmega * dt;
    const maxTheta = Math.PI / 2;
    if (Math.abs(state.swingTheta) > maxTheta) {
        state.swingTheta = Math.sign(state.swingTheta) * maxTheta;
        state.swingOmega *= -0.25;
    }
}

export function spriteQuadWorld(
    spriteNode: Node,
    sprite: SpriteRenderer | null,
    out: Vec3[],
): boolean {
    const sf = sprite ? sprite.spriteFrame : null;
    if (!sf) return false;

    const units = 1 / (sf.pixelsToUnit || 100);
    const w = sf.rect.width * units;
    const h = sf.rect.height * units;
    if (!(w > 0 && h > 0)) return false;
    const ox = -(sf.pivot.x - 0.5) * w;
    const oy = -(sf.pivot.y - 0.5) * h;
    const hw = w * 0.5;
    const hh = h * 0.5;
    const m = spriteNode.worldMatrix;

    _localCorner.set(ox - hw, oy - hh, 0);
    Vec3.transformMat4(out[0], _localCorner, m);
    _localCorner.set(ox + hw, oy - hh, 0);
    Vec3.transformMat4(out[1], _localCorner, m);
    _localCorner.set(ox + hw, oy + hh, 0);
    Vec3.transformMat4(out[2], _localCorner, m);
    _localCorner.set(ox - hw, oy + hh, 0);
    Vec3.transformMat4(out[3], _localCorner, m);
    return true;
}

export function fillQuadSamples(quad: Vec3[], out: Vec3[]): void {
    let index = 0;
    for (let gy = 0; gy < 3; gy++) {
        const v = gy * 0.5;
        for (let gx = 0; gx < 3; gx++) {
            const u = gx * 0.5;
            const bx = quad[0].x + (quad[1].x - quad[0].x) * u;
            const tx = quad[3].x + (quad[2].x - quad[3].x) * u;
            const by = quad[0].y + (quad[1].y - quad[0].y) * u;
            const ty = quad[3].y + (quad[2].y - quad[3].y) * u;
            const bz = quad[0].z + (quad[1].z - quad[0].z) * u;
            const tz = quad[3].z + (quad[2].z - quad[3].z) * u;
            out[index++].set(
                bx + (tx - bx) * v,
                by + (ty - by) * v,
                bz + (tz - bz) * v,
            );
        }
    }
}

export function segmentHitsQuad(from: Vec3, to: Vec3, quad: Vec3[]): boolean {
    Vec3.subtract(_quadEdge1, quad[1], quad[0]);
    Vec3.subtract(_quadEdge2, quad[3], quad[0]);
    Vec3.cross(_quadNormal, _quadEdge1, _quadEdge2);
    Vec3.subtract(_quadDir, to, from);
    const denom = Vec3.dot(_quadDir, _quadNormal);
    if (Math.abs(denom) < 1e-6) return false;
    Vec3.subtract(_quadTemp, quad[0], from);
    const t = Vec3.dot(_quadTemp, _quadNormal) / denom;
    if (!(t > 0 && t < 1)) return false;
    _quadHit.set(
        from.x + _quadDir.x * t,
        from.y + _quadDir.y * t,
        from.z + _quadDir.z * t,
    );
    Vec3.subtract(_quadTemp, _quadHit, quad[0]);
    const len1 = Vec3.dot(_quadEdge1, _quadEdge1);
    const len2 = Vec3.dot(_quadEdge2, _quadEdge2);
    if (!(len1 > 1e-8 && len2 > 1e-8)) return false;
    const u = Vec3.dot(_quadTemp, _quadEdge1) / len1;
    if (!(u >= 0 && u <= 1)) return false;
    const v = Vec3.dot(_quadTemp, _quadEdge2) / len2;
    return v >= 0 && v <= 1;
}

export function modelWorldBounds(
    meshes: Array<NonNullable<MeshRenderer['model']>>,
    min: Vec3,
    max: Vec3,
): boolean {
    let any = false;
    for (const mesh of meshes) {
        mesh.updateWorldBound();
        const wb = mesh.worldBounds;
        if (!wb) continue;
        const c = wb.center;
        const h = wb.halfExtents;
        min.x = Math.min(min.x, c.x - h.x);
        min.y = Math.min(min.y, c.y - h.y);
        min.z = Math.min(min.z, c.z - h.z);
        max.x = Math.max(max.x, c.x + h.x);
        max.y = Math.max(max.y, c.y + h.y);
        max.z = Math.max(max.z, c.z + h.z);
        any = true;
    }
    return any;
}

export function personHeight(person: PersonRuntime): number {
    const sf = person.sprite ? person.sprite.spriteFrame : null;
    if (!sf) return 0;
    const units = 1 / (sf.pixelsToUnit || 100);
    return sf.rect.height * units * Math.abs(person.baseScale.y);
}

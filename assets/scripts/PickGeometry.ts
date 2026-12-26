import { Camera, geometry, math, Node, SpriteRenderer, Vec3 } from 'cc';
import { ModelRuntime, PersonRuntime, ToyRuntime } from './ToySceneTypes';
import { spriteQuadWorld } from './ToySceneMath';

export class PickGeometry {
    readonly screenQuad = [new Vec3(), new Vec3(), new Vec3(), new Vec3()];

    private readonly worldQuad = [new Vec3(), new Vec3(), new Vec3(), new Vec3()];
    private readonly paddedScreenQuad = [new Vec3(), new Vec3(), new Vec3(), new Vec3()];
    private readonly pickPlane = new geometry.Plane();
    private readonly personNormal = new Vec3();

    projectSpriteQuadOf(
        camera: Camera | null,
        spriteNode: Node,
        sprite: SpriteRenderer | null,
    ): boolean {
        if (!camera) return false;
        if (!spriteQuadWorld(spriteNode, sprite, this.worldQuad)) return false;

        for (let i = 0; i < 4; i++) {
            camera.worldToScreen(this.worldQuad[i], this.screenQuad[i]);
            const z = this.screenQuad[i].z;
            if (!(z > 0 && z < 1)) return false;
        }
        return true;
    }

    projectSpriteQuad(camera: Camera | null, toy: ToyRuntime): boolean {
        return this.projectSpriteQuadOf(camera, toy.spriteNode, toy.sprite);
    }

    quadArea(): number {
        let area = 0;
        for (let i = 0; i < 4; i++) {
            const a = this.screenQuad[i];
            const b = this.screenQuad[(i + 1) & 3];
            area += a.x * b.y - b.x * a.y;
        }
        return Math.abs(area) * 0.5;
    }

    // Push the projected corners outward from the centroid so tiny toys keep a
    // few pixels of clickable slack.
    expandQuad(pad: number): void {
        let cx = 0;
        let cy = 0;
        for (let i = 0; i < 4; i++) {
            cx += this.screenQuad[i].x;
            cy += this.screenQuad[i].y;
        }
        cx *= 0.25;
        cy *= 0.25;
        for (let i = 0; i < 4; i++) {
            const dx = this.screenQuad[i].x - cx;
            const dy = this.screenQuad[i].y - cy;
            const d = Math.hypot(dx, dy);
            if (d > 1e-4) {
                this.paddedScreenQuad[i].set(
                    this.screenQuad[i].x + dx / d * pad,
                    this.screenQuad[i].y + dy / d * pad,
                    0,
                );
            } else {
                this.paddedScreenQuad[i].set(this.screenQuad[i].x, this.screenQuad[i].y, 0);
            }
        }
    }

    pointInPaddedQuad(x: number, y: number): boolean {
        let hasPos = false;
        let hasNeg = false;
        for (let i = 0; i < 4; i++) {
            const a = this.paddedScreenQuad[i];
            const b = this.paddedScreenQuad[(i + 1) & 3];
            const cross = (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x);
            if (cross > 0) hasPos = true;
            else if (cross < 0) hasNeg = true;
            if (hasPos && hasNeg) return false;
        }
        return true;
    }

    // Map a screen point onto the last projected sprite quad. Returns UV in
    // texture space with (0, 0) at the top-left corner, (1, 1) at bottom-right.
    // The affine inverse is accurate enough for a small, mostly frontal quad.
    screenToSpriteUv(x: number, y: number, out: math.Vec2): boolean {
        const q0 = this.screenQuad[0]; // bottom-left
        const q1 = this.screenQuad[1]; // bottom-right
        const q3 = this.screenQuad[3]; // top-left
        const ex = q1.x - q0.x;
        const ey = q1.y - q0.y;
        const fx = q3.x - q0.x;
        const fy = q3.y - q0.y;
        const det = ex * fy - ey * fx;
        if (Math.abs(det) < 1e-6) return false;
        const dx = x - q0.x;
        const dy = y - q0.y;
        const u = (dx * fy - dy * fx) / det;
        const t = (ex * dy - ey * dx) / det;
        out.set(u, 1 - t);
        return true;
    }

    // Inverse of screenToSpriteUv: top-left-origin UV to screen coordinates.
    spriteUvToScreen(u: number, v: number, out: math.Vec2): void {
        const q0 = this.screenQuad[0];
        const q1 = this.screenQuad[1];
        const q3 = this.screenQuad[3];
        const t = 1 - v;
        out.set(
            q0.x + (q1.x - q0.x) * u + (q3.x - q0.x) * t,
            q0.y + (q1.y - q0.y) * u + (q3.y - q0.y) * t,
        );
    }

    // Distance to the toy's sprite plane along the click ray. 0 means the ray
    // is parallel to the sprite (an edge-on toy).
    toyHitDistance(ray: geometry.Ray, toy: ToyRuntime): number {
        geometry.Plane.fromNormalAndPoint(
            this.pickPlane,
            toy.axis,
            toy.spriteNode.worldPosition,
        );
        return geometry.intersect.rayPlane(ray, this.pickPlane);
    }

    // Distance to the person's sprite plane along the click ray. 0 means the
    // ray is parallel to the sprite (an edge-on person).
    personHitDistance(ray: geometry.Ray, person: PersonRuntime): number {
        Vec3.transformQuat(this.personNormal, Vec3.UNIT_Z, person.node.worldRotation);
        geometry.Plane.fromNormalAndPoint(
            this.pickPlane,
            this.personNormal,
            person.node.worldPosition,
        );
        return geometry.intersect.rayPlane(ray, this.pickPlane);
    }

    // Distance to the nearest 3D-model triangle along the click ray, or 0 when
    // the ray misses the ornament.
    modelHitDistance(ray: geometry.Ray, model: ModelRuntime): number {
        let nearest = 0;
        for (const mesh of model.meshes) {
            mesh.updateWorldBound();
            const distance = geometry.intersect.rayModel(ray, mesh, {
                mode: geometry.ERaycastMode.CLOSEST,
                distance: Infinity,
                doubleSided: true,
            });
            if (distance > 0 && (nearest === 0 || distance < nearest)) nearest = distance;
        }
        return nearest;
    }
}

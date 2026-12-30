import { Camera, math, Node, SpriteRenderer, Vec3 } from 'cc';
import { ModelRuntime, PersonRuntime, ToyRuntime } from './ToySceneTypes';
import { DEG, FOCUS_ORBIT_EXIT_ANGLE, ORBIT_MIN_DISTANCE_SPEED_FACTOR } from './ToySceneConstants';
import { modelWorldBounds, personHeight, shortestAngle } from './ToySceneMath';
import { PEOPLE_FRAME_SIZE } from './PeopleFrameSizes';
import { VisibilityController } from './VisibilityController';

export interface CameraFocusHost {
    visibility: VisibilityController;
    getCamera(): Camera | null;
    hideCard(): void;
    isDragging(): boolean;
    isPanning(): boolean;
}

const _tmpVecA = new Vec3();
const _tmpVecB = new Vec3();
const _tmpVecC = new Vec3();
const _tmpVecD = new Vec3();
const _worldUp = new Vec3(0, 1, 0);

export class CameraFocusController {
    // The point the camera looks at. Eased toward `homeCenter` or `focusPoint`.
    private center = new Vec3(0, 200, 0);
    private homeCenter = new Vec3(0, 200, 0);
    private focusPoint: Vec3 | null = null;
    private focusedToy: ToyRuntime | null = null;
    private focusedModel: ModelRuntime | null = null;
    private focusedPerson: PersonRuntime | null = null;
    // Signed azimuth the user has orbited away from the focused subject since
    // focus started; exceeding the limit releases the focus.
    private focusOrbitOffset = 0;
    private focusManualOrbit = false;

    private azimuth = 300 * DEG;
    private targetAzimuth: number | null = null; // only used while focused
    private elevation = 10 * DEG;
    private targetElevation = 10 * DEG;
    private readonly homeElevation = 10 * DEG;
    private readonly maxElevation = 60 * DEG;

    private distance = 700;
    private homeDistance = 700;
    private focusDistance = 400;
    private orbitReferenceDistance = 700;

    private baseRadius = 400;
    private minDistance = 220;
    private maxDistance = 1600;
    private minFocus = 12;

    // Camera pan, in world units along the camera's right / up axes.
    private panX = 0;
    private panY = 0;
    private panTargetX = 0;
    private panTargetY = 0;
    private homePanX = 0;
    private homePanY = 0;

    // Spin dynamics.
    private spinVelocity = 0;
    private spinSpeed = 0;

    constructor(private readonly host: CameraFocusHost) {}

    getFocusPoint(): Vec3 | null {
        return this.focusPoint;
    }

    getFocusedToy(): ToyRuntime | null {
        return this.focusedToy;
    }

    getFocusedModel(): ModelRuntime | null {
        return this.focusedModel;
    }

    getFocusedPerson(): PersonRuntime | null {
        return this.focusedPerson;
    }

    getSpinSpeed(): number {
        return this.spinSpeed;
    }

    getAzimuth(): number {
        return this.azimuth;
    }

    getElevation(): number {
        return this.elevation;
    }

    update(dt: number): void {
        const dragging = this.host.isDragging();
        const panning = this.host.isPanning();
        if (!dragging && !panning) {
            // Angular momentum from the last drag, decaying fast.
            if (Math.abs(this.spinVelocity) > 0.0001) {
                this.azimuth += this.spinVelocity * dt;
                this.spinVelocity *= Math.pow(0.02, dt);
            }
            this.spinSpeed = Math.max(0, this.spinSpeed - dt * 120);
        }

        // Focus-in is quick; returning from a close-up is eased more gently so
        // the transition out does not feel abrupt.
        const easing = 1 - Math.pow(this.focusPoint ? 0.001 : 0.03, dt);
        const panEasing = Math.min(1, dt * 12);

        // Look target eases toward the focused toy or the overview center.
        const target = this.focusPoint || this.homeCenter;
        Vec3.lerp(this.center, this.center, target, easing);

        // Distance eases toward focus / overview framing.
        const targetDistance = this.focusPoint ? this.focusDistance : this.homeDistance;
        this.distance += (targetDistance - this.distance) * easing;

        // Pan eases toward its target.
        this.panX += (this.panTargetX - this.panX) * panEasing;
        this.panY += (this.panTargetY - this.panY) * panEasing;

        // While focused, swing round to look the toy in the face unless the
        // user has started inspecting it from another angle.
        if (this.focusPoint && this.targetAzimuth !== null && !dragging && !this.focusManualOrbit) {
            this.azimuth += shortestAngle(this.targetAzimuth - this.azimuth) * easing;
        }

        // Tilt eases toward the level (focused) or overview elevation.
        if (!dragging) {
            this.elevation += (this.targetElevation - this.elevation) * easing;
        }

        // While focused on a person, hide the tree only while the camera looks
        // from the front; from behind the figure it stays visible.
        const focusedPerson = this.focusedPerson;
        if (
            focusedPerson
            && this.host.visibility.updatePersonFocusTreeVisibility(this.azimuth, focusedPerson)
        ) {
            this.host.visibility.applyVisibility();
        }

        // Bring the tree back once the camera has pulled away from the close-up.
        if (!this.focusPoint) {
            this.host.visibility.restorePendingTreeIfDue(this.distance, this.homeDistance);
        }

        this.applyCamera();
    }

    applyCamera(): void {
        const camera = this.host.getCamera();
        if (!camera) return;
        const r = this.distance;
        const cosE = Math.cos(this.elevation);
        const c = this.center;

        const bx = c.x + Math.sin(this.azimuth) * cosE * r;
        const by = c.y + Math.sin(this.elevation) * r;
        const bz = c.z + Math.cos(this.azimuth) * cosE * r;

        // Camera basis for panning: view direction, then right / up.
        Vec3.subtract(_tmpVecA, c, _tmpVecB.set(bx, by, bz));
        Vec3.normalize(_tmpVecA, _tmpVecA);
        Vec3.cross(_tmpVecB, _tmpVecA, _worldUp);
        Vec3.normalize(_tmpVecB, _tmpVecB);
        Vec3.cross(_tmpVecC, _tmpVecB, _tmpVecA);
        Vec3.normalize(_tmpVecC, _tmpVecC);

        const px = _tmpVecB.x * this.panX + _tmpVecC.x * this.panY;
        const py = _tmpVecB.y * this.panX + _tmpVecC.y * this.panY;
        const pz = _tmpVecB.z * this.panX + _tmpVecC.z * this.panY;

        const cam = camera.node;
        cam.setPosition(bx + px, by + py, bz + pz);
        cam.lookAt(_tmpVecD.set(c.x + px, c.y + py, c.z + pz));
    }

    fitSceneBounds(toys: ToyRuntime[], peopleRoot: Node | null): void {
        let minX = Infinity, maxX = -Infinity;
        let minY = Infinity, maxY = -Infinity;
        let minZ = Infinity, maxZ = -Infinity;
        for (const toy of toys) {
            const wp = toy.worldPos;
            const hw = (toy.data.width || 0) / 2;
            const hh = (toy.data.height || 0) / 2;
            minX = Math.min(minX, wp.x - hw); maxX = Math.max(maxX, wp.x + hw);
            minY = Math.min(minY, wp.y - hh); maxY = Math.max(maxY, wp.y + hh);
            minZ = Math.min(minZ, wp.z - hw); maxZ = Math.max(maxZ, wp.z + hw);
        }

        // Frame the paper-doll garland together with the toys.
        if (peopleRoot) {
            for (const person of peopleRoot.children) {
                const wp = person.getWorldPosition(new Vec3());
                const frame = person.getComponent(SpriteRenderer)?.spriteFrame;
                let width: number;
                let height: number;
                let pixelsToUnit: number;
                if (frame) {
                    width = frame.rect.width;
                    height = frame.rect.height;
                    pixelsToUnit = frame.pixelsToUnit || 100;
                } else {
                    const size = PEOPLE_FRAME_SIZE[person.name];
                    if (!size) continue;
                    [width, height, pixelsToUnit] = size;
                }
                const units = 1 / (pixelsToUnit || 100);
                const hw = (width * units * Math.abs(person.worldScale.x)) / 2;
                const hh = (height * units * Math.abs(person.worldScale.y)) / 2;
                minX = Math.min(minX, wp.x - hw); maxX = Math.max(maxX, wp.x + hw);
                minY = Math.min(minY, wp.y - hh); maxY = Math.max(maxY, wp.y + hh);
                minZ = Math.min(minZ, wp.z - hw); maxZ = Math.max(maxZ, wp.z + hw);
            }
        }
        if (!Number.isFinite(minX)) return;

        this.homeCenter.set(
            (minX + maxX) / 2,
            (minY + maxY) / 2,
            (minZ + maxZ) / 2,
        );
        this.center.set(this.homeCenter);

        const size = Math.max(maxY - minY, maxX - minX, maxZ - minZ);
        this.baseRadius = Math.max(size, 1) * 1.15;
        this.minDistance = this.baseRadius * 0.55;
        this.maxDistance = this.baseRadius * 4;
        this.minFocus = this.baseRadius * 0.03;

        this.homeDistance = this.baseRadius * 1.55;
        this.orbitReferenceDistance = this.homeDistance;
        this.distance = this.homeDistance;
        this.focusDistance = this.baseRadius * 0.6;

        this.azimuth = 300 * DEG;
        this.targetAzimuth = null;
        this.elevation = this.homeElevation;
        this.targetElevation = this.homeElevation;
    }

    focusOn(toy: ToyRuntime): void {
        this.host.visibility.restoreTreeAfterPersonFocus();
        this.host.visibility.resetHiddenPeople();
        const p = toy.spriteNode.getWorldPosition(new Vec3());
        this.focusPoint = p;
        this.focusedToy = toy;
        this.focusedModel = null;
        this.focusedPerson = null;
        this.focusOrbitOffset = 0;
        this.focusManualOrbit = false;
        const size = Math.max(toy.data.width || 0, toy.data.height || 0);
        this.focusDistance = math.clamp(
            Math.max(size * 3.2, 170),
            this.minFocus,
            this.maxDistance,
        );
        // Camera sits along the toy's outward normal so it looks it in the face.
        this.targetAzimuth = toy.baseAngle;
        this.targetElevation = 0;
        this.panTargetX = 0;
        this.panTargetY = 0;
        this.host.visibility.applyVisibility();
    }

    focusOnModel(model: ModelRuntime): void {
        const min = new Vec3(Infinity, Infinity, Infinity);
        const max = new Vec3(-Infinity, -Infinity, -Infinity);
        if (!modelWorldBounds(model.meshes, min, max)) return;

        this.host.visibility.restoreTreeAfterPersonFocus();
        this.host.visibility.resetHiddenPeople();
        this.focusPoint = new Vec3(
            (min.x + max.x) / 2,
            (min.y + max.y) / 2,
            (min.z + max.z) / 2,
        );
        this.focusedToy = null;
        this.focusedModel = model;
        this.focusedPerson = null;
        this.focusOrbitOffset = 0;
        this.focusManualOrbit = false;

        const radius = 0.5 * Math.hypot(max.x - min.x, max.y - min.y, max.z - min.z);
        this.focusDistance = math.clamp(
            Math.max(radius * 3, 120),
            this.minFocus,
            this.maxDistance,
        );
        // Same rule as the original port: the camera swings round to the
        // authored front face of the model.
        this.targetAzimuth = model.frontAngle;
        this.targetElevation = 0;
        this.panTargetX = 0;
        this.panTargetY = 0;
        this.host.visibility.applyVisibility();
    }

    focusOnPerson(person: PersonRuntime): void {
        const height = personHeight(person);
        if (!(height > 0)) return;

        this.host.visibility.restoreTreeAfterPersonFocus();
        this.host.visibility.resetHiddenPeople();
        this.focusPoint = person.node.getWorldPosition(new Vec3());
        this.focusedToy = null;
        this.focusedModel = null;
        this.focusedPerson = person;
        this.focusOrbitOffset = 0;
        this.focusManualOrbit = false;

        // Remember the user's tree choice for this close-up. Whether the tree
        // is shown is decided from the camera angle while orbiting.
        if (this.host.visibility.getTreeVisibleBeforePersonFocus() === null) {
            this.host.visibility.setTreeVisibleBeforePersonFocus(
                this.host.visibility.isTreeVisible(),
            );
        }

        // Pull back enough that the whole figure fits above the author card,
        // but stay inside the ring so neighbouring figures stay behind the
        // camera.
        const wp = person.node.worldPosition;
        const radius = Math.hypot(wp.x, wp.z);
        this.focusDistance = math.clamp(
            Math.min(height * 3.8, radius > 0 ? radius * 1.9 : this.maxDistance),
            this.minFocus,
            this.maxDistance,
        );
        // The figure faces the tree, so its front normal points inward. Putting
        // the camera on that side frames the whole figure from the front.
        this.targetAzimuth = person.faceAngle;
        this.targetElevation = 0;
        this.panTargetX = 0;
        this.panTargetY = 0;
        this.host.visibility.updatePersonFocusTreeVisibility(this.azimuth, person);
        this.host.visibility.applyVisibility();
    }

    clearFocus(): void {
        this.host.visibility.resetHiddenPeople();
        const restoreTree = this.host.visibility.consumeTreeVisibleBeforePersonFocus();
        this.focusPoint = null;
        this.focusedToy = null;
        this.focusedModel = null;
        this.focusedPerson = null;
        this.focusOrbitOffset = 0;
        this.focusManualOrbit = false;
        this.targetAzimuth = null;
        this.targetElevation = this.homeElevation;
        this.panTargetX = this.homePanX;
        this.panTargetY = this.homePanY;
        if (restoreTree !== null) this.host.visibility.setPendingTreeRestore(restoreTree);
        this.host.visibility.applyVisibility();
    }

    // Closer than the overview distance rotates proportionally slower so
    // close-ups do not spin too fast; farther away keeps the full speed.
    private getOrbitSpeedFactor(): number {
        // Orbiting a focused paper doll keeps the full speed at any distance.
        if (this.focusedPerson) return 1;
        if (this.orbitReferenceDistance <= 0) return 1;
        const ratio = this.distance / this.orbitReferenceDistance;
        return Math.max(ORBIT_MIN_DISTANCE_SPEED_FACTOR, Math.min(1, ratio));
    }

    // Shared orbit update for both mouse and touch. `dy` is bottom-up.
    orbit(dx: number, dy: number): void {
        const speedFactor = this.getOrbitSpeedFactor();
        // Horizontal: unchanged at overview distance; scaled down in close-up.
        const azDelta = -dx * 0.13 * speedFactor * DEG;
        this.azimuth += azDelta;

        if (this.focusPoint) {
            this.focusManualOrbit = true;
            // A focused person can be inspected from any side; only clicking
            // outside the figure leaves the close-up.
            if (!this.focusedPerson) {
                this.focusOrbitOffset += azDelta;
                if (Math.abs(this.focusOrbitOffset) > FOCUS_ORBIT_EXIT_ANGLE) {
                    this.clearFocus();
                    this.host.hideCard();
                }
            }
        }

        // Vertical: Cocos Y is bottom-up vs the original's top-down clientY,
        // so the sign is inverted relative to the three.js reference.
        this.elevation = math.clamp(
            this.elevation - dy * 0.3 * DEG,
            0,
            this.maxElevation,
        );
        this.targetElevation = this.elevation;

        this.spinSpeed = Math.abs(dx * 6) * speedFactor;
        this.spinVelocity = azDelta * 45;
    }

    panBy(dx: number, dy: number): void {
        const scale = (this.distance / 1200) * 0.5;
        this.panTargetX -= dx * scale;
        this.panTargetY -= dy * scale;
        if (!this.focusPoint) {
            this.homePanX = this.panTargetX;
            this.homePanY = this.panTargetY;
        }
    }

    zoomBy(factor: number): void {
        if (this.focusPoint) {
            this.focusDistance = math.clamp(
                this.focusDistance * factor,
                this.minFocus,
                this.maxDistance,
            );
        } else {
            this.homeDistance = math.clamp(
                this.homeDistance * factor,
                this.minDistance,
                this.maxDistance,
            );
        }
    }

    resetSpinVelocity(): void {
        this.spinVelocity = 0;
    }
}

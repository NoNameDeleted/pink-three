import {
    Camera,
    Color,
    director,
    EffectAsset,
    Material,
    Mesh,
    MeshRenderer,
    Node,
    resources,
    screen,
    SpriteFrame,
    SpriteRenderer,
    utils,
    Vec4,
} from 'cc';

const EFFECT_PATH = 'background/oil-paint';
const SIMPLE_EFFECT_PATH = 'background/simple-background';
const BAKED_PATH = 'background/patriotic-snowflake-star-vector-seamless-pattern-design_968523-8085/spriteFrame';
const BACKGROUND_LAYER = 1 << 21;
const BACKGROUND_VIEWPORT_HEIGHT = 20;
const LOW_QUALITY_PARALLAX = 0.3;
const TORUS_BASE = 0.75;

function lowQualityFill(): Color {
    return new Color(8, 16, 28, 255);
}

interface BlobBase {
    rx: number;
    ry: number;
    weight: number;
}

const BLOB_BASE: BlobBase[] = [
    { rx: 0.115, ry: 0.210, weight: 1.00 },
    { rx: 0.140, ry: 0.225, weight: 0.95 },
    { rx: 0.125, ry: 0.160, weight: 0.85 },
    { rx: 0.095, ry: 0.140, weight: 0.62 },
    { rx: 0.105, ry: 0.130, weight: 0.58 },
    { rx: 0.145, ry: 0.260, weight: 0.92 },
    { rx: 0.135, ry: 0.160, weight: 0.80 },
    { rx: 0.135, ry: 0.165, weight: 0.80 },
    { rx: 0.185, ry: 0.125, weight: 0.78 },
    { rx: 0.110, ry: 0.140, weight: 0.72 },
];

function rand(min: number, max: number): number {
    return min + Math.random() * (max - min);
}

function jitter(base: number, spread: number): number {
    return base * (1 + (Math.random() * 2 - 1) * spread);
}

function clamp(value: number, min: number, max: number): number {
    return Math.min(max, Math.max(min, value));
}

function randomBlobs(): { a: Vec4[]; b: Vec4[] } {
    const mirror = Math.random() < 0.5 ? -1 : 1;
    const coreX = rand(-0.08, 0.11) * mirror;
    const coreY = rand(-0.04, 0.18);
    const centers: Array<[number, number]> = new Array(10);

    const offsetAround = (minR: number, maxR: number, yMin: number, yMax: number): [number, number] => {
        const angle = rand(0, Math.PI * 2);
        const r = rand(minR, maxR);
        const x = clamp(coreX + Math.cos(angle) * r * 0.8, -0.26, 0.26);
        const y = clamp(coreY + Math.sin(angle) * r, yMin, yMax);
        return [x, y];
    };

    centers[0] = [coreX, coreY];
    centers[1] = offsetAround(0.05, 0.15, -0.30, 0.14);
    centers[2] = offsetAround(0.12, 0.26, -0.45, 0.04);
    centers[3] = offsetAround(0.11, 0.27, 0.02, 0.38);
    centers[4] = offsetAround(0.14, 0.30, 0.10, 0.45);

    const ring: Array<[number, number]> = [];
    const baseAngle = rand(0, Math.PI * 2);
    for (let i = 0; i < 5; i++) {
        const angle = baseAngle + i * (Math.PI * 2 / 5) + rand(-0.42, 0.42);
        const rx = 0.235 * rand(0.72, 1.02);
        const ry = 0.400 * rand(0.72, 1.02);
        const x = clamp(Math.cos(angle) * rx * mirror, -0.27, 0.27);
        const y = clamp(Math.sin(angle) * ry, -0.47, 0.47);
        ring.push([x, y]);
    }
    for (let i = ring.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const tmp = ring[i];
        ring[i] = ring[j];
        ring[j] = tmp;
    }
    for (let i = 0; i < 5; i++) centers[5 + i] = ring[i];

    const a: Vec4[] = [];
    const b: Vec4[] = [];
    for (let i = 0; i < 10; i++) {
        const base = BLOB_BASE[i];
        const angle = rand(-Math.PI, Math.PI);
        a.push(new Vec4(centers[i][0] / TORUS_BASE, centers[i][1], jitter(base.rx, 0.16), jitter(base.ry, 0.16)));
        b.push(new Vec4(Math.cos(angle), Math.sin(angle), jitter(base.weight, 0.12), 0));
    }
    return { a, b };
}

export interface BackgroundHost {
    getCamera(): Camera | null;
    getOrbitAzimuth(): number;
    getOrbitElevation(): number;
}

export class BackgroundController {
    private cameraNode: Node | null = null;
    private quadNode: Node | null = null;
    private mesh: Mesh | null = null;
    private material: Material | null = null;
    private baseAzimuth: number | null = null;
    private baseElevation = 0;
    private lastYaw = 0;
    private lastPitch = 0;
    private lowQuality = false;
    private simpleMaterial: Material | null = null;
    private simpleAspect = 1;
    private simpleSpriteFrame: SpriteFrame | null = null;

    constructor(private readonly host: BackgroundHost) {}

    init(lowQuality = false): void {
        this.lowQuality = lowQuality;
        const mainCamera = this.host.getCamera();
        if (mainCamera) {
            mainCamera.clearFlags = Camera.ClearFlag.DEPTH_ONLY;
        }

        const scene = director.getScene();
        if (!scene) return;

        const cameraNode = new Node('BackgroundCamera');
        cameraNode.layer = BACKGROUND_LAYER;
        const camera = cameraNode.addComponent(Camera);
        camera.projection = Camera.ProjectionType.ORTHO;
        camera.priority = -1;
        camera.clearFlags = Camera.ClearFlag.SOLID_COLOR;
        camera.clearColor = lowQuality ? lowQualityFill() : new Color(9, 16, 29, 255);
        camera.visibility = BACKGROUND_LAYER;
        camera.orthoHeight = 10;
        camera.near = 0.1;
        camera.far = 100;
        cameraNode.setPosition(0, 0, 10);
        cameraNode.parent = scene;
        this.cameraNode = cameraNode;

        if (lowQuality) {
            this.initSimpleBackground();
            return;
        }

        resources.load(EFFECT_PATH, EffectAsset, (err, effect) => {
            if (err || !effect) {
                console.warn('[Background] failed to load effect', err);
                return;
            }
            if (!scene.isValid || this.lowQuality) return;

            const material = new Material();
            material.initialize({ effectAsset: effect });
            const reducedMotion = typeof window !== 'undefined'
                && typeof window.matchMedia === 'function'
                && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
            material.setProperty('speed', reducedMotion ? 0 : 1);
            material.setProperty('seed', Math.random());
            material.setProperty('yaw', 0);
            material.setProperty('pitch', 0);
            const blobs = randomBlobs();
            material.setProperty('blobA', blobs.a);
            material.setProperty('blobB', blobs.b);
            this.material = material;

            const mesh = utils.createMesh({
                positions: [
                    -1, -1, 0,
                    1, -1, 0,
                    -1, 1, 0,
                    1, 1, 0,
                ],
                indices: [0, 1, 2, 2, 1, 3],
            });
            this.mesh = mesh;

            const quadNode = new Node('BackgroundQuad');
            quadNode.layer = BACKGROUND_LAYER;
            const renderer = quadNode.addComponent(MeshRenderer);
            renderer.mesh = mesh;
            renderer.setSharedMaterial(material, 0);
            quadNode.parent = scene;
            this.quadNode = quadNode;
        });
    }

    private initSimpleBackground(): void {
        const scene = director.getScene();
        if (!scene) return;

        resources.load(SIMPLE_EFFECT_PATH, EffectAsset, (err, effect) => {
            if (err || !effect) {
                console.warn('[Background] failed to load simple effect', err);
                return;
            }
            if (!scene.isValid || !this.lowQuality) return;

            resources.load(BAKED_PATH, SpriteFrame, (err, spriteFrame) => {
                if (err || !spriteFrame) {
                    console.warn('[Background] failed to load baked scene', err);
                    return;
                }
                if (!scene.isValid || !this.lowQuality) return;

                const material = new Material();
                material.initialize({ effectAsset: effect });
                material.setProperty('offsetX', 0);
                material.setProperty('offsetY', 0);
                const quadNode = new Node('SimpleBackground');
                quadNode.layer = BACKGROUND_LAYER;
                const renderer = quadNode.addComponent(SpriteRenderer);
                renderer.spriteFrame = spriteFrame;
                renderer.setMaterial(material, 0);

                quadNode.setPosition(0, 0, 0);
                quadNode.parent = scene;
                this.quadNode = quadNode;
                this.simpleMaterial = material;
                this.simpleSpriteFrame = spriteFrame;
                this.layoutSimpleBackground(true);
            });
        });
    }

    private layoutSimpleBackground(force = false): void {
        const frame = this.simpleSpriteFrame;
        if (!this.quadNode || !frame) return;

        const windowSize = screen.windowSize;
        const aspect = windowSize.height > 0 && windowSize.width > 0
            ? windowSize.width / windowSize.height
            : 540 / 960;
        if (!force && aspect === this.simpleAspect) return;

        const viewportHeight = BACKGROUND_VIEWPORT_HEIGHT;
        const viewportWidth = viewportHeight * aspect;
        const scaleY = viewportHeight / (frame.rect.height / 100);
        const scaleX = viewportWidth / (frame.rect.width / 100);
        this.simpleAspect = aspect;
        this.quadNode.setScale(scaleX, scaleY, 1);
        this.updateSimpleBackground(this.lastYaw, this.lastPitch);
    }

    private updateSimpleBackground(yaw: number, pitch: number): void {
        if (!this.simpleMaterial) return;
        // Keep the quad facing the camera. UV pan simulates orbiting around
        // the tree's vertical axis without tilting the baked horizon.
        this.simpleMaterial.setProperty('offsetX', -yaw * LOW_QUALITY_PARALLAX / this.simpleAspect);
        this.simpleMaterial.setProperty('offsetY', pitch * LOW_QUALITY_PARALLAX);
    }

    private cleanupSimpleBackground(): void {
        this.quadNode?.destroy();
        this.quadNode = null;
        this.simpleMaterial?.destroy();
        this.simpleMaterial = null;
        this.simpleSpriteFrame = null;
    }

    update(): void {
        if (this.lowQuality ? !this.quadNode : !this.material) return;
        if (this.lowQuality) this.layoutSimpleBackground();
        const azimuth = this.host.getOrbitAzimuth();
        const elevation = this.host.getOrbitElevation();
        if (this.baseAzimuth === null) {
            this.baseAzimuth = azimuth;
            this.baseElevation = elevation;
        }
        const yaw = azimuth - this.baseAzimuth;
        const pitch = elevation - this.baseElevation;
        if (yaw === this.lastYaw && pitch === this.lastPitch) return;
        this.lastYaw = yaw;
        this.lastPitch = pitch;
        if (this.lowQuality) {
            this.updateSimpleBackground(yaw, pitch);
            return;
        }
        this.material.setProperty('yaw', yaw);
        this.material.setProperty('pitch', pitch);
    }

    dispose(): void {
        this.cleanupSimpleBackground();
        this.quadNode?.destroy();
        this.cameraNode?.destroy();
        this.mesh?.destroy();
        this.material?.destroy();
        this.quadNode = null;
        this.cameraNode = null;
        this.mesh = null;
        this.material = null;
        this.baseAzimuth = null;
        this.lastYaw = 0;
        this.lastPitch = 0;
    }
}

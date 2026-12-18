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
    utils,
    Vec4,
} from 'cc';

const EFFECT_PATH = 'background/oil-paint';
const BACKGROUND_LAYER = 1 << 21;
const TORUS_BASE = 0.75;

function lowQualityFill(): Color {
    return new Color(209, 209, 209, 255);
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

        if (lowQuality) return;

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

    setLowQuality(enabled: boolean): void {
        if (enabled === this.lowQuality) return;
        this.lowQuality = enabled;
        if (!enabled) return;
        this.quadNode?.destroy();
        this.quadNode = null;
        this.mesh?.destroy();
        this.mesh = null;
        this.material?.destroy();
        this.material = null;
        this.baseAzimuth = null;
        this.baseElevation = 0;
        this.lastYaw = 0;
        this.lastPitch = 0;
        const camera = this.cameraNode?.getComponent(Camera);
        if (camera) camera.clearColor = lowQualityFill();
    }

    update(): void {
        if (this.lowQuality || !this.material) return;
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
        this.material.setProperty('yaw', yaw);
        this.material.setProperty('pitch', pitch);
    }

    dispose(): void {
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

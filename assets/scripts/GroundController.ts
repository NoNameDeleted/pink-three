import {
    director,
    EffectAsset,
    Material,
    Mesh,
    MeshRenderer,
    Node,
    resources,
    utils,
} from 'cc';

const HIGH_EFFECT_PATH = 'ground/painted-floor';
const LOW_EFFECT_PATH = 'ground/simple-floor';
const DEFAULT_LAYER = 1 << 30;
const FLOOR_HALF_SIZE = 1800;

export class GroundController {
    private node: Node | null = null;
    private mesh: Mesh | null = null;
    private material: Material | null = null;
    private lowQuality = false;

    init(lowQuality = false): void {
        this.lowQuality = lowQuality;
        const scene = director.getScene();
        if (!scene) return;

        const effectPath = lowQuality ? LOW_EFFECT_PATH : HIGH_EFFECT_PATH;
        resources.load(effectPath, EffectAsset, (err, effect) => {
            if (err || !effect) {
                console.warn(`[Ground] failed to load effect ${effectPath}`, err);
                return;
            }
            if (!scene.isValid || this.lowQuality !== lowQuality) return;
            this.destroyFloor();

            const material = new Material();
            material.initialize({ effectAsset: effect });
            if (!lowQuality) {
                const reducedMotion = typeof window !== 'undefined'
                    && typeof window.matchMedia === 'function'
                    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
                material.setProperty('speed', reducedMotion ? 0 : 1);
                material.setProperty('seed', Math.random());
            }
            this.material = material;

            const size = FLOOR_HALF_SIZE;
            const mesh = utils.createMesh({
                positions: [
                    -size, 0, -size,
                    size, 0, -size,
                    -size, 0, size,
                    size, 0, size,
                ],
                indices: [0, 1, 2, 2, 1, 3],
            });
            this.mesh = mesh;

            const node = new Node(lowQuality ? 'SimpleFloor' : 'PaintedFloor');
            node.layer = DEFAULT_LAYER;
            const renderer = node.addComponent(MeshRenderer);
            renderer.mesh = mesh;
            renderer.setSharedMaterial(material, 0);
            renderer.priority = -1000;
            node.parent = scene;
            this.node = node;
        });
    }

    dispose(): void {
        this.destroyFloor();
    }

    private destroyFloor(): void {
        this.node?.destroy();
        this.mesh?.destroy();
        this.material?.destroy();
        this.node = null;
        this.mesh = null;
        this.material = null;
    }
}

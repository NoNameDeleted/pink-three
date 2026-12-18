import {
    _decorator,
    Camera,
    Component,
    director,
    geometry,
    JsonAsset,
    Label,
    math,
    MeshRenderer,
    Node,
    Quat,
    resources,
    SpriteFrame,
    SpriteRenderer,
    Vec3,
} from 'cc';
import { PersonData, PersonRuntime, ToyData, ToyRuntime, ModelRuntime } from './ToySceneTypes';
import {
    DEG,
    LOW_QUALITY_FPS_THRESHOLD,
    LOW_QUALITY_FPS_WARMUP,
    LOW_QUALITY_FPS_WINDOW,
    LOW_QUALITY_FPS_WINDOWS,
    MODEL_FRONT_ANGLE,
    MODEL_NAMES,
    SPRITE,
    SWING,
} from './ToySceneConstants';
import { modelWorldBounds, pendulumStep } from './ToySceneMath';
import { PickGeometry } from './PickGeometry';
import { SoundController } from './SoundController';
import { AuthorCardController } from './AuthorCardController';
import { VisibilityController } from './VisibilityController';
import { CameraFocusController } from './CameraFocusController';
import { InputController } from './InputController';
import { BackgroundController } from './BackgroundController';
import { GroundController } from './GroundController';

const { ccclass, property } = _decorator;

const _tmpQuat = new Quat();
const _tmpVecA = new Vec3();
const _tmpVecB = new Vec3();
const _tmpVecC = new Vec3();
const _tmpVecD = new Vec3();

@ccclass('ToyScene')
export class ToyScene extends Component {
    @property(Camera)
    camera: Camera | null = null;

    @property(Label)
    authorLabel: Label | null = null;

    @property(Node)
    card: Node | null = null;

    @property(Node)
    openButton: Node | null = null;

    // Scene roots owned by the runtime. Kept as explicit properties instead of
    // string lookups so the scene hierarchy is visible in the editor.
    @property(Node)
    treeGroup: Node | null = null;

    @property(Node)
    toysRoot: Node | null = null;

    @property(Node)
    peopleRoot: Node | null = null;

    private toys: ToyRuntime[] = [];
    private models: ModelRuntime[] = [];
    private people: PersonRuntime[] = [];
    private peopleData = new Map<string, PersonData>();
    private personSidesRequested = new Set<string>();

    // Spin dynamics shared with the toy pendulum.
    private swingDrive = 0;
    private elapsed = 0;

    // Lightweight mode: no shader background/floor, no pendulum physics.
    private lowQuality = false;
    private fpsWarmup = LOW_QUALITY_FPS_WARMUP;
    private fpsWindowElapsed = 0;
    private fpsWindowFrames = 0;
    private fpsLowWindows = 0;

    private readonly pickGeometry = new PickGeometry();
    private readonly pickRay = new geometry.Ray();

    private authorCard: AuthorCardController;
    private visibility: VisibilityController;
    private cameraFocus: CameraFocusController;
    private sound: SoundController;
    private input: InputController;
    private background: BackgroundController;
    private ground: GroundController;

    // Exposed for debugging in the browser: window.__toyScene.
    public debugToy(name: string): string | null {
        const t = this.toys.find((x) => x.data.label === name);
        return t && t.sprite && t.sprite.spriteFrame ? t.sprite.spriteFrame._uuid : null;
    }

    protected onLoad(): void {
        this.resolveReferences();

        this.lowQuality = false;

        this.background = new BackgroundController({
            getCamera: () => this.camera,
            getOrbitAzimuth: () => this.cameraFocus ? this.cameraFocus.getAzimuth() : 0,
            getOrbitElevation: () => this.cameraFocus ? this.cameraFocus.getElevation() : 0,
        });
        this.background.init(this.lowQuality);

        this.ground = new GroundController();
        this.ground.init(this.lowQuality);

        this.authorCard = new AuthorCardController({
            card: this.card,
            authorLabel: this.authorLabel,
            openButton: this.openButton,
        });
        this.authorCard.layout();

        this.visibility = new VisibilityController({
            treeGroup: this.treeGroup,
            toys: this.toys,
            models: this.models,
            people: this.people,
            getCamera: () => this.camera,
            getFocusPoint: () => this.cameraFocus.getFocusPoint(),
            getFocusedToy: () => this.cameraFocus.getFocusedToy(),
            getFocusedModel: () => this.cameraFocus.getFocusedModel(),
            getFocusedPerson: () => this.cameraFocus.getFocusedPerson(),
            clearFocus: () => this.cameraFocus.clearFocus(),
            hideCard: () => this.authorCard.hideCard(),
        });
        this.visibility.bind();

        this.sound = new SoundController({
            node: this.node,
            getPeopleData: () => this.peopleData,
            getAuthorLabel: () => this.authorCard.getAuthorLabel(),
            getCard: () => this.authorCard.getCard(),
            getAuthorNameBaseScale: () => this.authorCard.getAuthorNameBaseScale(),
        });
        this.sound.bind();

        this.cameraFocus = new CameraFocusController({
            visibility: this.visibility,
            getCamera: () => this.camera,
            hideCard: () => this.authorCard.hideCard(),
            isDragging: () => this.input ? this.input.isDragging() : false,
            isPanning: () => this.input ? this.input.isPanning() : false,
        });
        this.input = new InputController({
            cameraFocus: this.cameraFocus,
            getUiNodes: () => [
                this.authorCard.getCard(),
                this.visibility.getBar(),
                this.sound.getBar(),
            ],
            pick: (screen) => this.pick(screen),
        });

        this.authorCard.hideCard();
        this.authorCard.initTelegram();
        this.sound.addAudioSource();
        this.loadData();
        this.bindPeopleSides();
        (globalThis as any).__toyScene = this;
    }

    protected start(): void {
        // Prefab instances are fully instantiated by `start`, so their meshes
        // and world bounds are available here.
        this.bindModels();
        this.visibility.applyVisibility();
    }

    protected update(dt: number): void {
        this.monitorPerformance(dt);
        dt = Math.min(dt, 0.05);
        this.elapsed += dt;
        this.updateToys(dt);
        this.cameraFocus.update(dt);
        this.background.update();
        this.updatePeopleSides();
        this.authorCard.updatePulse(dt);
        this.visibility.updateFocusOcclusion();
        this.authorCard.updateConfetti(dt);
        this.sound.update(dt);
    }

    // Drop into the lightweight mode when the average frame rate stays below
    // the threshold for a couple of windows. `rawDt` is the unclamped frame
    // time so a slow device is not hidden by the clamp below.
    private monitorPerformance(rawDt: number): void {
        if (this.lowQuality) return;
        if (!(rawDt > 0) || rawDt > 0.25) return;
        if (this.fpsWarmup > 0) {
            this.fpsWarmup -= rawDt;
            return;
        }
        this.fpsWindowElapsed += rawDt;
        this.fpsWindowFrames += 1;
        if (this.fpsWindowElapsed < LOW_QUALITY_FPS_WINDOW) return;

        const fps = this.fpsWindowFrames / this.fpsWindowElapsed;
        this.fpsWindowElapsed = 0;
        this.fpsWindowFrames = 0;
        if (fps < LOW_QUALITY_FPS_THRESHOLD) {
            this.fpsLowWindows += 1;
            if (this.fpsLowWindows >= LOW_QUALITY_FPS_WINDOWS) this.degradeToLowQuality();
        } else {
            this.fpsLowWindows = 0;
        }
    }

    private degradeToLowQuality(): void {
        if (this.lowQuality) return;
        this.lowQuality = true;
        this.background.setLowQuality(true);
        this.ground.setLowQuality(true);

        Quat.identity(_tmpQuat);
        for (const toy of this.toys) {
            toy.swingTheta = 0;
            toy.swingOmega = 0;
            toy.swing.setRotation(_tmpQuat);
        }
        for (const model of this.models) {
            model.swingTheta = 0;
            model.swingOmega = 0;
            model.swing.setRotation(_tmpQuat);
        }
    }

    protected onEnable(): void {
        this.input.enable();
        this.authorCard.enable();
        this.visibility.enable();
        this.sound.enable();
    }

    protected onDisable(): void {
        this.input.disable();
        this.authorCard.disable();
        this.visibility.disable();
        this.sound.disable();
    }

    private resolveReferences(): void {
        const scene = director.getScene();
        if (!this.camera && scene) {
            const camNode = scene.getChildByName('Main Camera');
            this.camera = camNode ? camNode.getComponent(Camera) : null;
        }
        if (!this.card) {
            const canvas = scene ? scene.getChildByName('Canvas') : null;
            this.card = canvas ? canvas.getChildByName('AuthorCard') : null;
        }
        if (!this.authorLabel && this.card) {
            const labelNode = this.card.getChildByName('AuthorName');
            this.authorLabel = labelNode ? labelNode.getComponent(Label) : null;
        }
        if (!this.openButton && this.card) {
            this.openButton = this.card.getChildByName('OpenButton');
        }
        if (!this.treeGroup && this.toysRoot) {
            this.treeGroup = this.toysRoot.parent;
        }
        if (!this.treeGroup && scene) {
            this.treeGroup = scene.getChildByName('tree_group');
        }
        if (!this.toysRoot && this.treeGroup) {
            this.toysRoot = this.treeGroup.getChildByName('Toys');
        }
        if (!this.peopleRoot && scene) {
            this.peopleRoot = scene.getChildByName('People');
        }
    }

    private loadData(): void {
        this.loadPeopleData();
        resources.load('toydata', JsonAsset, (err, asset) => {
            if (err || !asset) {
                console.error('[ToyScene] failed to load toydata', err);
                return;
            }
            const list = asset.json as ToyData[];
            this.collectRuntime(list);
            this.visibility.applyVisibility();
            this.loadFrames();
            this.cameraFocus.fitSceneBounds(this.toys, this.peopleRoot);
            this.cameraFocus.applyCamera();
        });
    }

    private loadPeopleData(): void {
        resources.load('peopledata', JsonAsset, (err, asset) => {
            if (err || !asset) {
                console.warn('[ToyScene] failed to load peopledata', err);
                return;
            }
            const list = (asset.json as PersonData[]) || [];
            for (const entry of list) {
                if (entry && entry.name) this.peopleData.set(entry.name, entry);
            }
            this.assignPeopleData();
            this.sound.loadPersonSounds(this.peopleData);
            this.loadPersonSides();
        });
    }

    private assignPeopleData(): void {
        for (const person of this.people) {
            person.data = this.peopleData.get(person.node.name) ?? null;
        }
    }

    private collectRuntime(list: ToyData[]): void {
        const root = this.toysRoot;
        if (!root) {
            console.warn('[ToyScene] Toys root not found');
            return;
        }
        const byName = new Map<string, ToyData>();
        for (const d of list) byName.set(d.name, d);

        for (const pivot of root.children) {
            const data = byName.get(pivot.name);
            if (!data) continue;
            const swing = pivot.getChildByName(SWING);
            if (!swing) continue;
            const spriteNode = swing.getChildByName(SPRITE);
            if (!spriteNode) continue;
            const sprite = spriteNode.getComponent(SpriteRenderer);

            // Facing is baked into the Sprite node by the generator, so read it
            // from there instead of duplicating it in toydata. The runtime must
            // NOT re-apply it (that was doubling the angle).
            const baseAngle = spriteNode.eulerAngles.y * DEG;
            // `axis` is the sprite's outward normal; the toy swings in its own
            // plane about it. A positive angle moves the sprite along
            // +/-the radial from the trunk, so flip the axis per toy to make
            // positive always mean "away from the trunk".
            const axis = new Vec3(Math.sin(baseAngle), 0, Math.cos(baseAngle));
            const swingDir = new Vec3(axis.z, 0, -axis.x);
            const toOutside = swingDir.x * pivot.position.x + swingDir.z * pivot.position.z;
            const swingAxis = toOutside >= 0
                ? axis
                : new Vec3(-axis.x, 0, -axis.z);

            this.toys.push({
                pivot,
                swing,
                spriteNode,
                sprite,
                data,
                frames: [],
                frameIndex: 0,
                frameTimer: 0,
                swingTheta: (Math.random() - 0.5) * 0.05,
                swingOmega: 0,
                phase: Math.random() * Math.PI * 2,
                axis,
                swingAxis,
                baseAngle,
                worldPos: pivot.position.clone(),
            });
        }
        console.log(`[ToyScene] toys bound: ${this.toys.length}/${list.length}`);
    }

    // The three 3D ornaments are prefab instances inside `tree_group`. Wrap
    // each one in a pivot at the top of its bounding box plus a Swing node, so
    // it can pendulum like the sprite toys.
    private bindModels(): void {
        const scene = director.getScene();
        if (!scene) return;
        const searchRoot = this.treeGroup ?? scene;

        for (const name of MODEL_NAMES) {
            if (this.models.some((m) => m.node.name === name)) continue;
            const node = searchRoot.getChildByName(name) ?? scene.getChildByName(name);
            if (!node) continue;

            const meshes: Array<NonNullable<MeshRenderer['model']>> = [];
            for (const renderer of node.getComponentsInChildren(MeshRenderer)) {
                if (renderer.model) meshes.push(renderer.model);
            }
            const min = new Vec3(Infinity, Infinity, Infinity);
            const max = new Vec3(-Infinity, -Infinity, -Infinity);
            if (!meshes.length || !modelWorldBounds(meshes, min, max)) {
                console.warn(`[ToyScene] model ${name} not ready, skipping`);
                continue;
            }

            const worldPos = node.getWorldPosition(new Vec3());
            const centerX = (min.x + max.x) / 2;
            const centerZ = (min.z + max.z) / 2;
            const frontAngle = (MODEL_FRONT_ANGLE[name] ?? 0) * DEG;

            // Same pendulum axis as the sprites: the model's front normal,
            // pre-flipped so a positive angle always swings it away from the
            // trunk.
            const axis = new Vec3(Math.sin(frontAngle), 0, Math.cos(frontAngle));
            const swingDir = new Vec3(axis.z, 0, -axis.x);
            const toOutside = swingDir.x * centerX + swingDir.z * centerZ;
            const swingAxis = toOutside >= 0
                ? axis
                : new Vec3(-axis.x, 0, -axis.z);

            const pivot = new Node(`${name}_Pivot`);
            pivot.parent = this.treeGroup ?? this.node;
            pivot.setWorldPosition(centerX, max.y, centerZ);

            const swing = new Node(SWING);
            swing.parent = pivot;

            // Keep the model's world transform, only change its parent so the
            // swing rotation pivots around the top of the ornament.
            node.parent = swing;
            node.setWorldPosition(worldPos);

            this.models.push({
                node,
                pivot,
                swing,
                meshes,
                height: max.y - min.y,
                frontAngle,
                swingAxis,
                swingTheta: (Math.random() - 0.5) * 0.05,
                swingOmega: 0,
                phase: Math.random() * Math.PI * 2,
            });
        }
        console.log(`[ToyScene] 3D models bound: ${this.models.length}`);
    }

    private bindPeopleSides(): void {
        const peopleRoot = this.peopleRoot;
        if (!peopleRoot) return;

        for (const person of peopleRoot.children) {
            if (!person.name.startsWith('person_')) continue;

            const wp = person.getWorldPosition(new Vec3());
            // The scene authors the paper dolls facing outward from the tree.
            // Turn them around so their faces look at the tree: the focus
            // camera then sits between the tree and the figure.
            person.eulerAngles = new Vec3(0, person.eulerAngles.y + 180, 0);

            const entry: PersonRuntime = {
                node: person,
                sprite: person.getComponent(SpriteRenderer),
                front: null,
                back: null,
                baseScale: person.scale.clone(),
                showingBack: null,
                data: null,
                hiddenByFocus: false,
                faceAngle: Math.atan2(-wp.x, -wp.z),
            };
            this.people.push(entry);
        }

        this.assignPeopleData();
        this.loadPersonSides();
    }

    private loadPersonSides(): void {
        for (const person of this.people) {
            const data = person.data;
            if (!data || !data.front || !data.back) continue;
            if (this.personSidesRequested.has(person.node.name)) continue;
            this.personSidesRequested.add(person.node.name);

            const loadSide = (path: string, assign: (sf: SpriteFrame) => void): void => {
                resources.load(`${path}/spriteFrame`, SpriteFrame, (err, sf) => {
                    if (err || !sf) {
                        console.warn(`[ToyScene] failed to load ${path}`, err);
                        return;
                    }
                    assign(sf);
                });
            };
            loadSide(data.front, (sf) => { person.front = sf; });
            loadSide(data.back, (sf) => { person.back = sf; });
        }
    }

    private updatePeopleSides(): void {
        if (!this.camera || !this.people.length) return;
        const camPos = this.camera.node.worldPosition;
        for (const person of this.people) {
            if (!person.sprite || !person.front || !person.back) continue;
            person.node.getWorldPosition(_tmpVecA);
            Vec3.subtract(_tmpVecB, camPos, _tmpVecA);
            Vec3.transformQuat(
                _tmpVecC,
                _tmpVecD.set(0, 0, 1),
                person.node.worldRotation,
            );
            const showBack = Vec3.dot(_tmpVecB, _tmpVecC) < 0;
            if (person.showingBack === showBack) continue;
            person.showingBack = showBack;
            person.sprite.spriteFrame = showBack ? person.back : person.front;
            const s = person.baseScale;
            // The quad is drawn double-sided: seen from behind it would show the
            // texture mirrored, so flip the node when the back sprite is up.
            person.node.setScale(showBack ? -Math.abs(s.x) : Math.abs(s.x), s.y, s.z);
        }
    }

    private loadFrames(): void {
        let toysDone = 0;
        let framesTotal = 0;
        for (const toy of this.toys) {
            const names = toy.data.frames;
            if (!names.length) { toysDone++; continue; }
            const frames: SpriteFrame[] = new Array(names.length);
            let remaining = names.length;
            names.forEach((base, i) => {
                resources.load(`toys/${base}/spriteFrame`, SpriteFrame, (err, sf) => {
                    if (!err && sf) frames[i] = sf;
                    remaining -= 1;
                    if (remaining === 0) {
                        toy.frames = frames.filter(Boolean);
                        framesTotal += toy.frames.length;
                        if (toy.sprite && toy.frames.length) {
                            toy.sprite.spriteFrame = toy.frames[0];
                        }
                        toysDone++;
                        if (toysDone === this.toys.length) {
                            console.log(`[ToyScene] frames loaded: ${framesTotal}`);
                        }
                    }
                });
            });
        }
    }

    private updateToys(dt: number): void {
        // Centrifugal push: always outward from the trunk, so it does not
        // depend on which way the tree is being spun. Ease it so the toys
        // lean out gradually and keep swinging after the spin stops.
        const rawDrive = Math.min(this.cameraFocus.getSpinSpeed() / 140, 1);
        this.swingDrive += (rawDrive - this.swingDrive) * (1 - Math.pow(0.02, dt));
        const drive = this.swingDrive;
        for (const toy of this.toys) {
            if (toy.frames.length > 1) {
                const dur = toy.data.frameTime || 0.1;
                toy.frameTimer += dt;
                if (toy.frameTimer >= dur) {
                    const advance = Math.floor(toy.frameTimer / dur);
                    toy.frameTimer -= advance * dur;
                    toy.frameIndex += advance;
                    toy.frameIndex = toy.data.looping
                        ? toy.frameIndex % toy.frames.length
                        : Math.min(toy.frameIndex, toy.frames.length - 1);
                    if (toy.sprite) toy.sprite.spriteFrame = toy.frames[toy.frameIndex];
                }
            }

            pendulumStep(toy, toy.data.height, dt, drive, this.elapsed);

            // The per-toy axis is pre-flipped, so a positive angle always
            // tilts the hanging sprite radially outward from the trunk.
            Quat.fromAxisAngle(_tmpQuat, toy.swingAxis, toy.swingTheta);
            toy.swing.setRotation(_tmpQuat);
        }

        for (const model of this.models) {
            pendulumStep(model, model.height, dt, drive, this.elapsed);
            Quat.fromAxisAngle(_tmpQuat, model.swingAxis, model.swingTheta);
            model.swing.setRotation(_tmpQuat);
        }
    }

    // --- picking ------------------------------------------------------------

    private pick(screen: math.Vec2): void {
        const camera = this.camera;
        if (!camera) return;

        const camHeight = camera.camera ? camera.camera.height : 1080;
        const pad = Math.max(2, camHeight * 0.004);
        const camPos = camera.node.worldPosition;
        // Tree foliage closer than a toy at the clicked pixel hides that toy,
        // so taps pass to nothing instead of through the tree.
        const ray = camera.screenPointToRay(screen.x, screen.y, this.pickRay);
        const treeDistance = this.visibility.getTreeHitDistance(ray);

        let bestToy: ToyRuntime | null = null;
        let bestModel: ModelRuntime | null = null;
        let bestPerson: PersonRuntime | null = null;
        let bestDepth = Infinity;

        if (this.visibility.isTreeVisible()) {
            for (const toy of this.toys) {
                if (!toy.pivot.activeInHierarchy) continue;
                if (!this.pickGeometry.projectSpriteQuad(camera, toy)) continue;
                if (this.pickGeometry.quadArea() < 0.5) continue;
                this.pickGeometry.expandQuad(pad);
                if (!this.pickGeometry.pointInPaddedQuad(screen.x, screen.y)) continue;

                const toyDistance = this.pickGeometry.toyHitDistance(ray, toy);
                if (toyDistance > 0 && treeDistance < toyDistance) continue;

                // Several toys can overlap on screen; pick the nearest to the camera.
                const wp = toy.spriteNode.worldPosition;
                const dx = wp.x - camPos.x;
                const dy = wp.y - camPos.y;
                const dz = wp.z - camPos.z;
                const depth = dx * dx + dy * dy + dz * dz;
                if (depth < bestDepth) {
                    bestDepth = depth;
                    bestToy = toy;
                    bestModel = null;
                    bestPerson = null;
                }
            }

            // The 3D ornaments are picked by raycasting their actual meshes,
            // and compete with sprite toys by distance from the camera.
            for (const model of this.models) {
                if (!model.pivot.activeInHierarchy) continue;
                const distance = this.pickGeometry.modelHitDistance(ray, model);
                if (!(distance > 0)) continue;
                // Foliage in front of the model hides it, same as for sprite toys.
                if (treeDistance < distance) continue;
                const depth = distance * distance;
                if (depth < bestDepth) {
                    bestDepth = depth;
                    bestToy = null;
                    bestModel = model;
                    bestPerson = null;
                }
            }
        }

        if (this.visibility.isPeopleVisible()) {
            for (const person of this.people) {
                if (!person.node.activeInHierarchy) continue;
                if (!this.pickGeometry.projectSpriteQuadOf(camera, person.node, person.sprite)) continue;
                if (this.pickGeometry.quadArea() < 0.5) continue;
                this.pickGeometry.expandQuad(pad);
                if (!this.pickGeometry.pointInPaddedQuad(screen.x, screen.y)) continue;

                const personDistance = this.pickGeometry.personHitDistance(ray, person);
                if (personDistance > 0 && treeDistance < personDistance) continue;

                const wp = person.node.worldPosition;
                const dx = wp.x - camPos.x;
                const dy = wp.y - camPos.y;
                const dz = wp.z - camPos.z;
                const depth = dx * dx + dy * dy + dz * dz;
                if (depth < bestDepth) {
                    bestDepth = depth;
                    bestToy = null;
                    bestModel = null;
                    bestPerson = person;
                }
            }
        }

        if (bestPerson) {
            this.authorCard.showPersonCard(bestPerson);
            this.sound.playPersonSound(bestPerson);
            if (this.cameraFocus.getFocusedPerson() !== bestPerson) {
                this.cameraFocus.focusOnPerson(bestPerson);
            }
            return;
        }

        if (bestModel) {
            this.authorCard.showModelCard(bestModel);
            if (this.cameraFocus.getFocusedModel() !== bestModel) {
                this.cameraFocus.focusOnModel(bestModel);
            }
            return;
        }

        if (bestToy) {
            this.authorCard.showCard(bestToy);
            if (this.cameraFocus.getFocusedToy() !== bestToy) {
                this.cameraFocus.focusOn(bestToy);
            }
        } else {
            this.authorCard.hideCard();
            this.cameraFocus.clearFocus();
        }
    }
}

import {
    _decorator,
    Camera,
    Component,
    director,
    Director,
    Font,
    geometry,
    instantiate,
    JsonAsset,
    Label,
    math,
    MeshRenderer,
    Node,
    Prefab,
    Quat,
    resources,
    SpriteFrame,
    SpriteRenderer,
    sys,
    Vec3,
} from 'cc';
import { PersonData, PersonRuntime, ToyData, ToyRuntime, ModelRuntime } from './ToySceneTypes';
import {
    DANCE_DEFAULT_BEAT_OFFSET,
    DANCE_DEFAULT_BPM,
    DANCE_SQUASH_X,
    DANCE_SQUASH_Y,
    DANCE_YAW_DEG,
    DEG,
    MODEL_FRONT_ANGLE,
    MODEL_NAMES,
    MODEL_PLACEMENT,
    MODEL_RESOURCES,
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
import { HitEffectController } from './HitEffectController';
import { PersonMemeController } from './PersonMemeController';
import { TutorController } from './TutorController';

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
    private dancingPerson: PersonRuntime | null = null;

    // Deferred asset loading: scene dependencies are limited to the tree and
    // UI, everything else starts after the first drawn frame.
    private firstFrameShown = false;
    private toysReady = false;
    private peopleDataReady = false;
    private framesLoading = false;
    private modelsLoading = false;
    private soundsLoading = false;
    private modelsRequested = false;
    // Completion flags of the deferred loads that run before the three hanging
    // 3D ornaments: those are the last thing to arrive.
    private fontLoaded = false;
    private framesLoaded = false;
    private personSidesLoaded = false;
    private personSidesLoading = false;
    // The HTML loading screen goes away right as the first scene frame is
    // about to be drawn: the scene is ready to be shown at that point, and the
    // remaining sprites (toy frames, person sprites, font, 3D ornaments) stream
    // in afterwards without holding the curtain.
    private loadingScreenHidden = false;

    // Spin dynamics shared with the toy pendulum.
    private swingDrive = 0;
    private elapsed = 0;

    // Quality is selected once during scene load and remains fixed.
    private lowQuality = false;

    private readonly pickGeometry = new PickGeometry();
    private readonly pickRay = new geometry.Ray();

    private authorCard: AuthorCardController;
    private visibility: VisibilityController;
    private cameraFocus: CameraFocusController;
    private sound: SoundController;
    private input: InputController;
    private background: BackgroundController;
    private ground: GroundController;
    private hitEffect: HitEffectController;
    private personMeme: PersonMemeController;
    private tutor: TutorController;

    // Exposed for debugging in the browser: window.__toyScene.
    public debugToy(name: string): string | null {
        const t = this.toys.find((x) => x.data.label === name);
        return t && t.sprite && t.sprite.spriteFrame ? t.sprite.spriteFrame._uuid : null;
    }

    protected onLoad(): void {
        this.resolveReferences();

        // Mobile devices start in lightweight mode; PCs and laptops use full
        // quality.
        this.lowQuality = sys.isMobile;

        this.background = new BackgroundController({
            getCamera: () => this.camera,
            getOrbitAzimuth: () => this.cameraFocus ? this.cameraFocus.getAzimuth() : 0,
            getOrbitElevation: () => this.cameraFocus ? this.cameraFocus.getElevation() : 0,
        });
        this.background.init(this.lowQuality);

        this.ground = new GroundController();
        this.ground.init(this.lowQuality);

        this.hitEffect = new HitEffectController({
            getCamera: () => this.camera,
            applyVisibility: () => this.visibility.applyVisibility(),
        });
        this.hitEffect.load();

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
            getFocusedPerson: () => this.cameraFocus ? this.cameraFocus.getFocusedPerson() : null,
        });
        this.sound.bind();

        this.tutor = new TutorController();
        this.tutor.bind();

        this.cameraFocus = new CameraFocusController({
            visibility: this.visibility,
            getCamera: () => this.camera,
            hideCard: () => this.authorCard.hideCard(),
            isDragging: () => this.input ? this.input.isDragging() : false,
            isPanning: () => this.input ? this.input.isPanning() : false,
        });
        this.personMeme = new PersonMemeController({
            getCamera: () => this.camera,
            getFocusedPerson: () => this.cameraFocus.getFocusedPerson(),
            getFont: () => this.authorLabel ? this.authorLabel.font : null,
            getCard: () => this.authorCard.getCard(),
        });
        this.input = new InputController({
            cameraFocus: this.cameraFocus,
            getUiNodes: () => [
                this.authorCard.getCard(),
                this.visibility.getBar(),
                this.sound.getBar(),
                ...this.tutor.getUiNodes(),
            ],
            pick: (screen) => this.pick(screen),
            closeOverlayAt: (x, y) => this.tutor.handlePointerDown(new math.Vec2(x, y)),
        });

        this.authorCard.hideCard();
        this.authorCard.initTelegram();
        this.sound.addAudioSource();
        this.loadData();
        this.bindPeopleSides();
        (globalThis as any).__toyScene = this;
    }

    protected start(): void {
        this.visibility.applyVisibility();
        // The loading screen is dismissed and the deferred assets (sprites,
        // font, sounds, 3D ornaments) start downloading right before the first
        // scene frame is drawn, so the scene itself appears as early as possible.
        director.once(Director.EVENT_BEFORE_DRAW, () => this.onFirstFrame());
    }

    protected update(dt: number): void {
        dt = Math.min(dt, 0.05);
        this.elapsed += dt;
        this.updateToys(dt);
        this.cameraFocus.update(dt);
        this.background.update();
        this.updatePeopleSides();
        this.personMeme.update();
        this.tryStartModels();
        this.authorCard.updatePulse(dt);
        this.visibility.updateFocusOcclusion(dt);
        this.authorCard.updateConfetti(dt);
        this.sound.update(dt);
        this.tutor.update(dt);
        this.updatePersonDance();
        this.hitEffect.update(dt);
    }

    protected onEnable(): void {
        this.input.enable();
        this.authorCard.enable();
        this.visibility.enable();
        this.sound.enable();
        this.tutor.enable();
    }

    protected onDisable(): void {
        this.input.disable();
        this.authorCard.disable();
        this.visibility.disable();
        this.sound.disable();
        this.tutor.disable();
        this.personMeme.hide();
        if (this.dancingPerson) {
            this.resetPersonTransform(this.dancingPerson);
            this.dancingPerson = null;
        }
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
                this.framesLoaded = true;
                this.maybeHideLoadingScreen();
                return;
            }
            const list = asset.json as ToyData[];
            this.collectRuntime(list);
            this.visibility.applyVisibility();
            this.toysReady = true;
            this.tryLoadFrames();
            this.cameraFocus.fitSceneBounds(this.toys, this.peopleRoot);
            this.cameraFocus.applyCamera();
        });
    }

    private onFirstFrame(): void {
        if (!this.isValid) return;
        this.firstFrameShown = true;
        // The web build's HTML loading screen (build-templates/web-mobile/index.ejs)
        // is removed here, just before the first frame of the scene is drawn.
        this.maybeHideLoadingScreen();
        this.loadFont();
        this.sound.loadIcons();
        // Queue order: the paper dolls (people) come before the hanging toys.
        this.tryLoadPersonSides();
        this.tryLoadFrames();
        this.tryLoadSounds();
    }

    // The hanging 3D ornaments are the heaviest and least important part of the
    // scene (the tree, the paper dolls and the sprite toys are already there),
    // so they only start downloading once everything else is in.
    private tryStartModels(): void {
        if (this.modelsRequested) return;
        if (!this.firstFrameShown || !this.fontLoaded) return;
        if (!this.framesLoaded || !this.personSidesLoaded) return;
        if (!this.sound.isSoundsLoaded()) return;
        this.modelsRequested = true;
        this.loadModels();
    }

    private tryLoadFrames(): void {
        if (!this.firstFrameShown || !this.toysReady || this.framesLoading) return;
        // The toy atlas is requested only after the person sprites are already
        // queued, so the people always load first.
        if (!this.personSidesLoading && !this.personSidesLoaded) return;
        this.framesLoading = true;
        this.loadFrames();
    }

    private maybeHideLoadingScreen(): void {
        if (this.loadingScreenHidden || !this.firstFrameShown) return;
        this.loadingScreenHidden = true;
        (globalThis as any).__hideLoadingScreen?.();
    }

    // Person sprites start downloading as soon as peopledata is in, so they are
    // usually already there by the first drawn frame.
    private tryLoadPersonSides(): void {
        if (!this.peopleDataReady) return;
        this.loadPersonSides();
    }

    // Music tracks and one-shot sounds are only fetched once the first frame is
    // on screen, so they never delay the scene appearing.
    private tryLoadSounds(): void {
        if (!this.firstFrameShown || !this.peopleDataReady || this.soundsLoading) return;
        this.soundsLoading = true;
        this.sound.loadPersonSounds(this.peopleData);
    }

    private loadFont(): void {
        resources.load('OSPixelSansRus', Font, (err, font) => {
            if (err || !font) {
                console.warn('[ToyScene] failed to load font', err);
                this.fontLoaded = true;
                this.maybeHideLoadingScreen();
                return;
            }
            this.fontLoaded = true;
            const scene = director.getScene();
            if (!scene) return;
            for (const label of scene.getComponentsInChildren(Label)) {
                label.useSystemFont = false;
                label.font = font;
            }
            this.tutor.refresh();
            this.maybeHideLoadingScreen();
        });
    }

    private loadModels(): void {
        if (this.modelsLoading) return;
        this.modelsLoading = true;
        let pending = MODEL_NAMES.length;
        const done = (): void => {
            pending -= 1;
            if (pending > 0 || !this.isValid) return;
            // Let the newly attached prefabs run onLoad and create their models
            // before measuring bounds.
            this.scheduleOnce(() => this.bindModels(), 0);
        };
        for (const name of MODEL_NAMES) {
            resources.load(MODEL_RESOURCES[name], Prefab, (err, prefab) => {
                if (err || !prefab) {
                    console.warn(`[ToyScene] failed to load model ${name}`, err);
                    done();
                    return;
                }
                if (!this.isValid) return;
                const node = instantiate(prefab) as Node;
                node.name = name;
                const placement = MODEL_PLACEMENT[name];
                if (placement) {
                    node.setPosition(placement.position[0], placement.position[1], placement.position[2]);
                    node.setRotationFromEuler(0, 0, 0);
                    node.setScale(placement.scale, placement.scale, placement.scale);
                }
                node.parent = this.treeGroup ?? this.node;
                done();
            });
        }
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
            this.peopleDataReady = true;
            this.tryLoadPersonSides();
            this.tryLoadSounds();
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
        this.visibility.applyVisibility();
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
                baseEuler: person.eulerAngles.clone(),
                showingBack: null,
                data: null,
                hiddenByFocus: false,
                broken: false,
                faceAngle: Math.atan2(-wp.x, -wp.z),
            };
            this.people.push(entry);
        }

        this.assignPeopleData();
        this.tryLoadPersonSides();
    }

    // All person sprites are fetched as one batch and attached in one flush, so
    // the whole ring of paper dolls pops in together instead of person by
    // person (which read as some figures being there and others arriving late).
    private loadPersonSides(): void {
        if (this.personSidesLoading) return;
        const requests: Array<{ person: PersonRuntime; path: string; side: 'front' | 'back' }> = [];
        for (const person of this.people) {
            const data = person.data;
            // A doll with only a `front` uses that same picture for both sides.
            if (!data || !data.front) continue;
            if (this.personSidesRequested.has(person.node.name)) continue;
            this.personSidesRequested.add(person.node.name);
            requests.push({ person, path: data.front, side: 'front' });
            if (data.back && data.back !== data.front) {
                requests.push({ person, path: data.back, side: 'back' });
            }
        }
        if (!requests.length) {
            this.personSidesLoaded = true;
            this.tryLoadFrames();
            this.maybeHideLoadingScreen();
            return;
        }

        this.personSidesLoading = true;
        const paths = requests.map((r) => `${r.path}/spriteFrame`);
        resources.load(paths, SpriteFrame, (err, assets) => {
            this.personSidesLoading = false;
            if (err) console.warn('[ToyScene] failed to load person sprites', err);
            // The result array follows the request order.
            let applied = 0;
            for (let i = 0; i < requests.length; i++) {
                const sf = assets ? assets[i] : null;
                if (!sf) continue;
                const r = requests[i];
                if (r.side === 'front') r.person.front = sf;
                else r.person.back = sf;
                applied += 1;
            }
            for (const person of this.people) {
                if (person.front && !person.back) person.back = person.front;
            }
            this.personSidesLoaded = true;
            // Force the visible side to be re-evaluated so every doll switches
            // to its own sprite in the same frame.
            for (const person of this.people) person.showingBack = null;
            this.updatePeopleSides();
            console.log(`[ToyScene] person sprites loaded: ${applied}/${requests.length}`);
            this.maybeHideLoadingScreen();
        });
        // The person sprites are queued now, so the toys may start downloading.
        this.tryLoadFrames();
    }

    private updatePeopleSides(): void {
        if (!this.camera || !this.people.length) return;
        const camPos = this.camera.node.worldPosition;
        for (const person of this.people) {
            if (person.broken) continue;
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

    private resetPersonTransform(person: PersonRuntime): void {
        const s = person.baseScale;
        const mirror = person.showingBack ? -1 : 1;
        person.node.setScale(Math.abs(s.x) * mirror, s.y, s.z);
        const e = person.baseEuler;
        person.node.setRotationFromEuler(e.x, e.y, e.z);
    }

    // Dance the focused paper doll to its music: squash from top and bottom on
    // every beat and sway left/right over two beats.
    private updatePersonDance(): void {
        const focused = this.cameraFocus.getFocusedPerson();
        const active = focused && this.sound.isMusicPlayingFor(focused) ? focused : null;
        if (this.dancingPerson && this.dancingPerson !== active) {
            this.resetPersonTransform(this.dancingPerson);
            this.dancingPerson = null;
        }
        if (!active) return;
        this.dancingPerson = active;

        const data = active.data;
        const bpm = data && data.musicBpm ? data.musicBpm : DANCE_DEFAULT_BPM;
        const offset = data && data.musicOffset !== undefined
            ? data.musicOffset
            : DANCE_DEFAULT_BEAT_OFFSET;
        const period = 60 / Math.max(1, bpm);
        const beatPos = (this.sound.getMusicElapsed() - offset) / period;
        let pulse = 0;
        if (beatPos >= 0) {
            const frac = beatPos - Math.floor(beatPos);
            pulse = Math.pow(1 - frac, 2.4);
        }

        const scale = active.baseScale;
        const mirror = active.showingBack ? -1 : 1;
        active.node.setScale(
            Math.abs(scale.x) * (1 + DANCE_SQUASH_X * pulse) * mirror,
            scale.y * (1 - DANCE_SQUASH_Y * pulse),
            scale.z,
        );

        const yaw = beatPos >= 0 ? Math.sin(beatPos * Math.PI) * DANCE_YAW_DEG : 0;
        const euler = active.baseEuler;
        active.node.setRotationFromEuler(euler.x, euler.y + yaw, euler.z);
    }

    // Every toy frame lives in the `toys/auto-atlas` sprite atlas, so the whole
    // set is requested in a single batch: the engine downloads that atlas
    // texture once and resolves all frames together, and the frames are then
    // attached in one flush so the whole tree pops in at once instead of toy
    // by toy.
    private loadFrames(): void {
        const paths: string[] = [];
        for (const toy of this.toys) {
            for (const base of toy.data.frames) paths.push(`toys/${base}/spriteFrame`);
        }
        if (!paths.length) {
            this.framesLoaded = true;
            this.maybeHideLoadingScreen();
            return;
        }

        resources.load(paths, SpriteFrame, (err, assets) => {
            if (err) console.warn('[ToyScene] failed to load toy frames', err);
            // The result array follows the request order.
            let offset = 0;
            let framesTotal = 0;
            for (const toy of this.toys) {
                const names = toy.data.frames;
                if (!names.length) continue;
                const frames: SpriteFrame[] = [];
                for (let i = 0; i < names.length; i++) {
                    const sf = assets ? assets[offset + i] : null;
                    if (sf) frames.push(sf);
                }
                offset += names.length;
                toy.frames = frames;
                toy.frameIndex = 0;
                toy.frameTimer = 0;
                framesTotal += frames.length;
                if (toy.sprite && frames.length) toy.sprite.spriteFrame = frames[0];
            }
            this.framesLoaded = true;
            console.log(`[ToyScene] frames loaded: ${framesTotal}`);
            this.maybeHideLoadingScreen();
        });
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
        this.personMeme.hide();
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
            const hit = this.hitEffect.tryHit(bestPerson, screen, camera, this.pickGeometry);
            if (hit === 'hit') {
                // The doll shattered: play the effect without focusing the
                // camera or author card on a temporarily missing figure.
                return;
            }
            if (hit === 'miss') this.hitEffect.sway(bestPerson);
            this.authorCard.showPersonCard(bestPerson);
            this.sound.playPersonSound(bestPerson);
            const wasFocused = this.cameraFocus.getFocusedPerson() === bestPerson;
            if (!wasFocused) {
                this.cameraFocus.focusOnPerson(bestPerson);
            }
            this.sound.syncMusicNow();
            if (bestPerson.node.name === 'person_05' && wasFocused) {
                this.personMeme.show(bestPerson);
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

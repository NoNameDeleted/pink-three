import {
    Camera,
    Color,
    director,
    Graphics,
    Layers,
    math,
    Node,
    Quat,
    resources,
    Sprite,
    SpriteFrame,
    UITransform,
    UIOpacity,
    Vec2,
    Vec3,
    view,
} from 'cc';
import { PickGeometry } from './PickGeometry';
import { personHeight } from './ToySceneMath';
import {
    HIT_BREAK_RESTORE_TIME,
    HIT_POP_COLOR_END,
    HIT_POP_COLOR_START,
    HIT_POP_DURATION,
    HIT_POP_END_SCALE,
    HIT_POP_FADE_START,
    HIT_POP_HEIGHT_RATIO,
    HIT_POP_MAX_HEIGHT,
    HIT_POP_MIN_HEIGHT,
    HIT_POP_MIN_TRAVEL,
    HIT_POP_TRAVEL_RATIO,
    HIT_SPLINTER_COLORS,
    HIT_SPLINTER_COUNT,
    HIT_SWAY_AMPLITUDE,
    HIT_SWAY_DECAY,
    HIT_SWAY_DURATION,
    HIT_SWAY_OMEGA,
    HIT_TARGETS,
} from './ToySceneConstants';
import { PersonRuntime } from './ToySceneTypes';

export type HitResult = 'hit' | 'miss' | 'none';

export interface HitEffectHost {
    getCamera(): Camera | null;
    applyVisibility(): void;
}

interface HitPop {
    node: Node;
    sprite: Sprite;
    opacity: UIOpacity;
    color: Color;
    elapsed: number;
    duration: number;
    startX: number;
    startY: number;
    travel: number;
}

interface Splinter {
    active: boolean;
    x: number;
    y: number;
    vx: number;
    vy: number;
    rot: number;
    vr: number;
    w: number;
    h: number;
    age: number;
    life: number;
    gravity: number;
    color: Color;
}

interface SwayState {
    elapsed: number;
    baseY: number;
    basePosition: Vec3;
    baseRotation: Quat;
    bottomOffset: Vec3;
}

const _uv = new Vec2();
const _start = new Vec2();
const _uiPoint = new Vec3();
const _uiQuad = [new Vec2(), new Vec2(), new Vec2(), new Vec2()];
const _swayBaseOffset = new Vec3();
const _swayCurrentOffset = new Vec3();
const _swayPosition = new Vec3();

function restoreSway(person: PersonRuntime, state: SwayState): void {
    person.node.setPosition(state.basePosition);
    person.node.setRotation(state.baseRotation);
}

function applySway(person: PersonRuntime, state: SwayState, tilt: number): void {
    person.node.setRotationFromEuler(tilt, state.baseY, 0);

    // Rotate around the bottom edge instead of the sprite's center. The
    // bottomOffset already includes the node scale, so only rotation is needed.
    Vec3.transformQuat(_swayBaseOffset, state.bottomOffset, state.baseRotation);
    Vec3.transformQuat(_swayCurrentOffset, state.bottomOffset, person.node.rotation);
    _swayPosition.set(
        state.basePosition.x + _swayBaseOffset.x - _swayCurrentOffset.x,
        state.basePosition.y + _swayBaseOffset.y - _swayCurrentOffset.y,
        state.basePosition.z + _swayBaseOffset.z - _swayCurrentOffset.z,
    );
    person.node.setPosition(_swayPosition);
}

// White target circles of the wooden-target doll: hit detection, rising "HIT!"
// text, wood splinters, break/restore, and the gentle tap wobble.
export class HitEffectController {
    private frame: SpriteFrame | null = null;
    private readonly pops: HitPop[] = [];
    private readonly splinters: Splinter[] = [];
    private splinterNode: Node | null = null;
    private splinterGraphics: Graphics | null = null;
    private readonly brokenUntil = new Map<PersonRuntime, number>();
    private readonly swayState = new Map<PersonRuntime, SwayState>();

    constructor(private readonly host: HitEffectHost) {
        // Fixed particle pool: no node creation or per-frame allocations.
        for (let i = 0; i < HIT_SPLINTER_COUNT; i++) {
            this.splinters.push({
                active: false,
                x: 0, y: 0, vx: 0, vy: 0,
                rot: 0, vr: 0, w: 0, h: 0,
                age: 0, life: 0, gravity: 0,
                color: new Color(255, 255, 255, 255),
            });
        }
    }

    load(): void {
        resources.load('hit/spriteFrame', SpriteFrame, (err, sf) => {
            if (err || !sf) {
                console.warn('[ToyScene] failed to load hit sprite', err);
                return;
            }
            this.frame = sf;
        });
    }

    update(dt: number): void {
        this.updatePops(dt);
        this.updateSplinters(dt);
        this.updateBroken(dt);
        this.updateSway(dt);
    }

    // Returns 'hit' when a white circle was struck, 'miss' when the target doll
    // was clicked outside the circles, and 'none' for any other person.
    tryHit(
        person: PersonRuntime,
        screen: math.Vec2,
        camera: Camera | null,
        pick: PickGeometry,
    ): HitResult {
        const front = person.data ? person.data.front : undefined;
        const targets = front ? HIT_TARGETS[front] : undefined;
        if (!targets || person.showingBack || person.broken) return 'none';
        if (!pick.projectSpriteQuadOf(camera, person.node, person.sprite)) return 'miss';

        const sf = person.sprite ? person.sprite.spriteFrame : null;
        if (!sf) return 'miss';
        if (!pick.screenToSpriteUv(screen.x, screen.y, _uv)) return 'miss';

        // Convert UV to raw texture pixels, where the target circles are defined.
        const texelX = sf.rect.x + _uv.x * sf.rect.width;
        const texelY = sf.rect.y + _uv.y * sf.rect.height;
        let hit = null;
        for (const circle of targets) {
            if (Math.hypot(texelX - circle.x, texelY - circle.y) <= circle.r) {
                hit = circle;
                break;
            }
        }
        if (!hit) return 'miss';

        // Spawn effects at the circle's center, even for taps near its edge.
        pick.spriteUvToScreen(
            (hit.x - sf.rect.x) / sf.rect.width,
            (hit.y - sf.rect.y) / sf.rect.height,
            _start,
        );
        this.toCanvasUi(_start.x, _start.y, _start);
        const q = pick.screenQuad;
        for (let i = 0; i < 4; i++) this.toCanvasUi(q[i].x, q[i].y, _uiQuad[i]);
        const personUiHeight = Math.hypot(
            _uiQuad[3].x - _uiQuad[0].x,
            _uiQuad[3].y - _uiQuad[0].y,
        );

        this.spawnPop(_start.x, _start.y, personUiHeight);
        this.spawnSplinters();
        this.breakPerson(person);
        return 'hit';
    }

    // Slight forward/back wobble when the doll is tapped outside the circles.
    sway(person: PersonRuntime): void {
        if (person.broken) return;
        const state = this.swayState.get(person);
        if (state) {
            state.elapsed = 0;
        } else {
            const frame = person.sprite ? person.sprite.spriteFrame : null;
            this.swayState.set(person, {
                elapsed: 0,
                baseY: person.node.eulerAngles.y,
                basePosition: person.node.getPosition(new Vec3()),
                baseRotation: person.node.getRotation(new Quat()),
                bottomOffset: new Vec3(
                    0,
                    -(frame ? frame.pivot.y : 0.5) * personHeight(person),
                    0,
                ),
            });
        }
    }

    private breakPerson(person: PersonRuntime): void {
        person.broken = true;
        this.brokenUntil.set(person, HIT_BREAK_RESTORE_TIME * (0.92 + Math.random() * 0.16));
        const sway = this.swayState.get(person);
        if (sway) {
            restoreSway(person, sway);
            this.swayState.delete(person);
        }
        this.host.applyVisibility();
    }

    private updateBroken(dt: number): void {
        if (this.brokenUntil.size === 0) return;
        let changed = false;
        for (const [person, remaining] of this.brokenUntil) {
            const next = remaining - dt;
            if (next > 0) {
                this.brokenUntil.set(person, next);
            } else {
                person.broken = false;
                this.brokenUntil.delete(person);
                changed = true;
            }
        }
        if (changed) this.host.applyVisibility();
    }

    private updateSway(dt: number): void {
        if (this.swayState.size === 0) return;
        for (const [person, state] of this.swayState) {
            state.elapsed += dt;
            if (state.elapsed >= HIT_SWAY_DURATION) {
                restoreSway(person, state);
                this.swayState.delete(person);
                continue;
            }
            const tilt = HIT_SWAY_AMPLITUDE
                * Math.exp(-HIT_SWAY_DECAY * state.elapsed)
                * Math.sin(HIT_SWAY_OMEGA * state.elapsed);
            applySway(person, state, tilt);
        }
    }

    private spawnPop(startX: number, startY: number, personHeight: number): void {
        if (!this.frame) return;
        const canvas = director.getScene()?.getChildByName('Canvas');
        if (!canvas) return;

        const visible = view.getVisibleSize();
        const aspect = this.frame.rect.width / Math.max(1, this.frame.rect.height);
        const height = Math.max(
            HIT_POP_MIN_HEIGHT,
            Math.min(
                HIT_POP_MAX_HEIGHT,
                personHeight * HIT_POP_HEIGHT_RATIO,
                visible.height * 0.14,
            ),
        );
        const width = height * aspect;
        const travel = Math.max(
            HIT_POP_MIN_TRAVEL,
            Math.min(personHeight * HIT_POP_TRAVEL_RATIO, visible.height * 0.4),
        );

        const node = new Node('HitPop');
        node.layer = Layers.Enum.UI_2D;
        node.parent = canvas;
        node.addComponent(UITransform).setContentSize(width, height);
        const sprite = node.addComponent(Sprite);
        sprite.sizeMode = Sprite.SizeMode.CUSTOM;
        sprite.spriteFrame = this.frame;
        const color = new Color(
            HIT_POP_COLOR_START[0], HIT_POP_COLOR_START[1], HIT_POP_COLOR_START[2], 255,
        );
        sprite.color = color;
        const opacity = node.addComponent(UIOpacity);
        node.setPosition(startX, startY, 0);
        node.setScale(0.6, 0.6, 1);

        this.pops.push({
            node,
            sprite,
            opacity,
            color,
            elapsed: 0,
            duration: HIT_POP_DURATION * (0.92 + Math.random() * 0.16),
            startX,
            startY,
            travel,
        });
    }

    private updatePops(dt: number): void {
        for (let i = this.pops.length - 1; i >= 0; i--) {
            const pop = this.pops[i];
            pop.elapsed += dt;
            const t = Math.min(1, pop.elapsed / pop.duration);
            // Straight up, gently slowing, while scaling down slightly as if
            // drifting back away from the camera.
            const rise = t * (1 - 0.18 * t);
            pop.node.setPosition(pop.startX, pop.startY + pop.travel * rise, 0);
            const scale = t < 0.08
                ? 0.6 + 0.48 * (t / 0.08)
                : 1.08 - (1.08 - HIT_POP_END_SCALE) * ((t - 0.08) / 0.92);
            pop.node.setScale(scale, scale, 1);

            const k = Math.max(0, Math.min(1, (t - 0.12) / 0.68));
            pop.color.set(
                Math.round(HIT_POP_COLOR_START[0]
                    + (HIT_POP_COLOR_END[0] - HIT_POP_COLOR_START[0]) * k),
                Math.round(HIT_POP_COLOR_START[1]
                    + (HIT_POP_COLOR_END[1] - HIT_POP_COLOR_START[1]) * k),
                Math.round(HIT_POP_COLOR_START[2]
                    + (HIT_POP_COLOR_END[2] - HIT_POP_COLOR_START[2]) * k),
                255,
            );
            pop.sprite.color = pop.color;

            const fade = t < HIT_POP_FADE_START
                ? 1
                : Math.max(0, 1 - (t - HIT_POP_FADE_START) / (1 - HIT_POP_FADE_START));
            pop.opacity.opacity = Math.round(255 * fade);
            if (t >= 1) {
                pop.node.destroy();
                this.pops.splice(i, 1);
            }
        }
    }

    // One Graphics node and a fixed particle pool: all splinters render in a
    // single batch with zero node allocations per hit.
    private spawnSplinters(): void {
        const canvas = director.getScene()?.getChildByName('Canvas');
        if (!canvas) return;
        if (!this.splinterNode) {
            const node = new Node('HitSplinters');
            node.layer = Layers.Enum.UI_2D;
            node.parent = canvas;
            node.addComponent(UITransform);
            this.splinterGraphics = node.addComponent(Graphics);
            this.splinterNode = node;
        }
        const node = this.splinterNode;
        node.active = true;
        node.setSiblingIndex(canvas.children.length - 1);

        const q0 = _uiQuad[0], q1 = _uiQuad[1], q2 = _uiQuad[2], q3 = _uiQuad[3];
        const cx = (q0.x + q1.x + q2.x + q3.x) * 0.25;
        const cy = (q0.y + q1.y + q2.y + q3.y) * 0.25;
        for (const s of this.splinters) {
            const u = Math.random();
            const v = Math.random();
            const bx = q0.x + (q1.x - q0.x) * u;
            const by = q0.y + (q1.y - q0.y) * u;
            const tx = q3.x + (q2.x - q3.x) * u;
            const ty = q3.y + (q2.y - q3.y) * u;
            s.x = bx + (tx - bx) * v;
            s.y = by + (ty - by) * v;

            let dx = s.x - cx;
            let dy = s.y - cy + 4;
            const len = Math.hypot(dx, dy) || 1;
            dx /= len;
            dy /= len;
            const spread = (Math.random() - 0.5) * 1.2;
            const cos = Math.cos(spread);
            const sin = Math.sin(spread);
            const vx = dx * cos - dy * sin;
            const vy = dx * sin + dy * cos;
            const speed = 160 + Math.random() * 320;
            s.vx = vx * speed;
            s.vy = vy * speed + 110 + Math.random() * 140;
            s.rot = Math.random() * Math.PI * 2;
            s.vr = (Math.random() * 2 - 1) * 11;
            s.w = 7 + Math.random() * 9;
            s.h = 3 + Math.random() * 4;
            s.age = 0;
            s.life = 0.65 + Math.random() * 0.5;
            s.gravity = 820 + Math.random() * 260;
            const [r, g, b] = HIT_SPLINTER_COLORS[
                Math.floor(Math.random() * HIT_SPLINTER_COLORS.length)
            ];
            s.color.set(r, g, b, 255);
            s.active = true;
        }
    }

    private updateSplinters(dt: number): void {
        const g = this.splinterGraphics;
        if (!g || !this.splinterNode || !this.splinterNode.active) return;
        g.clear();
        let anyActive = false;
        for (const s of this.splinters) {
            if (!s.active) continue;
            s.age += dt;
            if (s.age >= s.life) {
                s.active = false;
                continue;
            }
            s.vy -= s.gravity * dt;
            s.vx *= Math.max(0, 1 - 1.1 * dt);
            s.x += s.vx * dt;
            s.y += s.vy * dt;
            s.rot += s.vr * dt;

            const t = s.age / s.life;
            s.color.a = Math.round(255 * (t < 0.55 ? 1 : 1 - (t - 0.55) / 0.45));
            const cos = Math.cos(s.rot);
            const sin = Math.sin(s.rot);
            const hw = s.w * 0.5;
            const hh = s.h * 0.5;
            g.fillColor = s.color;
            g.moveTo(s.x - hw * cos + hh * sin, s.y - hw * sin - hh * cos);
            g.lineTo(s.x + hw * cos + hh * sin, s.y + hw * sin - hh * cos);
            g.lineTo(s.x + hw * cos - hh * sin, s.y + hw * sin + hh * cos);
            g.lineTo(s.x - hw * cos - hh * sin, s.y - hw * sin + hh * cos);
            g.close();
            g.fill();
            anyActive = true;
        }
        if (!anyActive) {
            g.clear();
            this.splinterNode.active = false;
        }
    }

    // worldToScreen returns physical screen pixels; Canvas children use
    // design-resolution UI units relative to the Canvas center.
    private toCanvasUi(x: number, y: number, out: Vec2): void {
        const visible = view.getVisibleSize();
        const pixel = view.getVisibleSizeInPixel();
        const scaleX = visible.width / Math.max(1, pixel.width);
        const scaleY = visible.height / Math.max(1, pixel.height);
        _uiPoint.set(x * scaleX, y * scaleY, 0);
        const canvas = director.getScene()?.getChildByName('Canvas');
        const canvasUi = canvas ? canvas.getComponent(UITransform) : null;
        if (canvasUi) canvasUi.convertToNodeSpaceAR(_uiPoint, _uiPoint);
        out.set(_uiPoint.x, _uiPoint.y);
    }
}

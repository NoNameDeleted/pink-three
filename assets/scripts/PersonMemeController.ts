import {
    Camera,
    Color,
    director,
    Font,
    Graphics,
    Label,
    Layers,
    Node,
    UITransform,
    Vec2,
    Vec3,
    view,
} from 'cc';
import { PickGeometry } from './PickGeometry';
import { PersonRuntime } from './ToySceneTypes';

const MEME_TEXT = 'WHO IS THAT';
const RED = new Color(238, 45, 38, 255);
const YELLOW = new Color(255, 216, 61, 255);
const BLACK = new Color(0, 0, 0, 255);

const _uiPoint = new Vec3();
const _boundsA = new Vec2();
const _boundsB = new Vec2();

export interface PersonMemeHost {
    getCamera(): Camera | null;
    getFocusedPerson(): PersonRuntime | null;
    getFont(): Font | null;
    getCard(): Node | null;
}

// Screen-space meme annotation for the Doom paper doll. The projection is
// refreshed every frame so the circle and arrow stay attached while the
// camera moves around the focused person.
export class PersonMemeController {
    private person: PersonRuntime | null = null;
    private root: Node | null = null;
    private graphics: Graphics | null = null;
    private labelNode: Node | null = null;
    private label: Label | null = null;
    private readonly pick = new PickGeometry();
    private readonly point = new Vec2();

    constructor(private readonly host: PersonMemeHost) {}

    show(person: PersonRuntime): void {
        this.person = person;
        if (!this.ensureNodes()) return;
        this.root!.active = true;
        this.draw();
    }

    hide(): void {
        this.person = null;
        if (this.root) this.root.active = false;
    }

    update(): void {
        const person = this.person;
        if (!person || !this.root) return;
        if (
            this.host.getFocusedPerson() !== person
            || !person.node.activeInHierarchy
        ) {
            this.hide();
            return;
        }
        this.root.active = true;
        this.draw();
    }

    private ensureNodes(): boolean {
        if (this.root) return true;
        const canvas = director.getScene()?.getChildByName('Canvas');
        if (!canvas) return false;

        const root = new Node('Person05Meme');
        root.layer = Layers.Enum.UI_2D;
        root.parent = canvas;
        root.addComponent(UITransform);
        const graphics = root.addComponent(Graphics);

        const labelNode = new Node('Caption');
        labelNode.layer = Layers.Enum.UI_2D;
        labelNode.parent = root;
        labelNode.addComponent(UITransform);
        const label = labelNode.addComponent(Label);
        label.string = MEME_TEXT;
        label.horizontalAlign = Label.HorizontalAlign.CENTER;
        label.verticalAlign = Label.VerticalAlign.CENTER;
        label.overflow = Label.Overflow.NONE;
        label.enableWrapText = false;
        label.isBold = true;
        label.fontSize = 64;
        label.lineHeight = 76;
        label.color = YELLOW;
        label.enableOutline = true;
        label.outlineColor = BLACK;
        label.outlineWidth = 4;

        const font = this.host.getFont();
        if (font) {
            label.useSystemFont = false;
            label.font = font;
        } else {
            label.useSystemFont = true;
            label.fontFamily = 'Arial';
        }

        this.root = root;
        this.graphics = graphics;
        this.labelNode = labelNode;
        this.label = label;
        root.setSiblingIndex(canvas.children.length - 1);
        return true;
    }

    private draw(): void {
        const person = this.person;
        const root = this.root;
        const graphics = this.graphics;
        const labelNode = this.labelNode;
        const label = this.label;
        if (!person || !root || !graphics || !labelNode || !label) return;

        if (!this.pick.projectSpriteQuadOf(this.host.getCamera(), person.node, person.sprite)) {
            root.active = false;
            return;
        }
        root.active = true;

        let minX = Infinity;
        let maxX = -Infinity;
        let minY = Infinity;
        let maxY = -Infinity;
        const screenQuad = this.pick.screenQuad;
        for (let i = 0; i < 4; i++) {
            this.toCanvasUi(screenQuad[i].x, screenQuad[i].y, this.point);
            minX = Math.min(minX, this.point.x);
            maxX = Math.max(maxX, this.point.x);
            minY = Math.min(minY, this.point.y);
            maxY = Math.max(maxY, this.point.y);
        }

        const pixel = view.getVisibleSizeInPixel();
        this.toCanvasUi(0, 0, _boundsA);
        this.toCanvasUi(pixel.width, pixel.height, _boundsB);
        const left = Math.min(_boundsA.x, _boundsB.x);
        const right = Math.max(_boundsA.x, _boundsB.x);
        const bottom = Math.min(_boundsA.y, _boundsB.y);
        const top = Math.max(_boundsA.y, _boundsB.y);
        const width = Math.max(1, right - left);
        const height = Math.max(1, top - bottom);
        const margin = Math.max(16, Math.min(width, height) * 0.025);

        const fontSize = Math.max(34, Math.min(92, height * 0.075));
        if (label.fontSize !== fontSize) {
            label.fontSize = fontSize;
            label.lineHeight = fontSize * 1.2;
            label.outlineWidth = Math.max(2, fontSize * 0.055);
        }
        const captionWidth = Math.max(1, Math.min(width - margin * 2, fontSize * 7.4));
        const captionHeight = fontSize * 1.35;
        const labelUi = labelNode.getComponent(UITransform);
        if (labelUi && (labelUi.width !== captionWidth || labelUi.height !== captionHeight)) {
            labelUi.setContentSize(captionWidth, captionHeight);
        }

        // Keep the caption above the author card when both are visible.
        let captionY = bottom + captionHeight * 0.5 + margin + height * 0.035;
        const card = this.host.getCard();
        if (card && card.active) {
            const cardUi = card.getComponent(UITransform);
            if (cardUi) {
                const cardTop = card.position.y
                    + cardUi.height * Math.abs(card.scale.y) * 0.5;
                captionY = Math.max(captionY, cardTop + captionHeight * 0.5 + margin);
            }
        }
        captionY = Math.min(captionY, top - captionHeight * 0.5 - margin);
        const captionX = left + margin + captionWidth * 0.5;
        labelNode.setPosition(captionX, captionY, 0);

        const personWidth = Math.max(1, maxX - minX);
        const personHeight = Math.max(1, maxY - minY);
        const lineWidth = Math.max(5, Math.min(14, height * 0.012));
        const circleX = (minX + maxX) * 0.5;
        // The meme circles the head and shoulders rather than the whole body.
        const circleY = maxY - personHeight * 0.22;
        const circleRX = Math.max(personWidth * 0.72, personHeight * 0.18, 32) + lineWidth;
        const circleRY = Math.max(personHeight * 0.27, circleRX * 0.65, 32) + lineWidth;
        const circleRadius = Math.max(circleRX, circleRY) / 1.5;

        graphics.clear();
        graphics.strokeColor = RED;
        graphics.lineWidth = lineWidth;
        graphics.circle(circleX, circleY, circleRadius);
        graphics.stroke();

        const targetX = circleX - circleRadius * 0.72;
        const targetY = circleY - circleRadius * 0.42;
        const startX = captionX;
        const startY = captionY + captionHeight * 0.5;
        const angle = Math.atan2(targetY - startY, targetX - startX);
        const head = lineWidth * 3.4;
        graphics.lineWidth = lineWidth * 1.15;
        graphics.moveTo(startX, startY);
        graphics.lineTo(targetX, targetY);
        graphics.moveTo(targetX, targetY);
        graphics.lineTo(
            targetX - head * Math.cos(angle - 0.48),
            targetY - head * Math.sin(angle - 0.48),
        );
        graphics.moveTo(targetX, targetY);
        graphics.lineTo(
            targetX - head * Math.cos(angle + 0.48),
            targetY - head * Math.sin(angle + 0.48),
        );
        graphics.stroke();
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

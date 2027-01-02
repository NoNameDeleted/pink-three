import {
    BlockInputEvents,
    Button,
    Color,
    director,
    Label,
    Layers,
    math,
    Node,
    resources,
    Sprite,
    SpriteFrame,
    UITransform,
    Vec3,
    view,
} from 'cc';
import {
    TOGGLE_BAR_HEIGHT_RATIO,
    TOGGLE_BAR_MARGIN,
    TUTOR_BUTTON_GAP,
    TUTOR_BUTTON_SIZE,
    TUTOR_PANEL_CLOSE_TIME,
    TUTOR_PANEL_FONT_SIZE,
    TUTOR_PANEL_LINE_HEIGHT,
    TUTOR_PANEL_MAX_HEIGHT_RATIO,
    TUTOR_PANEL_OPEN_TIME,
    TUTOR_PANEL_PADDING_RIGHT,
    TUTOR_PANEL_PADDING_Y,
    TUTOR_PANEL_SCREEN_MARGIN,
    TUTOR_PANEL_FRAME_PX,
    TUTOR_PANEL_FRAME_RATIO,
    TUTOR_PANEL_SLICE_SCALE,
    TUTOR_PANEL_TEXT_GAP,
    TUTOR_PANEL_COVER_FONT_RATIO,
    TUTOR_PANEL_LINE_HEIGHT_RATIO,
    TUTOR_PANEL_PADDING_RIGHT_RATIO,
    TUTOR_PANEL_PADDING_Y_RATIO,
    TUTOR_PANEL_SIDE_FONT_RATIO,
    TUTOR_PANEL_TEXT_GAP_RATIO,
    TUTOR_ICON_Y_SHIFT,
    TUTOR_PANEL_MAX_WIDTH,
    TUTOR_TEXT,
} from './ToySceneConstants';

// "?" button that sits right of the sound toggle and shows/hides a short
// Russian how-to panel. The button is parented to the SoundBar so it inherits
// its widget margins and scale. The panel is anchored by its top-left corner
// right at the button's corner and unfolds out of it with a scale animation,
// so the button reads as part of the window.
export class TutorController {
    private readonly soundBar: Node | null;
    private toggleNode: Node | null = null;
    private toggleButton: Button | null = null;
    private toggleBg: Sprite | null = null;
    private panel: Node | null = null;
    private panelBg: Node | null = null;
    private panelLabelNode: Node | null = null;
    private panelLabel: Label | null = null;
    private panelOpen = false;
    private framesRequested = false;

    // Open/close animation: 0 = collapsed into the button, 1 = fully shown.
    private anim = 0;
    private animTarget = 0;
    private animating = false;
    // Scale that fits the panel into the screen, computed in layoutPanel().
    private panelScale = 1;

    private readonly onSubmit = (): void => this.toggle();

    constructor() {
        const canvas = director.getScene()?.getChildByName('Canvas');
        const bar = canvas ? canvas.getChildByName('SoundBar') : null;
        if (!bar) console.warn('[ToyScene] SoundBar not found for the tutor button');
        this.soundBar = bar;
    }

    bind(): void {
        const canvas = director.getScene()?.getChildByName('Canvas');
        if (!canvas) return;
        this.createToggle();
        this.createPanel(canvas);
        this.applyButtonState();
    }

    getUiNodes(): Array<Node | null> {
        return [this.toggleNode, this.panel];
    }

    isPanelOpen(): boolean {
        return this.panelOpen;
    }

    // Any tap that is not on the "?" button closes the window. Returns true
    // when the tap was spent on closing it, so the scene does not also pick
    // or hand the tap to the buttons underneath.
    handlePointerDown(screen: math.Vec2): boolean {
        if (!this.panelOpen) return false;
        const toggle = this.toggleNode;
        if (toggle && toggle.active) {
            const ui = toggle.getComponent(UITransform);
            if (ui && ui.hitTest(new math.Vec2(screen.x, screen.y))) return false;
        }
        this.setOpen(false);
        return true;
    }

    enable(): void {
        if (this.toggleButton) {
            this.toggleButton.node.on(Button.EventType.CLICK, this.onSubmit, this);
        }
        view.on('canvas-resize', this.layout, this);
        view.on('design-resolution-changed', this.layout, this);
    }

    disable(): void {
        if (this.toggleButton) {
            this.toggleButton.node.off(Button.EventType.CLICK, this.onSubmit, this);
        }
        view.off('canvas-resize', this.layout, this);
        view.off('design-resolution-changed', this.layout, this);
    }

    // Called once the pixel font is applied: the label wrapping (and with it
    // the panel height) depends on the real font metrics.
    refresh(): void {
        this.layout();
    }

    layout(): void {
        this.layoutPanel();
    }

    update(dt: number): void {
        if (!this.animating) return;
        const duration = this.animTarget > this.anim ? TUTOR_PANEL_OPEN_TIME : TUTOR_PANEL_CLOSE_TIME;
        const step = duration > 0 ? dt / duration : 1;
        if (this.anim < this.animTarget) {
            this.anim = Math.min(this.animTarget, this.anim + step);
        } else {
            this.anim = Math.max(this.animTarget, this.anim - step);
        }
        this.applyAnimScale();
        this.layoutToggleForAnim();
        if (this.anim === this.animTarget) {
            this.animating = false;
            if (this.anim === 0 && this.panel) this.panel.active = false;
            // Puts the "?" button back next to the sound toggle on landscape.
            this.layoutPanel();
        }
    }

    private createToggle(): void {
        const parent = this.soundBar;
        if (!parent) return;

        const node = new Node('TutorToggle');
        node.layer = Layers.Enum.UI_2D;
        node.parent = parent;
        node.setPosition(TUTOR_BUTTON_SIZE + TUTOR_BUTTON_GAP, 0, 0);
        const ui = node.addComponent(UITransform);
        ui.setContentSize(TUTOR_BUTTON_SIZE, TUTOR_BUTTON_SIZE);

        const bgNode = new Node('Bg');
        bgNode.layer = Layers.Enum.UI_2D;
        bgNode.parent = node;
        bgNode.setScale(TUTOR_PANEL_SLICE_SCALE, TUTOR_PANEL_SLICE_SCALE, 1);
        bgNode.addComponent(UITransform).setContentSize(
            TUTOR_BUTTON_SIZE / TUTOR_PANEL_SLICE_SCALE,
            TUTOR_BUTTON_SIZE / TUTOR_PANEL_SLICE_SCALE,
        );
        const bg = bgNode.addComponent(Sprite);
        bg.sizeMode = Sprite.SizeMode.CUSTOM;

        const iconNode = new Node('Icon');
        iconNode.layer = Layers.Enum.UI_2D;
        iconNode.parent = node;
        iconNode.addComponent(UITransform).setContentSize(TUTOR_BUTTON_SIZE, TUTOR_BUTTON_SIZE);
        const icon = iconNode.addComponent(Label);
        icon.string = '?';
        icon.fontSize = 104;
        icon.lineHeight = 104;
        // The pixel font's "?" sits low in its line box; lift it so the glyph
        // itself is centred in the button.
        iconNode.setPosition(0, TUTOR_ICON_Y_SHIFT * icon.fontSize, 0);
        icon.isBold = true;
        icon.horizontalAlign = Label.HorizontalAlign.CENTER;
        icon.verticalAlign = Label.VerticalAlign.CENTER;
        icon.overflow = Label.Overflow.NONE;
        icon.color = new Color(255, 244, 210, 255);

        const button = node.addComponent(Button);
        button.transition = Button.Transition.SPRITE;
        button.target = bgNode;
        button.zoomScale = 0.92;

        this.toggleNode = node;
        this.toggleButton = button;
        this.toggleBg = bg;

        this.loadButtonFrames();
    }

    // Button frames come from the resources bundle; until they arrive the
    // button is clickable but invisible for a moment.
    private loadButtonFrames(): void {
        if (this.framesRequested) return;
        this.framesRequested = true;
        const load = (name: string, apply: (sf: SpriteFrame) => void): void => {
            resources.load(`buttons/${name}/spriteFrame`, SpriteFrame, (err, sf) => {
                if (err || !sf) {
                    console.warn(`[ToyScene] failed to load buttons/${name}`, err);
                    return;
                }
                if (!this.toggleButton) return;
                apply(sf);
                if (this.toggleBg && !this.toggleBg.spriteFrame) this.toggleBg.spriteFrame = sf;
            });
        };
        load('button_square_normal', (sf) => { if (this.toggleButton) this.toggleButton.normalSprite = sf; });
        load('button_square_hover', (sf) => { if (this.toggleButton) this.toggleButton.hoverSprite = sf; });
        load('button_square_pressed', (sf) => { if (this.toggleButton) this.toggleButton.pressedSprite = sf; });
    }

    private createPanel(canvas: Node): void {
        const panel = new Node('TutorPanel');
        panel.layer = Layers.Enum.UI_2D;
        panel.parent = canvas;
        // Behind the top button bars, so the "?" button stays visible on top
        // of the window's corner.
        panel.setSiblingIndex(0);
        // While the window covers the other buttons on portrait screens, taps on
        // it must not reach them.
        panel.addComponent(BlockInputEvents);
        const panelUi = panel.addComponent(UITransform);
        panelUi.setContentSize(TUTOR_PANEL_MAX_WIDTH, 200);
        // The top-left corner is the pivot, so scaling the panel unfolds it
        // out of the "?" button.
        panelUi.setAnchorPoint(0, 1);

        const bgNode = new Node('Bg');
        bgNode.layer = Layers.Enum.UI_2D;
        bgNode.parent = panel;
        bgNode.setScale(TUTOR_PANEL_SLICE_SCALE, TUTOR_PANEL_SLICE_SCALE, 1);
        bgNode.addComponent(UITransform).setContentSize(
            TUTOR_PANEL_MAX_WIDTH / TUTOR_PANEL_SLICE_SCALE,
            200 / TUTOR_PANEL_SLICE_SCALE,
        );
        const bg = bgNode.addComponent(Sprite);
        bg.type = Sprite.Type.SLICED;
        bg.sizeMode = Sprite.SizeMode.CUSTOM;
        bg.color = new Color(255, 255, 255, 255);

        const labelNode = new Node('Label');
        labelNode.layer = Layers.Enum.UI_2D;
        labelNode.parent = panel;
        const labelUi = labelNode.addComponent(UITransform);
        labelUi.setContentSize(TUTOR_PANEL_MAX_WIDTH, 100);
        const label = labelNode.addComponent(Label);
        label.string = TUTOR_TEXT;
        label.fontSize = TUTOR_PANEL_FONT_SIZE;
        label.lineHeight = TUTOR_PANEL_LINE_HEIGHT;
        label.isBold = true;
        label.horizontalAlign = Label.HorizontalAlign.LEFT;
        label.verticalAlign = Label.VerticalAlign.CENTER;
        label.overflow = Label.Overflow.RESIZE_HEIGHT;
        label.enableWrapText = true;
        label.color = new Color(60, 42, 30, 255);

        this.panel = panel;
        this.panelBg = bgNode;
        this.panelLabelNode = labelNode;
        this.panelLabel = label;

        resources.load('panels/dialogue_box_96x36/spriteFrame', SpriteFrame, (err, sf) => {
            if (err || !sf) {
                console.warn('[ToyScene] failed to load panels/dialogue_box_96x36', err);
                return;
            }
            if (this.panelBg) {
                const sprite = this.panelBg.getComponent(Sprite);
                if (sprite) sprite.spriteFrame = sf;
            }
            this.layout();
        });

        panel.active = false;
        this.layoutPanel();
    }

    // Self rect of a node (children ignored) in the Canvas' local units.
    private canvasRect(
        node: Node,
        canvasUi: UITransform,
    ): { left: number; top: number; width: number; height: number } | null {
        const ui = node.getComponent(UITransform);
        if (!ui) return null;
        const ap = ui.anchorPoint;
        const bottomLeftWorld = new Vec3();
        const topRightWorld = new Vec3();
        Vec3.transformMat4(
            bottomLeftWorld,
            new Vec3(-ui.width * ap.x, -ui.height * ap.y, 0),
            node.worldMatrix,
        );
        Vec3.transformMat4(
            topRightWorld,
            new Vec3(ui.width * (1 - ap.x), ui.height * (1 - ap.y), 0),
            node.worldMatrix,
        );
        const bottomLeft = canvasUi.convertToNodeSpaceAR(bottomLeftWorld);
        const topRight = canvasUi.convertToNodeSpaceAR(topRightWorld);
        return {
            left: bottomLeft.x,
            top: topRight.y,
            width: Math.max(1, topRight.x - bottomLeft.x),
            height: Math.max(1, topRight.y - bottomLeft.y),
        };
    }

    // Portrait screens: the button joins the window, so it is parented to the
    // Canvas (to stay on top of the window) and takes the sound bar's scale.
    // Narrow screens: it goes back next to the sound toggle.
    private attachToggleToCanvas(on: boolean, scale: number): void {
        const node = this.toggleNode;
        if (!node) return;
        if (on) {
            const canvas = this.panel?.parent;
            if (!canvas) return;
            if (node.parent !== canvas) node.parent = canvas;
            node.setScale(scale, scale, 1);
        } else {
            if (!this.soundBar) return;
            if (node.parent !== this.soundBar) node.parent = this.soundBar;
            node.setPosition(TUTOR_BUTTON_SIZE + TUTOR_BUTTON_GAP, 0, 0);
            node.setScale(1, 1, 1);
        }
    }

    // Portrait screens: the window spans the whole width and covers the button
    // bars. Landscape screens keep it beside the buttons.
    private isCoverLayout(): boolean {
        const visible = view.getVisibleSize();
        return visible.height >= visible.width;
    }

    // True while the window is on screen (open or still collapsing).
    private isWindowLive(): boolean {
        return this.panelOpen || this.animating;
    }

    private layoutToggleForAnim(): void {
        if (!this.isCoverLayout() || !this.isWindowLive()) return;
        const panel = this.panel;
        const canvasUi = panel?.parent?.getComponent(UITransform);
        if (!panel || !canvasUi || !this.soundBar) return;
        const bar = this.canvasRect(this.soundBar, canvasUi);
        if (!bar) return;
        const ui = this.toggleNode?.getComponent(UITransform);
        if (ui) {
            const k = Math.max(0, Math.min(1, this.anim));
            const smooth = k * k * (3 - 2 * k);
            const gap = TUTOR_BUTTON_GAP * (bar.width / TUTOR_BUTTON_SIZE);
            const homeX = bar.left + bar.width + gap + bar.width / 2;
            const cornerX = bar.left + bar.width / 2;
            ui.node.setPosition(
                homeX + (cornerX - homeX) * smooth,
                bar.top - bar.height / 2,
                0,
            );
        }
    }

    private layoutPanel(): void {
        const panel = this.panel;
        const label = this.panelLabel;
        const labelNode = this.panelLabelNode;
        const bgNode = this.panelBg;
        if (!panel || !label || !labelNode || !bgNode) return;
        const canvas = panel.parent;
        const canvasUi = canvas?.getComponent(UITransform);
        if (!canvas || !canvasUi) return;

        const visible = view.getVisibleSize();
        const cover = this.isCoverLayout();
        const live = this.isWindowLive();

        // The window's top-left corner is the "?" button's corner: on landscape
        // screens that is the button next to the sound toggle, on portrait
        // screens the button slides into the top-left corner (over the sound
        // toggle) and the window spreads over the whole top of the screen.
        const bar = this.soundBar ? this.canvasRect(this.soundBar, canvasUi) : null;
        const barScale = bar ? bar.width / TUTOR_BUTTON_SIZE : 1;

        let cornerX = 0;
        let cornerY = 0;
        let buttonW = TUTOR_BUTTON_SIZE;
        let buttonH = TUTOR_BUTTON_SIZE;

        if (cover && bar && live) {
            this.attachToggleToCanvas(true, barScale);
            cornerX = bar.left;
            cornerY = bar.top;
            buttonW = bar.width;
            buttonH = bar.height;
            this.layoutToggleForAnim();
        } else {
            this.attachToggleToCanvas(false, 1);
            const toggle = this.toggleNode ? this.canvasRect(this.toggleNode, canvasUi) : null;
            if (toggle) {
                cornerX = toggle.left;
                cornerY = toggle.top;
                buttonW = toggle.width;
                buttonH = toggle.height;
            }
        }

        // Right edge the panel may reach. On landscape screens it stops before
        // the mode switch in the top-right corner; on portrait screens it runs
        // to the screen margin, covering both button bars.
        let rightLimit = visible.width / 2 - TUTOR_PANEL_SCREEN_MARGIN;
        if (!cover) {
            const bar = canvas.getChildByName('VisibilityBar');
            const barUi = bar ? bar.getComponent(UITransform) : null;
            if (barUi) {
                const box = barUi.getBoundingBoxToWorld();
                const left = canvasUi.convertToNodeSpaceAR(new Vec3(box.x, box.y, 0));
                rightLimit = Math.min(rightLimit, left.x - TUTOR_PANEL_SCREEN_MARGIN);
            }
        }
        const availableWidth = Math.max(
            buttonW + TUTOR_PANEL_TEXT_GAP + TUTOR_PANEL_PADDING_RIGHT + 200,
            rightLimit - cornerX,
        );

        const panelWidth = cover
            ? availableWidth
            : Math.min(TUTOR_PANEL_MAX_WIDTH, availableWidth);

        // The type is sized from the screen height (portrait screens are tall
        // and the design size would be tiny; landscape screens are short and it
        // would be huge), with the spacing relative to the font. The size
        // starts big and is reduced until the window fits the screen height.
        const labelUi = labelNode.getComponent(UITransform);
        const maxPanelHeight = visible.height * TUTOR_PANEL_MAX_HEIGHT_RATIO;
        let font = Math.max(8, Math.round(
            visible.height * (cover && live ? TUTOR_PANEL_COVER_FONT_RATIO : TUTOR_PANEL_SIDE_FONT_RATIO),
        ));
        let gap = 0;
        let padY = 0;
        let padRight = 0;
        let textWidth = 0;
        let textHeight = 0;
        let panelHeight = 0;
        for (let pass = 0; pass < 4; pass++) {
            gap = font * TUTOR_PANEL_TEXT_GAP_RATIO;
            padY = font * TUTOR_PANEL_PADDING_Y_RATIO;
            padRight = font * TUTOR_PANEL_PADDING_RIGHT_RATIO;
            label.fontSize = font;
            label.lineHeight = font * TUTOR_PANEL_LINE_HEIGHT_RATIO;
            textWidth = panelWidth - buttonW - gap - padRight;
            if (labelUi) labelUi.setContentSize(textWidth, 100);
            // Re-measure the wrapped text so the frame always hugs the content.
            label.updateRenderData(true);
            textHeight = Math.max(
                label.lineHeight,
                labelUi ? labelUi.height : label.lineHeight,
            );
            panelHeight = Math.max(buttonH + padY, textHeight + padY * 2);
            // Too tall for the screen: shrink the type and try again.
            if (!live || panelHeight <= maxPanelHeight || font <= 8) break;
            font = Math.max(8, Math.floor(font * (maxPanelHeight / panelHeight) * 0.98));
        }

        const panelUi = panel.getComponent(UITransform);
        if (panelUi) panelUi.setContentSize(panelWidth, panelHeight);
        // The 9-slice frame keeps its border at 4 texture px, so the node's
        // scale sets how thick the frame looks. It follows the screen height
        // like the rest of the UI (the button bars do the same), otherwise the
        // frame is thin on tall screens and thick on short ones.
        const frameScale = Math.max(
            0.5,
            (visible.height * TUTOR_PANEL_FRAME_RATIO) / TUTOR_PANEL_FRAME_PX,
        );
        bgNode.setScale(frameScale, frameScale, 1);
        const bgUi = bgNode.getComponent(UITransform);
        if (bgUi) {
            bgUi.setContentSize(panelWidth / frameScale, panelHeight / frameScale);
        }
        bgNode.setPosition(panelWidth / 2, -panelHeight / 2, 0);

        // The text sits to the right of the button, which is part of the
        // window's top-left corner.
        const textLeft = buttonW + gap;
        const textTop = padY;
        labelNode.setPosition(
            textLeft + textWidth / 2,
            -(textTop + textHeight / 2),
            0,
        );

        // The width already fits the screen; the remaining limit is its height.
        const maxByHeight = maxPanelHeight / panelHeight;
        this.panelScale = Math.max(0.05, Math.min(1, maxByHeight));

        panel.setPosition(cornerX, cornerY, 0);

        // Portrait screens: the window covers the button bars, so it has to be
        // drawn above them, with the "?" button on top of the window.
        if (cover && live) {
            panel.setSiblingIndex(canvas.children.length - 1);
            if (this.toggleNode && this.toggleNode.parent === canvas) {
                this.toggleNode.setSiblingIndex(canvas.children.length - 1);
            }
        } else {
            panel.setSiblingIndex(0);
        }

        this.applyAnimScale();
    }

    // Scale the panel out of its top-left corner (= out of the button).
    private applyAnimScale(): void {
        if (!this.panel) return;
        const t = Math.max(0, Math.min(1, this.anim));
        let k: number;
        if (this.animTarget > 0) {
            // Ease-out with a slight overshoot.
            const c1 = 1.1;
            const c3 = c1 + 1;
            k = 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
        } else {
            // Ease-in when collapsing back into the button.
            k = t * t;
        }
        const s = this.panelScale * Math.max(k, 0.001);
        this.panel.setScale(s, s, 1);
    }

    private toggle(): void {
        this.setOpen(!this.panelOpen);
    }

    private setOpen(open: boolean): void {
        this.panelOpen = open;
        if (this.panelOpen && this.panel) {
            this.panel.active = true;
            this.layoutPanel();
            this.anim = 0;
        }
        this.animTarget = this.panelOpen ? 1 : 0;
        this.animating = true;
        this.applyButtonState();
    }

    private applyButtonState(): void {
        if (this.toggleBg) {
            this.toggleBg.color = this.panelOpen
                ? new Color(255, 232, 190, 255)
                : new Color(255, 255, 255, 255);
        }
    }
}

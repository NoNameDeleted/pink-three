import {
    EventMouse,
    EventTouch,
    game,
    Input,
    input,
    math,
    Node,
    sys,
    UITransform,
} from 'cc';
import { CameraFocusController } from './CameraFocusController';

export interface InputHost {
    cameraFocus: CameraFocusController;
    getUiNodes(): Array<Node | null>;
    pick(screen: math.Vec2): void;
    // Closes an open overlay window (the tutorial) if the tap is outside its
    // button; returns true when the tap was used for that.
    closeOverlayAt?(x: number, y: number): boolean;
}

export class InputController {
    private usingMouse = false;
    private dragging = false;
    private panning = false;
    private lastPointerX = 0;
    private lastPointerY = 0;
    private dragMoved = 0;
    private touchId: number | null = null;
    private touchGestureActive = false;
    private gesturePrevDistance = 0;
    private gesturePrevX = 0;
    private gesturePrevY = 0;
    private canvasEl: HTMLCanvasElement | null = null;
    private readonly suppressMenu = (e: Event): void => { e.preventDefault(); };
    // True while a pointer that started on the card is still down, so the 3D
    // camera does not orbit or pick a toy through the card.
    private uiPointer = false;

    constructor(private readonly host: InputHost) {}

    isDragging(): boolean {
        return this.dragging;
    }

    isPanning(): boolean {
        return this.panning;
    }

    enable(): void {
        // Cocos synthesizes touch events from mouse events on desktop, so we
        // must pick exactly one input channel: mouse on desktop, touch on
        // mobile. Otherwise a single click would be handled twice (and the
        // synthetic touch has no button info, so RMB panning was impossible).
        this.usingMouse = !sys.isMobile;

        if (this.usingMouse) {
            input.on(Input.EventType.MOUSE_DOWN, this.onMouseDown, this);
            input.on(Input.EventType.MOUSE_MOVE, this.onMouseMove, this);
            input.on(Input.EventType.MOUSE_UP, this.onMouseUp, this);
            input.on(Input.EventType.MOUSE_WHEEL, this.onWheel, this);

            this.canvasEl = (game && game.canvas)
                ? game.canvas
                : (typeof document !== 'undefined'
                    ? document.getElementById('GameCanvas') as HTMLCanvasElement : null);
            this.canvasEl?.addEventListener('contextmenu', this.suppressMenu);
        } else {
            input.on(Input.EventType.TOUCH_START, this.onTouchStart, this);
            input.on(Input.EventType.TOUCH_MOVE, this.onTouchMove, this);
            input.on(Input.EventType.TOUCH_END, this.onTouchEnd, this);
            input.on(Input.EventType.TOUCH_CANCEL, this.onTouchEnd, this);
        }
    }

    disable(): void {
        input.off(Input.EventType.MOUSE_DOWN, this.onMouseDown, this);
        input.off(Input.EventType.MOUSE_MOVE, this.onMouseMove, this);
        input.off(Input.EventType.MOUSE_UP, this.onMouseUp, this);
        input.off(Input.EventType.MOUSE_WHEEL, this.onWheel, this);
        input.off(Input.EventType.TOUCH_START, this.onTouchStart, this);
        input.off(Input.EventType.TOUCH_MOVE, this.onTouchMove, this);
        input.off(Input.EventType.TOUCH_END, this.onTouchEnd, this);
        input.off(Input.EventType.TOUCH_CANCEL, this.onTouchEnd, this);
        this.canvasEl?.removeEventListener('contextmenu', this.suppressMenu);
        this.canvasEl = null;
    }

    // Screen point over the author card or the mode switch? Used to keep taps
    // on UI from also orbiting the camera or picking something behind it.
    private pointerOverUI(x: number, y: number): boolean {
        const point = new math.Vec2(x, y);
        const nodes = this.host.getUiNodes();
        for (const node of nodes) {
            if (!node || !node.active) continue;
            const ui = node.getComponent(UITransform);
            if (ui && ui.hitTest(point)) return true;
        }
        return false;
    }

    // --- mouse input (desktop) ---------------------------------------------

    private setLastPointer(x: number, y: number): void {
        this.lastPointerX = x;
        this.lastPointerY = y;
    }

    private onMouseDown(e: EventMouse): void {
        const loc = e.getLocation();
        if (this.host.closeOverlayAt?.(loc.x, loc.y)) {
            this.uiPointer = true;
            this.dragging = false;
            this.panning = false;
            return;
        }
        if (this.pointerOverUI(loc.x, loc.y)) {
            this.uiPointer = true;
            this.dragging = false;
            this.panning = false;
            return;
        }
        const button = e.getButton();
        if (button === EventMouse.BUTTON_RIGHT || button === EventMouse.BUTTON_MIDDLE) {
            // Right / middle drag pans the view.
            this.panning = true;
            this.dragging = false;
            this.setLastPointer(loc.x, loc.y);
            return;
        }
        this.dragging = true;
        this.panning = false;
        this.dragMoved = 0;
        this.host.cameraFocus.resetSpinVelocity();
        this.setLastPointer(loc.x, loc.y);
    }

    private onMouseMove(e: EventMouse): void {
        if (this.uiPointer) return;
        const loc = e.getLocation();
        const dx = loc.x - this.lastPointerX;
        const dy = loc.y - this.lastPointerY;
        this.setLastPointer(loc.x, loc.y);

        if (this.panning) {
            this.host.cameraFocus.panBy(dx, dy);
            return;
        }

        if (!this.dragging) return;

        this.dragMoved += Math.abs(dx) + Math.abs(dy);

        this.host.cameraFocus.orbit(dx, dy);
    }

    private onMouseUp(e: EventMouse): void {
        if (this.uiPointer) {
            this.uiPointer = false;
            return;
        }
        if (this.panning) {
            this.panning = false;
            return;
        }
        const wasDrag = this.dragMoved > 8;
        this.dragging = false;
        if (!wasDrag) this.host.pick(e.getLocation());
    }

    private onWheel(e: EventMouse): void {
        // Cocos scrollY = -deltaY: scroll up (deltaY < 0) gives a positive
        // value and should zoom in, matching the three.js reference.
        const sy = e.getScrollY();
        const factor = sy > 0 ? 1 / 1.1 : 1.1;
        this.host.cameraFocus.zoomBy(factor);
    }

    // --- touch input (mobile) ----------------------------------------------

    private onTouchStart(e: EventTouch): void {
        const all = e.getAllTouches();
        if (all.length >= 2) {
            if (!this.touchGestureActive) this.beginTouchGesture(all);
            return;
        }
        const loc = e.getLocation();
        if (this.host.closeOverlayAt?.(loc.x, loc.y)) {
            this.uiPointer = true;
            this.dragging = false;
            this.touchId = null;
            return;
        }
        if (this.pointerOverUI(loc.x, loc.y)) {
            this.uiPointer = true;
            this.dragging = false;
            this.touchId = null;
            return;
        }
        this.dragging = true;
        this.dragMoved = 0;
        this.host.cameraFocus.resetSpinVelocity();
        this.touchId = e.getID();
        this.setLastPointer(loc.x, loc.y);
    }

    private onTouchMove(e: EventTouch): void {
        const all = e.getAllTouches();
        if (all.length >= 2) {
            if (!this.touchGestureActive) this.beginTouchGesture(all);
            else this.updateTouchGesture(all);
            return;
        }
        if (this.touchGestureActive) {
            this.finishTouchGesture(all);
            return;
        }
        if (this.uiPointer) return;
        if (!this.dragging) return;
        if (this.touchId !== null && e.getID() !== this.touchId) return;

        const loc = e.getLocation();
        const dx = loc.x - this.lastPointerX;
        const dy = loc.y - this.lastPointerY;
        this.setLastPointer(loc.x, loc.y);

        this.dragMoved += Math.abs(dx) + Math.abs(dy);

        this.host.cameraFocus.orbit(dx, dy);
    }

    private onTouchEnd(e: EventTouch): void {
        const remaining = e.getAllTouches();
        if (this.touchGestureActive) {
            if (remaining.length >= 2) {
                this.beginTouchGesture(remaining);
            } else {
                this.finishTouchGesture(remaining);
            }
            return;
        }
        if (this.uiPointer) {
            if (remaining.length === 0) this.uiPointer = false;
            return;
        }
        if (!this.dragging) return;
        if (this.touchId !== null && e.getID() !== this.touchId) return;
        this.touchId = null;
        const wasDrag = this.dragMoved > 8;
        this.dragging = false;
        if (!wasDrag) this.host.pick(e.getLocation());
    }

    private beginTouchGesture(touches: any[]): void {
        const a = touches[0].getLocation();
        const b = touches[1].getLocation();
        this.touchGestureActive = true;
        this.gesturePrevDistance = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
        this.gesturePrevX = (a.x + b.x) * 0.5;
        this.gesturePrevY = (a.y + b.y) * 0.5;
        this.dragging = false;
        this.panning = false;
        this.uiPointer = false;
        this.touchId = null;
        this.host.cameraFocus.resetSpinVelocity();
        this.dragMoved = 0;
    }

    private finishTouchGesture(remaining: any[]): void {
        this.touchGestureActive = false;
        if (remaining.length === 1) {
            const loc = remaining[0].getLocation();
            if (this.pointerOverUI(loc.x, loc.y)) {
                this.uiPointer = true;
                this.dragging = false;
                this.touchId = null;
                return;
            }
            this.dragging = true;
            this.dragMoved = 999;
            this.touchId = remaining[0].getID();
            this.setLastPointer(loc.x, loc.y);
            return;
        }
        this.dragging = false;
        this.touchId = null;
    }

    private updateTouchGesture(touches: any[]): void {
        const a = touches[0].getLocation();
        const b = touches[1].getLocation();
        const cx = (a.x + b.x) * 0.5;
        const cy = (a.y + b.y) * 0.5;
        const distance = Math.hypot(a.x - b.x, a.y - b.y);

        const dx = cx - this.gesturePrevX;
        const dy = cy - this.gesturePrevY;
        if (dx !== 0 || dy !== 0) this.host.cameraFocus.panBy(dx, dy);

        if (distance > 0 && this.gesturePrevDistance > 0) {
            const factor = this.gesturePrevDistance / distance;
            if (factor !== 1) this.host.cameraFocus.zoomBy(factor);
        }

        this.gesturePrevDistance = Math.max(1, distance);
        this.gesturePrevX = cx;
        this.gesturePrevY = cy;
    }
}

import {
    Button,
    Camera,
    Color,
    director,
    geometry,
    MeshRenderer,
    Node,
    Sprite,
    Vec3,
    view,
    UITransform,
    Widget,
} from 'cc';
import { ModelRuntime, PersonRuntime, ToyRuntime } from './ToySceneTypes';
import {
    FOCUS_OCCLUSION_HIDE_DELAY,
    FOCUS_OCCLUSION_SHOW_DELAY,
    PERSON_FOCUS_TREE_FRONT_DOT,
    TOGGLE_BAR_HEIGHT_RATIO,
    TOGGLE_BAR_MARGIN,
} from './ToySceneConstants';
import {
    fillQuadSamples,
    modelWorldBounds,
    segmentHitsQuad,
    shortestAngle,
    spriteQuadWorld,
} from './ToySceneMath';

export interface VisibilityHost {
    treeGroup: Node | null;
    toys: ToyRuntime[];
    models: ModelRuntime[];
    people: PersonRuntime[];
    getCamera(): Camera | null;
    getFocusPoint(): Vec3 | null;
    getFocusedToy(): ToyRuntime | null;
    getFocusedModel(): ModelRuntime | null;
    getFocusedPerson(): PersonRuntime | null;
    clearFocus(): void;
    hideCard(): void;
}

export class VisibilityController {
    private visibilityBar: Node | null = null;
    private treeToggleButton: Button | null = null;
    private peopleToggleButton: Button | null = null;
    private treeToggleBg: Sprite | null = null;
    private peopleToggleBg: Sprite | null = null;
    private treeToggleIcon: Sprite | null = null;
    private peopleToggleIcon: Sprite | null = null;

    private treeVisible = true;
    private peopleVisible = true;
    // Tree button state to restore after a person close-up auto-hides it.
    private treeVisibleBeforePersonFocus: boolean | null = null;
    // Tree visibility to restore once the camera has pulled back out.
    private pendingTreeRestore: boolean | null = null;

    // Root nodes that make up the tree. Toys and hanging 3D ornaments are
    // hidden together with it.
    private treeParts: Node[] = [];
    // Tree and trunk meshes used to occlude toys hidden behind the foliage.
    private occluders: Array<NonNullable<MeshRenderer['model']>> = [];

    private readonly occTargetQuad = [new Vec3(), new Vec3(), new Vec3(), new Vec3()];
    private readonly occPersonQuad = [new Vec3(), new Vec3(), new Vec3(), new Vec3()];
    private readonly occSamples = Array.from({ length: 9 }, () => new Vec3());
    private readonly occCameraPos = new Vec3();
    private readonly occModelMin = new Vec3();
    private readonly occModelMax = new Vec3();
    private readonly occPersonPos = new Vec3();
    // Time each person has continuously disagreed with its current hidden
    // state, for the occlusion hysteresis.
    private readonly occlusionTimers = new Map<PersonRuntime, number>();

    constructor(private readonly host: VisibilityHost) {}

    isTreeVisible(): boolean {
        return this.treeVisible;
    }

    isPeopleVisible(): boolean {
        return this.peopleVisible;
    }

    getBar(): Node | null {
        return this.visibilityBar;
    }

    getTreeVisibleBeforePersonFocus(): boolean | null {
        return this.treeVisibleBeforePersonFocus;
    }

    setTreeVisibleBeforePersonFocus(value: boolean | null): void {
        this.treeVisibleBeforePersonFocus = value;
    }

    consumeTreeVisibleBeforePersonFocus(): boolean | null {
        const value = this.treeVisibleBeforePersonFocus;
        this.treeVisibleBeforePersonFocus = null;
        return value;
    }

    setPendingTreeRestore(value: boolean | null): void {
        this.pendingTreeRestore = value;
    }

    restoreTreeAfterPersonFocus(): void {
        if (this.pendingTreeRestore !== null) {
            this.treeVisible = this.pendingTreeRestore;
            this.pendingTreeRestore = null;
        }
        if (this.treeVisibleBeforePersonFocus === null) return;
        this.treeVisible = this.treeVisibleBeforePersonFocus;
        this.treeVisibleBeforePersonFocus = null;
    }

    // A front close-up looks at the face from between the figure and the tree,
    // so the tree would block it. From behind the figure the tree is behind
    // the subject and can remain visible. Returns true when visibility changed.
    updatePersonFocusTreeVisibility(azimuth: number, person: PersonRuntime): boolean {
        const prev = this.treeVisible;
        if (this.treeVisibleBeforePersonFocus === false) {
            this.treeVisible = false;
        } else {
            const frontDot = Math.cos(shortestAngle(azimuth - person.faceAngle));
            if (frontDot > PERSON_FOCUS_TREE_FRONT_DOT) this.treeVisible = false;
            else if (frontDot < -PERSON_FOCUS_TREE_FRONT_DOT) this.treeVisible = true;
        }
        return this.treeVisible !== prev;
    }

    restorePendingTreeIfDue(distance: number, homeDistance: number): void {
        if (this.pendingTreeRestore === null) return;
        if (distance < homeDistance * 0.7) return;
        this.treeVisible = this.pendingTreeRestore;
        this.pendingTreeRestore = null;
        this.applyVisibility();
    }

    bind(): void {
        const canvas = director.getScene()?.getChildByName('Canvas');
        const bar = canvas ? canvas.getChildByName('VisibilityBar') : null;
        if (!bar) {
            console.warn('[ToyScene] VisibilityBar not found in scene');
            return;
        }
        this.visibilityBar = bar;

        const tree = bar.getChildByName('TreeToggle');
        const people = bar.getChildByName('PeopleToggle');
        this.treeToggleButton = tree ? tree.getComponent(Button) : null;
        this.peopleToggleButton = people ? people.getComponent(Button) : null;
        this.treeToggleBg = tree?.getChildByName('Bg')?.getComponent(Sprite) ?? null;
        this.peopleToggleBg = people?.getChildByName('Bg')?.getComponent(Sprite) ?? null;
        this.treeToggleIcon = tree?.getChildByName('Icon')?.getComponent(Sprite) ?? null;
        this.peopleToggleIcon = people?.getChildByName('Icon')?.getComponent(Sprite) ?? null;

        this.updateToggleButtons();
        this.layout();
    }

    enable(): void {
        if (this.treeToggleButton) {
            this.treeToggleButton.node.on(Button.EventType.CLICK, this.toggleTree, this);
        }
        if (this.peopleToggleButton) {
            this.peopleToggleButton.node.on(Button.EventType.CLICK, this.togglePeople, this);
        }
        view.on('canvas-resize', this.layout, this);
        view.on('design-resolution-changed', this.layout, this);
    }

    disable(): void {
        if (this.treeToggleButton) {
            this.treeToggleButton.node.off(Button.EventType.CLICK, this.toggleTree, this);
        }
        if (this.peopleToggleButton) {
            this.peopleToggleButton.node.off(Button.EventType.CLICK, this.togglePeople, this);
        }
        view.off('canvas-resize', this.layout, this);
        view.off('design-resolution-changed', this.layout, this);
    }

    layout(): void {
        if (!this.visibilityBar) return;
        const ui = this.visibilityBar.getComponent(UITransform);
        if (!ui) return;

        const visible = view.getVisibleSize();
        const scale = (visible.height * TOGGLE_BAR_HEIGHT_RATIO) / ui.height;
        this.visibilityBar.setScale(scale, scale, 1);

        const widget = this.visibilityBar.getComponent(Widget);
        if (widget) {
            widget.top = TOGGLE_BAR_MARGIN * scale;
            widget.right = TOGGLE_BAR_MARGIN * scale;
            widget.updateAlignment();
        }
    }

    toggleTree(): void {
        // When a person close-up auto-hides the tree, turning it back on
        // leaves the close-up instead of blocking the face.
        if (!this.treeVisible && this.host.getFocusedPerson()) {
            this.host.clearFocus();
            this.host.hideCard();
            this.pendingTreeRestore = null;
            this.treeVisible = true;
            this.applyVisibility();
            return;
        }

        const next = !this.treeVisible;
        if (!next && (this.host.getFocusedToy() || this.host.getFocusedModel())) {
            this.host.clearFocus();
            this.host.hideCard();
        }
        if (this.host.getFocusedPerson()) this.treeVisibleBeforePersonFocus = next;
        this.pendingTreeRestore = null;
        this.treeVisible = next;
        if (!next && !this.peopleVisible) this.peopleVisible = true;
        this.applyVisibility();
    }

    togglePeople(): void {
        const next = !this.peopleVisible;
        if (!next && this.host.getFocusedPerson()) {
            this.host.clearFocus();
            this.host.hideCard();
        }
        this.peopleVisible = next;
        if (!next && !this.treeVisible) {
            this.treeVisible = true;
            this.pendingTreeRestore = null;
        }
        this.applyVisibility();
    }

    updateToggleButtons(): void {
        const onColor = new Color(255, 244, 210, 255);
        const offColor = new Color(105, 98, 90, 255);
        const onIcon = new Color(255, 255, 255, 255);
        const offIcon = new Color(130, 124, 116, 255);
        if (this.treeToggleBg) {
            this.treeToggleBg.color = this.treeVisible ? onColor : offColor;
        }
        if (this.peopleToggleBg) {
            this.peopleToggleBg.color = this.peopleVisible ? onColor : offColor;
        }
        if (this.treeToggleIcon) {
            this.treeToggleIcon.color = this.treeVisible ? onIcon : offIcon;
        }
        if (this.peopleToggleIcon) {
            this.peopleToggleIcon.color = this.peopleVisible ? onIcon : offIcon;
        }
    }

    // Applies the two independent visibility switches. The tree group includes
    // the trunk, hanging toys and the 3D ornaments.
    applyVisibility(): void {
        if (!this.treeVisible && !this.peopleVisible) this.peopleVisible = true;
        this.collectTreeParts();
        for (const part of this.treeParts) part.active = this.treeVisible;
        for (const toy of this.host.toys) toy.pivot.active = this.treeVisible;
        for (const model of this.host.models) model.pivot.active = this.treeVisible;
        for (const person of this.host.people) {
            person.node.active = this.peopleVisible && !person.hiddenByFocus && !person.broken;
        }
        this.updateToggleButtons();
        if (this.host.getFocusPoint()) this.updateFocusOcclusion(0, true);
    }

    resetHiddenPeople(): void {
        for (const person of this.host.people) person.hiddenByFocus = false;
        this.occlusionTimers.clear();
    }

    private setPersonHidden(person: PersonRuntime, hide: boolean): void {
        person.hiddenByFocus = hide;
        person.node.active = this.peopleVisible && !hide && !person.broken;
    }

    // The two figures immediately left and right of the focused one in the
    // ring. Their rectangles overlap the focused figure when the garland is
    // packed tightly, so hiding them just makes them flicker at the edge of
    // the ray samples; keep them on screen.
    private findRingNeighbors(focused: PersonRuntime): PersonRuntime[] {
        const people = this.host.people;
        if (people.length <= 2) return [];
        focused.node.getWorldPosition(this.occPersonPos);
        const focusAngle = Math.atan2(this.occPersonPos.x, this.occPersonPos.z);
        let next: PersonRuntime | null = null;
        let nextDelta = Infinity;
        let prev: PersonRuntime | null = null;
        let prevDelta = Infinity;
        for (const person of people) {
            if (person === focused) continue;
            person.node.getWorldPosition(this.occPersonPos);
            const angle = Math.atan2(this.occPersonPos.x, this.occPersonPos.z);
            const delta = shortestAngle(angle - focusAngle);
            if (delta > 1e-4) {
                if (delta < nextDelta) {
                    nextDelta = delta;
                    next = person;
                }
            } else if (delta < -1e-4) {
                if (-delta < prevDelta) {
                    prevDelta = -delta;
                    prev = person;
                }
            }
        }
        const result: PersonRuntime[] = [];
        if (next) result.push(next);
        if (prev) result.push(prev);
        return result;
    }

    // Hide people that block the line of sight from the camera to the focused
    // subject and restore them once they no longer cover it. Changes are
    // debounced so borderline overlaps do not flicker; `immediate` skips the
    // delay for one-off visibility syncs.
    updateFocusOcclusion(dt = 0, immediate = false): void {
        const focusedPerson = this.host.getFocusedPerson();
        const focusedToy = this.host.getFocusedToy();
        const focusedModel = this.host.getFocusedModel();
        if (!this.host.getFocusPoint() || (!focusedPerson && !focusedToy && !focusedModel)) {
            this.occlusionTimers.clear();
            for (const person of this.host.people) {
                if (!person.hiddenByFocus) continue;
                this.setPersonHidden(person, false);
            }
            return;
        }
        const camera = this.host.getCamera();
        if (!camera) return;
        const sampleCount = this.fillFocusOcclusionSamples();
        if (!sampleCount) return;
        camera.node.getWorldPosition(this.occCameraPos);
        const neighbors: PersonRuntime[] = focusedPerson ? this.findRingNeighbors(focusedPerson) : [];

        for (const person of this.host.people) {
            if (
                focusedPerson
                && (person === focusedPerson || neighbors.indexOf(person) !== -1)
            ) {
                this.occlusionTimers.delete(person);
                if (person.hiddenByFocus) this.setPersonHidden(person, false);
                continue;
            }

            let hide = false;
            if (spriteQuadWorld(person.node, person.sprite, this.occPersonQuad)) {
                for (let i = 0; i < sampleCount; i++) {
                    if (segmentHitsQuad(this.occCameraPos, this.occSamples[i], this.occPersonQuad)) {
                        hide = true;
                        break;
                    }
                }
            }
            if (person.hiddenByFocus === hide) {
                this.occlusionTimers.delete(person);
                continue;
            }
            if (immediate) {
                this.occlusionTimers.delete(person);
                this.setPersonHidden(person, hide);
                continue;
            }
            const elapsed = (this.occlusionTimers.get(person) ?? 0) + dt;
            const delay = hide ? FOCUS_OCCLUSION_HIDE_DELAY : FOCUS_OCCLUSION_SHOW_DELAY;
            if (elapsed >= delay) {
                this.occlusionTimers.delete(person);
                this.setPersonHidden(person, hide);
            } else {
                this.occlusionTimers.set(person, elapsed);
            }
        }
    }

    getTreeHitDistance(ray: geometry.Ray): number {
        if (!this.treeVisible) return Infinity;
        this.collectOccluders();
        let nearest = Infinity;
        for (const model of this.occluders) {
            const distance = geometry.intersect.rayModel(ray, model, {
                mode: geometry.ERaycastMode.CLOSEST,
                distance: Infinity,
                doubleSided: true,
            });
            if (distance > 0 && distance < nearest) nearest = distance;
        }
        return nearest;
    }

    private fillFocusOcclusionSamples(): number {
        const focusPoint = this.host.getFocusPoint()!;
        const focusedPerson = this.host.getFocusedPerson();
        if (focusedPerson) {
            if (spriteQuadWorld(focusedPerson.node, focusedPerson.sprite, this.occTargetQuad)) {
                fillQuadSamples(this.occTargetQuad, this.occSamples);
                return 9;
            }
            this.occSamples[0].set(focusPoint);
            return 1;
        }
        const focusedToy = this.host.getFocusedToy();
        if (focusedToy) {
            if (spriteQuadWorld(focusedToy.spriteNode, focusedToy.sprite, this.occTargetQuad)) {
                fillQuadSamples(this.occTargetQuad, this.occSamples);
                return 9;
            }
            this.occSamples[0].set(focusPoint);
            return 1;
        }
        const focusedModel = this.host.getFocusedModel();
        if (focusedModel) {
            this.occModelMin.set(Infinity, Infinity, Infinity);
            this.occModelMax.set(-Infinity, -Infinity, -Infinity);
            if (modelWorldBounds(focusedModel.meshes, this.occModelMin, this.occModelMax)) {
                const mx = (this.occModelMin.x + this.occModelMax.x) * 0.5;
                const my = (this.occModelMin.y + this.occModelMax.y) * 0.5;
                const mz = (this.occModelMin.z + this.occModelMax.z) * 0.5;
                this.occSamples[0].set(mx, my, mz);
                let i = 1;
                for (let xi = 0; xi < 2; xi++) {
                    for (let yi = 0; yi < 2; yi++) {
                        for (let zi = 0; zi < 2; zi++) {
                            this.occSamples[i++].set(
                                xi === 0 ? this.occModelMin.x : this.occModelMax.x,
                                yi === 0 ? this.occModelMin.y : this.occModelMax.y,
                                zi === 0 ? this.occModelMin.z : this.occModelMax.z,
                            );
                        }
                    }
                }
                return 9;
            }
            this.occSamples[0].set(focusPoint);
            return 1;
        }
        return 0;
    }

    private collectTreeParts(): void {
        if (this.treeParts.length) return;
        const group = this.host.treeGroup;
        if (group) {
            for (const child of group.children) this.treeParts.push(child);
            return;
        }
        const scene = director.getScene();
        if (!scene) return;

        // Older flat scene layout.
        for (const name of ['Tree', 'TrunkMesh']) {
            const node = scene.getChildByName(name);
            if (node) this.treeParts.push(node);
        }
    }

    private collectOccluders(): void {
        if (this.occluders.length) return;
        const roots: Node[] = [];
        const group = this.host.treeGroup;
        if (group) {
            for (const child of group.children) roots.push(child);
        } else {
            const scene = director.getScene();
            if (!scene) return;
            for (const name of ['Tree', 'TrunkMesh']) {
                const root = scene.getChildByName(name);
                if (root) roots.push(root);
            }
        }

        for (const root of roots) {
            for (const meshRenderer of root.getComponentsInChildren(MeshRenderer)) {
                if (meshRenderer.model) this.occluders.push(meshRenderer.model);
            }
        }
        console.log(`[ToyScene] occluders bound: ${this.occluders.length}`);
    }
}

import { Color, MeshRenderer, Node, SpriteFrame, SpriteRenderer, Vec3 } from 'cc';

export interface ToyData {
    name: string;
    label: string;
    width: number;
    height: number;
    autor: string;
    link: string;
    frames: string[];
    frameTime?: number;
    looping?: boolean;
}

export interface ToyRuntime {
    pivot: Node;
    swing: Node;
    spriteNode: Node;
    sprite: SpriteRenderer | null;
    data: ToyData;
    frames: SpriteFrame[];
    frameIndex: number;
    frameTimer: number;
    swingTheta: number;
    swingOmega: number;
    phase: number;
    // Horizontal normal of the sprite (its facing). Used to tell which side of
    // the tree a toy is on and whether it faces the camera.
    axis: Vec3;
    // Pendulum axis: the sprite's normal, flipped per toy so that a positive
    // swing angle always tilts the sprite radially outward, away from the
    // trunk — the way centrifugal force pushes it.
    swingAxis: Vec3;
    // Facing of the toy in radians (180 + angle). Also used as the camera
    // azimuth that looks the toy in the face when focused.
    baseAngle: number;
    worldPos: Vec3;
}

export interface ModelRuntime {
    node: Node;
    pivot: Node;
    swing: Node;
    meshes: Array<NonNullable<MeshRenderer['model']>>;
    height: number;
    // Camera azimuth that looks the model in the face (radians).
    frontAngle: number;
    swingAxis: Vec3;
    swingTheta: number;
    swingOmega: number;
    phase: number;
}

export interface PersonData {
    // Node name under `People`, e.g. "person_14".
    name: string;
    // Author nickname shown in the card.
    autor: string;
    // Channel/post link opened from the card. Empty string hides the button.
    link: string;
    // Optional front/back sprite resource paths (without `/spriteFrame`).
    front?: string;
    back?: string;
    // Optional click sound resource path (without extension).
    sound?: string;
    // Optional list of click sound resource paths (without extension). When set,
    // a random sound is played on click, never repeating the same one twice in a row.
    sounds?: string[];
    // Optional word flying out of the muted sound button for this person.
    soundWord?: string;
    // Optional focus track resource path (without extension). Loops while this
    // person is focused and sound is enabled.
    music?: string;
    // Tempo (beats per minute) and offset of the first beat in seconds, used to
    // drive the paper doll's dance animation.
    musicBpm?: number;
    musicOffset?: number;
}

export interface PersonRuntime {
    node: Node;
    sprite: SpriteRenderer | null;
    front: SpriteFrame | null;
    back: SpriteFrame | null;
    baseScale: Vec3;
    baseEuler: Vec3;
    showingBack: boolean | null;
    data: PersonData | null;
    // Hidden dynamically while blocking the line of sight to the focused subject.
    hiddenByFocus: boolean;
    // True while the breakable target doll is shattered and waiting to restore.
    broken: boolean;
    // Camera azimuth that looks the person in the face (radians). People are
    // turned to face the tree, so this is the inward radial direction.
    faceAngle: number;
}

export interface ConfettiParticle {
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

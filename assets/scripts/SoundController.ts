import {
    AudioClip,
    AudioSource,
    Button,
    Color,
    director,
    Graphics,
    Label,
    Layers,
    Node,
    resources,
    Sprite,
    SpriteFrame,
    UIOpacity,
    UITransform,
    Vec3,
    view,
    Widget,
} from 'cc';
import { PersonData, PersonRuntime } from './ToySceneTypes';
import {
    SOUND_PULSE_AMPLITUDE,
    SOUND_PULSE_DURATION,
    SOUND_WAVE_COUNT,
    SOUND_WAVE_DELAY,
    SOUND_WAVE_DURATION,
    SOUND_WAVE_END_SCALE,
    SOUND_WORD_AMPLITUDE,
    SOUND_WORD_DURATION,
    SOUND_WORD_FONT_SIZE,
    SOUND_WORD_WAVES,
    TOGGLE_BAR_HEIGHT_RATIO,
    TOGGLE_BAR_MARGIN,
} from './ToySceneConstants';

export interface SoundHost {
    node: Node;
    getPeopleData(): Map<string, PersonData>;
    getAuthorLabel(): Label | null;
    getCard(): Node | null;
    getAuthorNameBaseScale(): Vec3;
    getFocusedPerson(): PersonRuntime | null;
}

export class SoundController {
    private soundBar: Node | null = null;
    private soundToggleNode: Node | null = null;
    private soundToggleButton: Button | null = null;
    private soundToggleBg: Sprite | null = null;
    private soundToggleIcon: Sprite | null = null;
    private soundOnIcon: SpriteFrame | null = null;
    private soundOffIcon: SpriteFrame | null = null;
    private soundEnabled = false;
    private audioSource: AudioSource | null = null;
    private musicSource: AudioSource | null = null;
    private personSounds = new Map<string, AudioClip[]>();
    private musicClips = new Map<string, AudioClip>();
    private lastSoundIndex = new Map<string, number>();
    private lastMusicFocusPerson: PersonRuntime | null = null;
    private playingMusicPerson: PersonRuntime | null = null;
    private musicElapsed = 0;
    private lastTriggeredBeat = -1;
    private iconsRequested = false;
    private pendingSoundClips = 0;
    private soundsLoaded = false;

    private soundPulseElapsed = 0;
    private soundPulseActive = false;
    private soundWaves: Array<{ node: Node; opacity: UIOpacity; elapsed: number; delay: number }> = [];
    private flyingSoundWords: Array<{
        node: Node;
        opacity: UIOpacity;
        elapsed: number;
        start: Vec3;
        dirX: number;
        dirY: number;
        distance: number;
        amplitude: number;
        duration: number;
    }> = [];

    constructor(private readonly host: SoundHost) {}

    addAudioSource(): void {
        this.audioSource = this.host.node.addComponent(AudioSource);
        this.audioSource.playOnAwake = false;
        // Separate source so click one-shots never interrupt the focus track.
        this.musicSource = this.host.node.addComponent(AudioSource);
        this.musicSource.playOnAwake = false;
        this.musicSource.loop = true;
    }

    bind(): void {
        const canvas = director.getScene()?.getChildByName('Canvas');
        const bar = canvas ? canvas.getChildByName('SoundBar') : null;
        if (!bar) {
            console.warn('[ToyScene] SoundBar not found in scene');
            return;
        }
        this.soundBar = bar;

        const toggle = bar.getChildByName('SoundToggle');
        this.soundToggleNode = toggle;
        this.soundToggleButton = toggle ? toggle.getComponent(Button) : null;
        this.soundToggleBg = toggle?.getChildByName('Bg')?.getComponent(Sprite) ?? null;
        this.soundToggleIcon = toggle?.getChildByName('Icon')?.getComponent(Sprite) ?? null;

        const initialIcon = this.soundToggleIcon?.spriteFrame ?? null;
        if (initialIcon) this.soundOffIcon = initialIcon;
        this.updateSoundButton();
        this.layout();
    }

    // Toggle icons are fetched only once the first frame is on screen, so they
    // never delay the scene appearing. Until then the sprite baked into the
    // scene is used.
    loadIcons(): void {
        if (this.iconsRequested || !this.soundToggleIcon) return;
        this.iconsRequested = true;
        resources.load('icons/sound-icon/spriteFrame', SpriteFrame, (err, sf) => {
            if (err || !sf) {
                console.warn('[ToyScene] failed to load icons/sound-icon', err);
                return;
            }
            this.soundOnIcon = sf;
            this.updateSoundButton();
        });
        resources.load('icons/mute-icon/spriteFrame', SpriteFrame, (err, sf) => {
            if (err || !sf) {
                console.warn('[ToyScene] failed to load icons/mute-icon', err);
                return;
            }
            this.soundOffIcon = sf;
            this.updateSoundButton();
        });
    }

    getBar(): Node | null {
        return this.soundBar;
    }

    enable(): void {
        if (this.soundToggleButton) {
            this.soundToggleButton.node.on(Button.EventType.CLICK, this.toggleSound, this);
        }
        view.on('canvas-resize', this.layout, this);
        view.on('design-resolution-changed', this.layout, this);
    }

    disable(): void {
        if (this.soundToggleButton) {
            this.soundToggleButton.node.off(Button.EventType.CLICK, this.toggleSound, this);
        }
        view.off('canvas-resize', this.layout, this);
        view.off('design-resolution-changed', this.layout, this);
        this.stopMusic();
    }

    layout(): void {
        if (!this.soundBar) return;
        const ui = this.soundBar.getComponent(UITransform);
        if (!ui) return;

        const visible = view.getVisibleSize();
        const scale = (visible.height * TOGGLE_BAR_HEIGHT_RATIO) / ui.height;
        this.soundBar.setScale(scale, scale, 1);

        const widget = this.soundBar.getComponent(Widget);
        if (widget) {
            widget.top = TOGGLE_BAR_MARGIN * scale;
            widget.left = TOGGLE_BAR_MARGIN * scale;
            widget.updateAlignment();
        }
    }

    // True once every person sound and music track has been requested and
    // resolved (used to start the last deferred asset stage).
    isSoundsLoaded(): boolean {
        return this.soundsLoaded;
    }

    loadPersonSounds(peopleData: Map<string, PersonData>): void {
        this.pendingSoundClips = 0;
        this.soundsLoaded = false;
        for (const entry of peopleData.values()) {
            const paths: string[] = [];
            if (entry.sounds && entry.sounds.length > 0) {
                paths.push(...entry.sounds);
            } else if (entry.sound) {
                paths.push(entry.sound);
            }
            if (paths.length === 0) continue;
            const clips: AudioClip[] = [];
            let loaded = 0;
            for (const path of paths) {
                this.pendingSoundClips += 1;
                resources.load(path, AudioClip, (err, clip) => {
                    this.soundClipDone();
                    if (err || !clip) {
                        console.warn(`[ToyScene] failed to load sound ${path}`, err);
                    } else {
                        clips.push(clip);
                    }
                    loaded++;
                    if (loaded === paths.length) {
                        this.personSounds.set(entry.name, clips);
                    }
                });
            }
        }
        for (const entry of peopleData.values()) {
            if (!entry.music) continue;
            const path = entry.music;
            this.pendingSoundClips += 1;
            resources.load(path, AudioClip, (err, clip) => {
                this.soundClipDone();
                if (err || !clip) {
                    console.warn(`[ToyScene] failed to load music ${path}`, err);
                    return;
                }
                this.musicClips.set(entry.name, clip);
            });
        }
        if (this.pendingSoundClips === 0) this.soundsLoaded = true;
    }

    private soundClipDone(): void {
        if (this.pendingSoundClips > 0) this.pendingSoundClips -= 1;
        if (this.pendingSoundClips === 0) this.soundsLoaded = true;
    }

    isMusicPlayingFor(person: PersonRuntime | null): boolean {
        return !!person && this.playingMusicPerson === person && this.soundEnabled;
    }

    getMusicElapsed(): number {
        return this.musicElapsed;
    }

    syncMusicNow(): void {
        this.syncMusic();
    }

    private syncMusic(): void {
        const focused = this.host.getFocusedPerson();
        const musicPerson = focused && focused.data && focused.data.music ? focused : null;

        if (musicPerson !== this.lastMusicFocusPerson) {
            this.lastMusicFocusPerson = musicPerson;
            this.musicElapsed = 0;
            this.lastTriggeredBeat = -1;
            // The music's muted feedback (rings and words) starts as soon as
            // the doll is focused.
            if (musicPerson && !this.soundEnabled) this.pulseSoundButton();
        }

        const shouldPlay = this.soundEnabled && musicPerson !== null;
        if (shouldPlay && this.playingMusicPerson !== musicPerson) {
            this.startMusic(musicPerson!);
        } else if (!shouldPlay && this.playingMusicPerson) {
            this.stopMusic();
        }
    }

    private startMusic(person: PersonRuntime): void {
        if (!this.musicSource) return;
        const clip = this.musicClips.get(person.node.name);
        if (!clip) return;
        this.musicSource.stop();
        this.musicSource.clip = clip;
        this.musicSource.loop = true;
        this.musicSource.volume = 1;
        this.musicSource.play();
        this.playingMusicPerson = person;
        this.musicElapsed = 0;
        this.lastTriggeredBeat = -1;
    }

    private stopMusic(): void {
        if (this.musicSource) this.musicSource.stop();
        this.playingMusicPerson = null;
        this.musicElapsed = 0;
        this.lastTriggeredBeat = -1;
    }

    playPersonSound(person: PersonRuntime): void {
        const name = person.node.name;
        const data = person.data;
        if (!data) return;
        const clips = this.personSounds.get(name);
        if (!clips || clips.length === 0) return;
        let clip: AudioClip;
        if (clips.length === 1) {
            clip = clips[0];
        } else {
            const last = this.lastSoundIndex.get(name);
            const count = clips.length;
            let index = Math.floor(Math.random() * count);
            if (last !== undefined) {
                // Pick a random index different from the last one played.
                index = (last + 1 + Math.floor(Math.random() * (count - 1))) % count;
            }
            this.lastSoundIndex.set(name, index);
            clip = clips[index];
        }
        if (!this.soundEnabled) {
            this.pulseSoundButton();
            const word = data.soundWord;
            if (word) {
                const duration = clip.getDuration() > 0 ? clip.getDuration() : SOUND_WORD_DURATION;
                this.spawnSoundWord(word, duration);
            }
            return;
        }
        if (!this.audioSource) return;
        this.audioSource.playOneShot(clip, 1);
    }

    update(dt: number): void {
        this.syncMusic();
        // The beat clock runs while a music person is focused, even muted, so
        // the rings and the "тууу" words stay in rhythm without the track.
        if (this.lastMusicFocusPerson) this.musicElapsed += dt;
        this.updateMusicBeat();
        this.updateSoundPulse(dt);
        this.updateSoundWaves(dt);
        this.updateSoundWords(dt);
    }

    private updateMusicBeat(): void {
        const person = this.lastMusicFocusPerson;
        const data = person ? person.data : null;
        if (this.soundEnabled || !person || !data || !data.music) return;
        const bpm = data.musicBpm || 190;
        const offset = data.musicOffset !== undefined ? data.musicOffset : 0.25;
        const period = 60 / Math.max(1, bpm);
        const beatPos = (this.musicElapsed - offset) / period;
        if (beatPos < 0) return;
        const beatIndex = Math.floor(beatPos);
        if (beatIndex <= this.lastTriggeredBeat) return;
        this.lastTriggeredBeat = beatIndex;

        this.pulseSoundButton();
        const word = data.soundWord || 'тууу';
        this.spawnSoundWord(word, Math.max(0.5, period * 2.5));
    }

    private toggleSound(): void {
        this.soundEnabled = !this.soundEnabled;
        if (this.soundEnabled) this.stopSoundPulse();
        this.updateSoundButton();
        this.syncMusic();
    }

    pulseSoundButton(): void {
        if (!this.soundToggleNode) return;
        this.soundPulseElapsed = 0;
        this.soundPulseActive = true;
        this.soundToggleNode.setScale(1, 1, 1);
        for (let i = 0; i < SOUND_WAVE_COUNT; i++) {
            this.spawnSoundWave(i * SOUND_WAVE_DELAY);
        }
    }

    private spawnSoundWave(delay: number): void {
        if (!this.soundBar) return;
        const size = 88;
        const node = new Node('SoundWave');
        node.layer = Layers.Enum.UI_2D;
        node.parent = this.soundBar;
        node.setPosition(0, 0, 0);
        node.addComponent(UITransform).setContentSize(size, size);
        const g = node.addComponent(Graphics);
        g.lineWidth = 6;
        g.strokeColor = new Color(255, 244, 210, 255);
        g.circle(0, 0, size * 0.45);
        g.stroke();
        const opacity = node.addComponent(UIOpacity);
        node.active = false;
        node.setSiblingIndex(0);
        this.soundWaves.push({ node, opacity, elapsed: 0, delay });
    }

    private updateSoundWaves(dt: number): void {
        for (let i = this.soundWaves.length - 1; i >= 0; i--) {
            const wave = this.soundWaves[i];
            wave.elapsed += dt;
            const t = (wave.elapsed - wave.delay) / SOUND_WAVE_DURATION;
            if (t < 0) continue;
            if (!wave.node.active) wave.node.active = true;
            const p = Math.min(1, t);
            const scale = 1 + (SOUND_WAVE_END_SCALE - 1) * p;
            wave.node.setScale(scale, scale, 1);
            wave.opacity.opacity = Math.round(255 * (1 - p));
            if (t >= 1) {
                wave.node.destroy();
                this.soundWaves.splice(i, 1);
            }
        }
    }

    private spawnSoundWord(text: string, duration: number): void {
        if (!this.soundBar) return;
        const canvas = this.soundBar.parent;
        if (!canvas) return;
        const authorLabel = this.host.getAuthorLabel();
        const card = this.host.getCard();
        const startPos = this.soundBar.position;
        const visible = view.getVisibleSize();
        const distance = Math.min(visible.width, visible.height) * 0.34;
        const wordSize = authorLabel && card
            ? Math.max(1, Math.round(
                authorLabel.fontSize * card.scale.y * this.host.getAuthorNameBaseScale().y,
            ))
            : SOUND_WORD_FONT_SIZE;

        const node = new Node('SoundWord');
        node.layer = Layers.Enum.UI_2D;
        node.parent = canvas;
        const ui = node.addComponent(UITransform);
        const label = node.addComponent(Label);
        label.string = text;
        label.fontSize = wordSize;
        label.lineHeight = wordSize * 1.15;
        label.isBold = true;
        if (authorLabel && authorLabel.font) {
            label.useSystemFont = false;
            label.font = authorLabel.font;
        }
        label.horizontalAlign = Label.HorizontalAlign.CENTER;
        label.verticalAlign = Label.VerticalAlign.CENTER;
        label.overflow = Label.Overflow.NONE;
        label.color = new Color(255, 244, 210, 255);
        label.enableOutline = true;
        label.outlineColor = new Color(60, 42, 30, 255);
        label.outlineWidth = 4;
        ui.setContentSize(wordSize * 4, wordSize * 1.3);

        node.setPosition(startPos.x, startPos.y, 0);
        node.setScale(0.35, 0.35, 1);
        const opacity = node.addComponent(UIOpacity);

        // Fly to the right and slightly down, into the screen away from the
        // top-left button.
        const dirLen = Math.hypot(1, -0.3);
        const amplitude = Math.min(visible.width, visible.height) * SOUND_WORD_AMPLITUDE;
        this.flyingSoundWords.push({
            node,
            opacity,
            elapsed: 0,
            start: new Vec3(startPos.x, startPos.y, 0),
            dirX: 1 / dirLen,
            dirY: -0.3 / dirLen,
            distance,
            amplitude,
            duration: Math.max(0.1, duration),
        });
    }

    private updateSoundWords(dt: number): void {
        for (let i = this.flyingSoundWords.length - 1; i >= 0; i--) {
            const word = this.flyingSoundWords[i];
            word.elapsed += dt;
            const t = Math.min(1, word.elapsed / word.duration);
            const p = t * (2 - t);
            const wave = Math.sin(p * Math.PI * 2 * SOUND_WORD_WAVES) * word.amplitude * (1 - 0.25 * p);
            const arc = Math.sin(Math.PI * p) * word.amplitude * 0.7;
            const perpX = -word.dirY;
            const perpY = word.dirX;
            const x = word.start.x + word.dirX * word.distance * p + perpX * (wave + arc);
            const y = word.start.y + word.dirY * word.distance * p + perpY * (wave + arc);
            word.node.setPosition(x, y, 0);
            const popT = Math.min(1, t / 0.22);
            if (popT < 1) {
                const c1 = 1.70158;
                const c3 = c1 + 1;
                const back = 1 + c3 * Math.pow(popT - 1, 3) + c1 * Math.pow(popT - 1, 2);
                const s = 0.35 + 0.65 * back;
                word.node.setScale(s, s, 1);
            } else {
                word.node.setScale(1, 1, 1);
            }
            const fadeStart = 0.72;
            const fade = t < fadeStart ? 1 : Math.max(0, 1 - (t - fadeStart) / (1 - fadeStart));
            word.opacity.opacity = Math.round(255 * fade);
            if (t >= 1) {
                word.node.destroy();
                this.flyingSoundWords.splice(i, 1);
            }
        }
    }

    private stopSoundPulse(): void {
        this.soundPulseActive = false;
        if (this.soundToggleNode) this.soundToggleNode.setScale(1, 1, 1);
    }

    private updateSoundPulse(dt: number): void {
        if (!this.soundPulseActive || !this.soundToggleNode) return;
        this.soundPulseElapsed += dt;
        const t = Math.min(1, this.soundPulseElapsed / SOUND_PULSE_DURATION);
        const k = 1 + SOUND_PULSE_AMPLITUDE * Math.sin(Math.PI * t);
        this.soundToggleNode.setScale(k, k, 1);
        if (t >= 1) this.stopSoundPulse();
    }

    private updateSoundButton(): void {
        const onColor = new Color(255, 244, 210, 255);
        const offColor = new Color(105, 98, 90, 255);
        const onIcon = new Color(255, 255, 255, 255);
        const offIcon = new Color(130, 124, 116, 255);
        if (this.soundToggleBg) {
            this.soundToggleBg.color = this.soundEnabled ? onColor : offColor;
        }
        if (this.soundToggleIcon) {
            this.soundToggleIcon.color = this.soundEnabled ? onIcon : offIcon;
            const sf = this.soundEnabled ? this.soundOnIcon : this.soundOffIcon;
            if (sf) this.soundToggleIcon.spriteFrame = sf;
        }
    }
}

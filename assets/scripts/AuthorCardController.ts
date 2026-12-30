import {
    Button,
    Color,
    Graphics,
    Label,
    Layers,
    Node,
    sys,
    UITransform,
    Vec3,
    view,
    Widget,
} from 'cc';
import { ConfettiParticle, ModelRuntime, PersonRuntime, ToyRuntime } from './ToySceneTypes';
import {
    AUTHOR_PULSE_AMPLITUDE,
    AUTHOR_PULSE_DURATION,
    CARD_BOTTOM_MARGIN,
    CARD_MAX_HEIGHT_RATIO,
    CONFETTI_COLORS,
    MODEL_AUTHOR,
} from './ToySceneConstants';

export interface AuthorCardElements {
    card: Node | null;
    authorLabel: Label | null;
    openButton: Node | null;
}

export class AuthorCardController {
    private readonly card: Node | null;
    private readonly authorLabel: Label | null;
    private readonly openButton: Node | null;
    private readonly authorNameBaseScale = new Vec3(1, 1, 1);
    private currentLink: string | null = null;
    private authorPulseElapsed = 0;
    private authorPulseActive = false;
    private authorConfetti: { node: Node; graphics: Graphics; particles: ConfettiParticle[] } | null = null;

    constructor(elements: AuthorCardElements) {
        this.card = elements.card;
        this.authorLabel = elements.authorLabel;
        this.openButton = elements.openButton;
        if (this.authorLabel) {
            const s = this.authorLabel.node.scale;
            this.authorNameBaseScale.set(s.x, s.y, s.z);
        }
    }

    getCard(): Node | null {
        return this.card;
    }

    getAuthorLabel(): Label | null {
        return this.authorLabel;
    }

    getAuthorNameBaseScale(): Vec3 {
        return this.authorNameBaseScale;
    }

    enable(): void {
        if (this.openButton) {
            this.openButton.on(Button.EventType.CLICK, this.openCurrentAuthor, this);
        }
        view.on('canvas-resize', this.layout, this);
        view.on('design-resolution-changed', this.layout, this);
    }

    disable(): void {
        if (this.openButton) {
            this.openButton.off(Button.EventType.CLICK, this.openCurrentAuthor, this);
        }
        view.off('canvas-resize', this.layout, this);
        view.off('design-resolution-changed', this.layout, this);
    }

    // Keep the author card compact on wide screens: with a fixed-width design
    // resolution, landscape viewports have very little visible height in UI
    // units, so a card sized for the portrait design would cover a third of
    // the screen. In portrait, stretch it to almost the full screen width,
    // leaving side gaps equal to the bottom margin. Scaling the node scales
    // its children too; the Widget on the card accounts for the node scale,
    // so it still sits on the bottom edge.
    layout(): void {
        if (!this.card) return;
        const ui = this.card.getComponent(UITransform);
        if (!ui) return;

        const visible = view.getVisibleSize();
        const scale = visible.width < visible.height
            ? visible.width / (ui.width + CARD_BOTTOM_MARGIN * 2)
            : Math.min(1, (visible.height * CARD_MAX_HEIGHT_RATIO) / ui.height);
        this.card.setScale(scale, scale, 1);

        const widget = this.card.getComponent(Widget);
        if (widget) {
            widget.bottom = CARD_BOTTOM_MARGIN * scale;
            widget.updateAlignment();
        }
    }

    showCard(toy: ToyRuntime): void {
        const link = toy.data.link && toy.data.link !== '0' ? toy.data.link : null;
        this.showAuthor(toy.data.autor, link);
    }

    showPersonCard(person: PersonRuntime): void {
        const data = person.data;
        const author = data && data.autor ? data.autor : '';
        const link = data && data.link ? data.link.trim() : '';
        this.showAuthor(author, link || null);
    }

    showModelCard(model: ModelRuntime): void {
        const info = MODEL_AUTHOR[model.node.name];
        if (!info) {
            this.hideCard();
            return;
        }
        this.showAuthor(info.autor, info.link || null);
    }

    hideCard(): void {
        this.currentLink = null;
        this.authorPulseActive = false;
        this.stopAuthorConfetti();
        if (this.authorLabel) {
            const s = this.authorNameBaseScale;
            this.authorLabel.node.setScale(s.x, s.y, s.z);
        }
        if (this.card) this.card.active = false;
    }

    updatePulse(dt: number): void {
        if (!this.authorPulseActive || !this.authorLabel) return;
        this.authorPulseElapsed += dt;
        const t = Math.min(1, this.authorPulseElapsed / AUTHOR_PULSE_DURATION);
        const s = this.authorNameBaseScale;
        const k = 1 + AUTHOR_PULSE_AMPLITUDE * Math.sin(Math.PI * t);
        this.authorLabel.node.setScale(s.x * k, s.y * k, s.z);
        if (t >= 1) {
            this.authorPulseActive = false;
            this.authorLabel.node.setScale(s.x, s.y, s.z);
        }
    }

    updateConfetti(dt: number): void {
        const confetti = this.authorConfetti;
        if (!confetti) return;
        const particles = confetti.particles;
        const g = confetti.graphics;
        g.clear();
        for (let i = particles.length - 1; i >= 0; i--) {
            const p = particles[i];
            p.age += dt;
            if (p.age >= p.life) {
                particles.splice(i, 1);
                continue;
            }
            p.vy -= p.gravity * dt;
            p.vx *= Math.max(0, 1 - 0.9 * dt);
            p.x += p.vx * dt;
            p.y += p.vy * dt;
            p.rot += p.vr * dt;

            const t = p.age / p.life;
            const fade = t < 0.55 ? 1 : Math.max(0, 1 - (t - 0.55) / 0.45);
            p.color.a = Math.round(255 * fade);
            const cos = Math.cos(p.rot);
            const sin = Math.sin(p.rot);
            const hw = p.w * 0.5;
            const hh = p.h * 0.5;
            g.fillColor = p.color;
            g.moveTo(p.x - hw * cos + hh * sin, p.y - hw * sin - hh * cos);
            g.lineTo(p.x + hw * cos + hh * sin, p.y + hw * sin - hh * cos);
            g.lineTo(p.x + hw * cos - hh * sin, p.y + hw * sin + hh * cos);
            g.lineTo(p.x - hw * cos - hh * sin, p.y - hw * sin + hh * cos);
            g.close();
            g.fill();
        }
        if (particles.length === 0) {
            confetti.node.destroy();
            this.authorConfetti = null;
        }
    }

    // Opens the selected author's link. Inside Telegram a t.me link opens in
    // the app itself (the Mini App stays alive and can be returned to), any
    // other link opens in the in-app browser. Elsewhere it falls back to a
    // normal browser tab.
    openCurrentAuthor(): void {
        const url = this.currentLink;
        if (!url) return;

        const tg = this.telegramWebApp();
        if (tg) {
            try {
                if (/^https?:\/\/t\.me\//i.test(url) && typeof tg.openTelegramLink === 'function') {
                    tg.openTelegramLink(url);
                } else if (typeof tg.openLink === 'function') {
                    tg.openLink(url);
                } else {
                    sys.openURL(url);
                }
                return;
            } catch (err) {
                console.warn('[ToyScene] telegram link failed', err);
            }
        }
        sys.openURL(url);
    }

    // The WebApp SDK is ~27 KB fetched from telegram.org. It only makes sense
    // inside Telegram's WebView, so plain browsers skip the request entirely.
    private isTelegramClient(): boolean {
        if (typeof window === 'undefined') return false;
        if (/tgWebApp/i.test(window.location.href)) return true;
        if (/Telegram/i.test(navigator.userAgent)) return true;
        return /t\.me|telegram/i.test(document.referrer || '');
    }

    initTelegram(): void {
        if (typeof document === 'undefined') return;
        if (!this.isTelegramClient()) return;

        const onReady = (): void => {
            const tg = this.telegramWebApp();
            if (!tg) return;
            try {
                tg.ready();
                tg.expand();
                tg.setHeaderColor?.('#000000');
                tg.setBackgroundColor?.('#000000');
                tg.disableVerticalSwipes?.();
            } catch (err) {
                console.warn('[ToyScene] telegram init failed', err);
            }
        };

        if ((globalThis as any).Telegram?.WebApp) {
            onReady();
            return;
        }
        if (document.getElementById('telegram-web-app-sdk')) return;

        const script = document.createElement('script');
        script.id = 'telegram-web-app-sdk';
        script.src = 'https://telegram.org/js/telegram-web-app.js';
        script.async = true;
        script.onload = onReady;
        document.head.appendChild(script);
    }

    private showAuthor(author: string, link: string | null): void {
        this.currentLink = link;
        if (this.authorLabel) this.authorLabel.string = this.normalizeAuthor(author);
        this.pulseAuthorName();
        if (this.openButton) this.openButton.active = !!link;
        if (this.card) this.card.active = true;
    }

    private pulseAuthorName(): void {
        if (!this.authorLabel) return;
        this.authorPulseElapsed = 0;
        this.authorPulseActive = true;
        const s = this.authorNameBaseScale;
        this.authorLabel.node.setScale(s.x, s.y, s.z);
        this.spawnAuthorConfetti();
    }

    private estimateAuthorTextWidth(label: Label): number {
        const text = label.string || '';
        let units = 0;
        for (const ch of text) {
            if (ch === ' ' || ch === '.' || ch === ',' || ch === ':' || ch === '!' || ch === '|') {
                units += 9;
            } else if (ch === 'M' || ch === 'W' || ch === 'Ж' || ch === 'Ш' || ch === 'Щ' || ch === 'Ю') {
                units += 24;
            } else if ('ilI1'.indexOf(ch) >= 0) {
                units += 9;
            } else {
                units += 16;
            }
        }
        const fontWidth = (units / 60) * label.fontSize;
        const ui = label.node.getComponent(UITransform);
        const maxWidth = ui ? ui.width : fontWidth;
        return Math.min(fontWidth, maxWidth) * Math.abs(label.node.scale.x);
    }

    private spawnAuthorConfetti(): void {
        if (!this.card || !this.authorLabel) return;
        const label = this.authorLabel;
        const fontSize = label.fontSize;
        const textWidth = Math.max(this.estimateAuthorTextWidth(label), fontSize * 0.5);
        const halfWidth = textWidth * 0.5;
        const centerX = label.node.position.x;
        const centerY = label.node.position.y;

        if (!this.authorConfetti) {
            const node = new Node('AuthorConfetti');
            node.layer = Layers.Enum.UI_2D;
            node.parent = this.card;
            node.setPosition(0, 0, 0);
            node.addComponent(UITransform);
            const graphics = node.addComponent(Graphics);
            this.authorConfetti = { node, graphics, particles: [] };
        }
        const graphics = this.authorConfetti.graphics;
        graphics.node.setSiblingIndex(this.card.children.length - 1);

        const count = Math.max(24, Math.min(64, Math.round(textWidth / 7)));
        const particles = this.authorConfetti.particles;
        for (let i = 0; i < count; i++) {
            const spread = ((i + Math.random()) / count) * 2 - 1;
            const [r, g, b] = CONFETTI_COLORS[Math.floor(Math.random() * CONFETTI_COLORS.length)];
            const angle = Math.random() * Math.PI * 2;
            const speed = 150 + Math.random() * 330;
            const vx = Math.cos(angle) * speed + spread * (80 + Math.random() * 100);
            let vy = Math.sin(angle) * speed;
            const maxDown = -speed * 0.38;
            if (vy < maxDown) vy = maxDown;
            particles.push({
                x: centerX + spread * halfWidth,
                y: centerY + (Math.random() - 0.5) * fontSize * 0.4,
                vx,
                vy,
                rot: Math.random() * Math.PI * 2,
                vr: (Math.random() * 2 - 1) * 7,
                w: fontSize * (0.14 + Math.random() * 0.1),
                h: fontSize * (0.07 + Math.random() * 0.06),
                age: 0,
                life: 0.85 + Math.random() * 0.45,
                gravity: 620 + Math.random() * 180,
                color: new Color(r, g, b, 255),
            });
        }
        if (particles.length > 240) {
            particles.splice(0, particles.length - 240);
        }
    }

    private stopAuthorConfetti(): void {
        if (!this.authorConfetti) return;
        this.authorConfetti.node.destroy();
        this.authorConfetti = null;
    }

    // The pixel font covers Latin, Cyrillic and basic punctuation, but not
    // emoji or decorative Unicode letters. Normalize those away so names stay
    // readable instead of rendering blanks: NFKC turns 𝔹𝕌ℕℕ𝕐/𝟙 into ASCII,
    // then zero-width marks, emoji and the few uncovered letters are dropped.
    private normalizeAuthor(name: string): string {
        const text = (name || '')
            .normalize('NFKC')
            .replace(/ѣ/g, 'е')
            .replace(/Ѣ/g, 'Е')
            .replace(/[\u200B-\u200D\uFE0F\u20E3]/g, '')
            .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '')
            .replace(/\s+/g, ' ')
            .trim();
        return text || 'Неизвестный автор';
    }

    private telegramWebApp(): any {
        const tg = (globalThis as any).Telegram?.WebApp;
        // The SDK exists in normal browsers too, with platform "unknown".
        return tg && tg.platform && tg.platform !== 'unknown' ? tg : null;
    }
}

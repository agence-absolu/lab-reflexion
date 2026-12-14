import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { PROGRESS, SCENE_END, SCENE_START, TRACK_LENGTH, range, sceneState } from './timeline.js';

gsap.registerPlugin(ScrollTrigger);

// Retard de chaque rideau sur le scroll, à l'aller et au retour : ils arrivent
// en cascade (bleu, ciel, crème) et repartent dans l'ordre inverse.
const MASK_LAG = { blue: 0.3, sky: 0.65, cream: 1.05 };
const MASK_LAG_BACK = { blue: 1.05, sky: 0.65, cream: 0.3 };
const BLUR_EM = 1.5;
const DIM = 0.85;

/**
 * Section « logo reveal » : la piste fait défiler le temps de la scène 3D,
 * puis fait descendre les rideaux de couleur vers la section suivante.
 */
export class LogoReveal {
  constructor(section, { svg }) {
    this.section = section;
    this.svg = svg;
    this.track = section.querySelector('[data-logo-reveal="track"]');
    this.canvas = section.querySelector('[data-logo-reveal="canvas"]');
    this.video = section.querySelector('[data-logo-reveal="video"]');
    this.poster = section.querySelector('[data-logo-reveal="poster"]');
    this.tint = section.querySelector('[data-logo-reveal="tint"]');
    this.fade = section.querySelector('[data-logo-reveal="fade"]');
    this.glow = section.querySelector('[data-logo-reveal="glow"]');
    this.blur = section.querySelector('[data-logo-reveal="blur"]');
    this.maskGroup = section.querySelector('[data-logo-reveal="masks"]');
    this.masks = Object.fromEntries(
      [...this.maskGroup.children].map((mask) => [mask.dataset.mask, mask]),
    );

    this.time = SCENE_START;
    this.maskValues = { blue: { value: 0 }, sky: { value: 0 }, cream: { value: 0 } };
    this.maskProgress = 0;
    this.visible = false;
    this.scene = null;
    this.disposed = false;

    this.track.style.setProperty('--track-length', `${TRACK_LENGTH}svh`);

    this._tick = this._tick.bind(this);
    this._onPointerMove = this._onPointerMove.bind(this);
    this._onResize = () => this.scene?.resize();

    this.init();
  }

  async init() {
    // La scène n'est chargée qu'à l'approche : Three.js pèse son poids.
    const [{ createLogoScene }] = await Promise.all([
      import('./scene.js'),
      this.poster.decode().catch(() => {}),
    ]);
    if (this.disposed) return;

    try {
      this.scene = createLogoScene(this.canvas, { svg: this.svg, video: this.video, poster: this.poster });
    } catch (error) {
      // Pas de WebGL : on garde la version statique.
      console.warn('[logo-reveal] WebGL indisponible', error);
      return;
    }
    this.track.dataset.scene = 'ready';

    this.trigger = ScrollTrigger.create({
      trigger: this.track,
      start: 'top bottom',
      end: 'bottom bottom',
      onUpdate: (self) => this._onProgress(self.progress),
      onRefresh: (self) => this._onProgress(self.progress),
      onToggle: (self) => this._setVisible(self.isActive),
    });
    this._onProgress(this.trigger.progress);
    this._setVisible(this.trigger.isActive);

    window.addEventListener('pointermove', this._onPointerMove, { passive: true });
    window.addEventListener('resize', this._onResize);
  }

  _onProgress(progress) {
    this.time = SCENE_START + (SCENE_END - SCENE_START) * range([0, PROGRESS.reveal], progress);
    this._applyOverlays();

    const maskProgress = range([PROGRESS.hold, PROGRESS.transitioned], progress);
    if (maskProgress !== this.maskProgress) {
      const back = maskProgress < this.maskProgress;
      this.maskProgress = maskProgress;
      for (const name of Object.keys(this.maskValues)) {
        gsap.to(this.maskValues[name], {
          value: maskProgress,
          duration: (back ? MASK_LAG_BACK : MASK_LAG)[name],
          ease: 'power3.out',
          overwrite: true,
          onUpdate: () => this._applyMasks(),
        });
      }
    }
  }

  _applyOverlays() {
    const state = sceneState(this.time);
    this.tint.style.opacity = state.openingTint.toFixed(3);
    this.fade.style.opacity = (1 - state.exposure).toFixed(3);
    this.glow.style.opacity = (state.glow * 0.8).toFixed(3);
  }

  _applyMasks() {
    const { blue, sky, cream } = this.maskValues;
    for (const [name, { value }] of Object.entries(this.maskValues)) {
      this.masks[name].style.transform = `translate3d(0, ${(value - 1) * 100}%, 0)`;
    }
    const started = Math.max(blue.value, sky.value, cream.value) > 0.001;
    this.maskGroup.style.visibility = started ? 'visible' : 'hidden';

    // La scène se floute et s'assombrit à mesure que le premier rideau arrive.
    const amount = 1 - (1 - blue.value) ** 1.5;
    const blurOn = amount > 0.001 && cream.value < 0.999;
    this.blur.style.visibility = blurOn ? 'visible' : 'hidden';
    this.blur.style.setProperty('--blur', `${(amount * BLUR_EM).toFixed(2)}em`);
    this.blur.style.setProperty('--dim', `${(amount * DIM * 100).toFixed(1)}%`);

    // Rideau crème posé : inutile de continuer à rendre la 3D en dessous.
    const covered = cream.value >= 0.999;
    if (covered !== this.covered) {
      this.covered = covered;
      this.track.toggleAttribute('data-covered', covered);
      this._syncPlayback();
    }
  }

  _setVisible(visible) {
    this.visible = visible;
    this._syncPlayback();
  }

  _syncPlayback() {
    const running = this.visible && !this.covered;
    if (running === this.running) return;
    this.running = running;
    if (running) {
      this.video.play().catch(() => {});
      gsap.ticker.add(this._tick);
    } else {
      this.video.pause();
      gsap.ticker.remove(this._tick);
    }
  }

  // La vidéo change à chaque image : on rend en continu tant que la section est à l'écran.
  _tick() {
    this.scene.render(this.time);
  }

  _onPointerMove(event) {
    if (event.pointerType !== 'mouse' || !this.running) return;
    this.scene.setOrbit(
      (event.clientX / window.innerWidth) * 2 - 1,
      (event.clientY / window.innerHeight) * 2 - 1,
    );
  }

  destroy() {
    this.disposed = true;
    gsap.ticker.remove(this._tick);
    this.trigger?.kill();
    window.removeEventListener('pointermove', this._onPointerMove);
    window.removeEventListener('resize', this._onResize);
    this.scene?.dispose();
  }
}

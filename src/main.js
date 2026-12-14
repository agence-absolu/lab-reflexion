import './style.scss';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import Lenis from 'lenis';
import logoSvg from './assets/logo-lmwr.svg?raw';
import { LogoReveal } from './logo-reveal/LogoReveal.js';

gsap.registerPlugin(ScrollTrigger);

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// Logo en SVG dans le titre : version statique (sans JS 3D, mouvement réduit) et
// libellé accessible.
document.querySelectorAll('[data-logo-reveal="logo"]').forEach((slot) => {
  slot.innerHTML = logoSvg.replace(/<\?xml[^>]*>|<!DOCTYPE[^>]*>/g, '');
  slot.querySelector('svg')?.setAttribute('aria-hidden', 'true');
  slot.insertAdjacentHTML('beforeend', '<span class="visually-hidden">LMWR</span>');
});

if (!reducedMotion) {
  const lenis = new Lenis();
  lenis.on('scroll', ScrollTrigger.update);
  gsap.ticker.add((time) => lenis.raf(time * 1000));
  gsap.ticker.lagSmoothing(0);

  document.querySelectorAll('[data-logo-reveal-root]').forEach((section) => {
    new LogoReveal(section, { svg: logoSvg });
  });
}

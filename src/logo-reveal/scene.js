import * as THREE from 'three';
import { SVGLoader } from 'three/addons/loaders/SVGLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  LOGO_PRINT_SIZE,
  MACRO_CENTER,
  MACRO_SIZE,
  PRINT_SIZE,
  placeCamera,
  sceneState,
  smoothstep,
} from './timeline.js';

const LMWR_BLUE = new THREE.Color('#2970f4');
// Le plan de fond est un cran plus froid et plus sombre que le logo imprimé.
const PRINT_TINT = new THREE.Color(0.36, 0.44, 0.62);
const PLANE_Z = -0.026;
const LOGO_DEPTH = 0.58;
const BEVEL = 0.02;

// Les textures vidéo restent en espace « brut » : on décode le sRGB dans les
// shaders, ce qui évite de dépendre du décodage matériel (inégal sur la vidéo).
const SRGB_DECODE = /* glsl */ `
  vec3 srgbToLinear(vec3 c) {
    return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
  }
`;

const GLSL_VEC2 = ([x, y]) => `vec2(${x.toFixed(4)}, ${y.toFixed(4)})`;

/**
 * Scène du logo LMWR extrudé, posé sur le showreel « imprimé ».
 *
 * @param {HTMLCanvasElement} canvas
 * @param {{ svg: string, video: HTMLVideoElement, poster: HTMLImageElement }} assets
 */
export function createLogoScene(canvas, { svg, video, poster }) {
  const disposables = [];
  const keep = (resource) => (disposables.push(resource), resource);

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.2;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(34, 16 / 9, 0.05, 100);

  // Environnement neutre : c'est lui que le métal reflète.
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = keep(pmrem.fromScene(new RoomEnvironment(), 0.04).texture);
  pmrem.dispose();

  // --- Source d'image : le poster d'abord, la vidéo dès sa première image ---
  const configure = (texture) => {
    texture.colorSpace = THREE.NoColorSpace;
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.generateMipmaps = false;
    return keep(texture);
  };
  const posterTexture = configure(new THREE.Texture(poster));
  posterTexture.needsUpdate = true;
  const videoTexture = configure(new THREE.VideoTexture(video));
  const uMap = { value: posterTexture };
  const swapToVideo = () => (uMap.value = videoTexture);
  if (video.readyState >= 2) swapToVideo();
  else video.addEventListener('loadeddata', swapToVideo, { once: true });

  const uMacro = { value: 1 };
  const uFinish = { value: 0 };
  const uFlat = { value: 0 };

  // --- Lumières ---
  scene.add(new THREE.AmbientLight(0xc9d6ff, 0.9));
  const key = new THREE.DirectionalLight(0xf4f7ff, 4.2);
  key.position.set(-3, 6, 7);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, { left: -8, right: 8, top: 6, bottom: -6, near: 0.1, far: 30 });
  key.shadow.bias = -0.0002;
  key.shadow.normalBias = 0.001;
  key.shadow.radius = 4;
  const rim = new THREE.PointLight(0x4d8dff, 60, 22, 2);
  rim.position.set(4, 4, 3);
  const fill = new THREE.PointLight(0xdce8ff, 12, 18, 2);
  fill.position.set(-4, -1, 5);
  scene.add(key, rim, fill);

  // --- Le logo ---
  const geometry = keep(buildLogoGeometry(svg));
  const bounds = geometry.boundingBox;
  const front = keep(logoMaterial({ side: false, uMap, uMacro, uFinish, uFlat }));
  const sides = keep(logoMaterial({ side: true, uMap, uMacro, uFinish, uFlat }));
  const logo = new THREE.Mesh(geometry, [front, sides]);
  logo.castShadow = true;
  scene.add(logo);

  // --- Le plan imprimé, et l'ombre portée juste au-dessus ---
  const uDark = { value: 0 };
  const print = new THREE.Mesh(
    keep(new THREE.PlaneGeometry(64, 40)),
    keep(new THREE.ShaderMaterial({
      transparent: true,
      premultipliedAlpha: true, // la couleur sort déjà multipliée par la couverture
      depthWrite: false,
      uniforms: { uMap, uMacro, uDark, uTint: { value: PRINT_TINT } },
      vertexShader: /* glsl */ `
        varying vec2 vXY;
        void main() {
          vXY = position.xy;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        uniform float uMacro, uDark;
        uniform vec3 uTint;
        varying vec2 vXY;
        ${SRGB_DECODE}
        void main() {
          vec2 sheetUv = vXY / ${GLSL_VEC2(PRINT_SIZE)};
          vec3 wide = texture2D(uMap, sheetUv + 0.5).rgb;
          // Le showreel est une feuille posée sur une table sombre : au-delà de ses
          // bords, il s'éteint au lieu de se répéter (raccords visibles en portrait).
          vec2 overflow = max(abs(sheetUv) - 0.5, 0.0);
          float sheet = 1.0 - smoothstep(0.0, 0.12, length(overflow));
          vec2 denseUv = (vXY - ${GLSL_VEC2([MACRO_CENTER.x, MACRO_CENTER.y])}) / ${GLSL_VEC2([MACRO_SIZE.width, MACRO_SIZE.height])} + 0.5;
          vec3 c = srgbToLinear(mix(wide * mix(0.08, 1.0, sheet), texture2D(uMap, denseUv).rgb, uMacro));
          // Teinte froide à peine perceptible en macro, franche une fois le logo révélé.
          c *= mix(vec3(1.0), uTint, 0.35 + 0.65 * (1.0 - uMacro));
          c *= 1.0 - 0.7 * smoothstep(0.25, 0.9, uDark);
          float cover = 1.0 - smoothstep(0.35, 1.0, uDark);
          gl_FragColor = vec4(c * cover, cover);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    })),
  );
  print.position.z = PLANE_Z;
  print.renderOrder = -1;
  scene.add(print);

  const shadowMaterial = keep(new THREE.ShadowMaterial({ opacity: 0.5 }));
  const shadow = new THREE.Mesh(keep(new THREE.PlaneGeometry(64, 40)), shadowMaterial);
  shadow.position.z = PLANE_Z + 0.0002;
  shadow.receiveShadow = true;
  scene.add(shadow);

  // --- Poussière en suspension ---
  let seed = 41;
  const random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  const dust = new Float32Array(130 * 3);
  for (let i = 0; i < 130; i++) {
    dust[i * 3] = (random() - 0.5) * 17;
    dust[i * 3 + 1] = (random() - 0.5) * 10;
    dust[i * 3 + 2] = random() * 4 + 1;
  }
  const dustGeometry = keep(new THREE.BufferGeometry());
  dustGeometry.setAttribute('position', new THREE.BufferAttribute(dust, 3));
  const dustMaterial = keep(new THREE.PointsMaterial({
    color: 0xa8c6ff, size: 0.013, transparent: true, opacity: 0.22, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  const particles = new THREE.Points(dustGeometry, dustMaterial);
  scene.add(particles);

  // --- Orbite à la souris, amortie ---
  const orbitTarget = { x: 0, y: 0 };
  const orbit = { x: 0, y: 0 };
  const axis = new THREE.Vector3();
  const orbitCenter = new THREE.Vector3();
  const yaw = new THREE.Quaternion();
  const pitch = new THREE.Quaternion();
  let lastFrame = 0;

  function fov(time) {
    // En portrait, on ouvre le champ pour que le logo tienne dans la largeur.
    const base = Math.tan(THREE.MathUtils.degToRad(17));
    const portrait = Math.max(base, 0.41 / camera.aspect);
    const half = THREE.MathUtils.lerp(base, portrait, smoothstep(15.5, 19, time));
    return THREE.MathUtils.radToDeg(2 * Math.atan(half));
  }

  function resize() {
    const { clientWidth: width, clientHeight: height } = canvas;
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
  }

  /** Rend la scène au temps donné. */
  function render(time) {
    const now = performance.now();
    const dt = lastFrame ? Math.min((now - lastFrame) / 1000, 0.1) : 1 / 60;
    lastFrame = now;
    const damp = 1 - Math.exp(-5 * dt);
    orbit.x += (orbitTarget.x - orbit.x) * damp;
    orbit.y += (orbitTarget.y - orbit.y) * damp;

    const state = sceneState(time);
    const target = orbitCenter.copy(placeCamera(camera, time));

    // L'orbite fait tourner la caméra autour de sa cible.
    if (orbit.x || orbit.y) {
      const amount = state.orbit * (1 - state.flat);
      yaw.setFromAxisAngle(axis.set(0, 1, 0).applyQuaternion(camera.quaternion), -0.1 * orbit.x * amount);
      pitch.setFromAxisAngle(axis.set(1, 0, 0).applyQuaternion(camera.quaternion), -0.06 * orbit.y * amount);
      yaw.multiply(pitch);
      camera.position.sub(target).applyQuaternion(yaw).add(target);
      camera.quaternion.premultiply(yaw);
      camera.updateMatrixWorld();
    }
    camera.fov = fov(time);
    camera.updateProjectionMatrix();

    // Plus la caméra s'éloigne du fût du « L », moins la vidéo y est concentrée.
    const distance = Math.hypot(
      camera.position.x - MACRO_CENTER.x,
      camera.position.y - MACRO_CENTER.y,
      camera.position.z - bounds.max.z,
    );
    uMacro.value = 1 - smoothstep(0.55, 1.35, distance);
    uFinish.value = state.finish;
    uFlat.value = state.flat;
    // L'épaisseur fond jusqu'à l'aplat : il ne reste que la face avant.
    logo.scale.z = THREE.MathUtils.lerp(1, 0.01, state.flat);
    uDark.value = state.dark;

    front.metalness = THREE.MathUtils.lerp(0.25, 1, state.finish);
    front.roughness = THREE.MathUtils.lerp(0.6, 0.26, state.finish);
    front.envMapIntensity = THREE.MathUtils.lerp(0.9, 1.35, state.finish);
    sides.metalness = THREE.MathUtils.lerp(0.8, 1, state.finish);
    sides.roughness = THREE.MathUtils.lerp(0.35, 0.22, state.finish);
    rim.intensity = THREE.MathUtils.lerp(60, 30, state.finish) * (1 + 0.13 * Math.sin(1.7 * time));
    shadowMaterial.opacity = 0.5 * (1 - state.dark) * (1 - state.flat);
    particles.rotation.z = 0.007 * time;
    dustMaterial.opacity = 0.2 * (1 - smoothstep(19, 24, time));

    renderer.render(scene, camera);

    // Vrai tant que l'orbite n'a pas rejoint la souris : il faut un autre rendu.
    return Math.abs(orbitTarget.x - orbit.x) > 5e-4 || Math.abs(orbitTarget.y - orbit.y) > 5e-4;
  }

  resize();

  return {
    render,
    resize,
    setOrbit(x, y) {
      orbitTarget.x = THREE.MathUtils.clamp(x, -1, 1);
      orbitTarget.y = THREE.MathUtils.clamp(y, -1, 1);
    },
    dispose() {
      video.removeEventListener('loadeddata', swapToVideo);
      disposables.forEach((resource) => resource.dispose());
      renderer.dispose();
    },
  };
}

/** Matériau du logo : l'impression du showreel, qui vire au bleu métal. */
function logoMaterial({ side, uMap, uMacro, uFinish, uFlat }) {
  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    metalness: side ? 0.8 : 0.25,
    roughness: side ? 0.35 : 0.6,
  });
  material.customProgramCacheKey = () => (side ? 'lmwr-logo-side' : 'lmwr-logo-front');
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { uMap, uMacro, uFinish, uFlat, uBlue: { value: LMWR_BLUE } });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec2 uvPrint;
        attribute vec2 uvDetail;
        varying vec2 vPrintUv;
        varying vec2 vDetailUv;`)
      .replace('#include <uv_vertex>', `#include <uv_vertex>
        vPrintUv = uvPrint;
        vDetailUv = uvDetail;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D uMap;
        uniform float uMacro, uFinish, uFlat;
        uniform vec3 uBlue;
        varying vec2 vPrintUv;
        varying vec2 vDetailUv;
        ${SRGB_DECODE}`)
      .replace('#include <map_fragment>', `
        vec3 ink = srgbToLinear(mix(texture2D(uMap, vPrintUv).rgb, texture2D(uMap, vDetailUv).rgb, uMacro));
        diffuseColor.rgb = mix(ink * ${side ? '0.56' : '1.0'}, uBlue * ${side ? '0.8' : '1.0'}, uFinish);`)
      // Aplat final : le bleu exact du SVG (#2970f4), hors éclairage et tone mapping.
      .replace('#include <dithering_fragment>', `#include <dithering_fragment>
        gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(41.0, 112.0, 244.0) / 255.0, uFlat);`);
  };
  return material;
}

/**
 * Extrude le SVG du logo : 6,65 unités de large, centré, posé sur le plan
 * (z min juste sous PLANE_Z). Groupe 0 = faces avant/arrière, groupe 1 = flancs
 * et biseaux. Deux jeux d'UV : l'impression « logo » et la zone macro.
 */
function buildLogoGeometry(svg) {
  const { paths } = new SVGLoader().parse(svg);
  const shapes = paths.flatMap((path) => SVGLoader.createShapes(path));
  const geometry = new THREE.ExtrudeGeometry(shapes, {
    depth: LOGO_DEPTH,
    bevelEnabled: true,
    bevelThickness: BEVEL,
    bevelSize: BEVEL * 0.6,
    bevelSegments: 3,
    curveSegments: 10,
  });

  // SVG : y vers le bas. On retourne, on met à l'échelle, on centre.
  geometry.computeBoundingBox();
  const size = geometry.boundingBox.getSize(new THREE.Vector3());
  const scale = Math.min(6.65 / size.x, 2.5 / size.y);
  geometry.scale(scale, -scale, 1);
  geometry.computeBoundingBox();
  let box = geometry.boundingBox;
  geometry.translate(-(box.min.x + box.max.x) / 2, -(box.min.y + box.max.y) / 2, PLANE_Z + 0.001 - box.min.z);
  // Le retournement en y a inversé l'ordre des sommets : on rétablit les faces.
  const index = geometry.index;
  if (index) {
    for (let i = 0; i < index.count; i += 3) {
      const a = index.getX(i + 1);
      index.setX(i + 1, index.getX(i + 2));
      index.setX(i + 2, a);
    }
  } else {
    flipWinding(geometry);
  }
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  box = geometry.boundingBox;

  const position = geometry.attributes.position;
  const normal = geometry.attributes.normal;
  const [printW, printH] = LOGO_PRINT_SIZE;
  const printUv = new Float32Array(position.count * 2);
  const detailUv = new Float32Array(position.count * 2);
  for (let i = 0; i < position.count; i++) {
    let x = position.getX(i);
    let y = position.getY(i);
    const z = position.getZ(i) - box.max.z;
    // Sur les flancs, l'image « coule » le long de la profondeur.
    if (Math.abs(normal.getZ(i)) < 0.5) {
      if (Math.abs(normal.getX(i)) > Math.abs(normal.getY(i))) x += 1.5 * z;
      else y += 2 * z;
    }
    printUv[i * 2] = x / printW + 0.5;
    printUv[i * 2 + 1] = y / printH + 0.5;
    detailUv[i * 2] = (x - MACRO_CENTER.x) / MACRO_SIZE.width + 0.5;
    detailUv[i * 2 + 1] = (y - MACRO_CENTER.y) / MACRO_SIZE.height + 0.5;
  }
  geometry.setAttribute('uvPrint', new THREE.BufferAttribute(printUv, 2));
  geometry.setAttribute('uvDetail', new THREE.BufferAttribute(detailUv, 2));
  return geometry;
}

function flipWinding(geometry) {
  for (const attribute of Object.values(geometry.attributes)) {
    const { array, itemSize } = attribute;
    for (let i = 0; i < attribute.count; i += 3) {
      for (let k = 0; k < itemSize; k++) {
        const b = (i + 1) * itemSize + k;
        const c = (i + 2) * itemSize + k;
        [array[b], array[c]] = [array[c], array[b]];
      }
    }
  }
}

import * as THREE from 'three';

export type FacadeStyle =
  | 'plaster'
  | 'mixed'
  | 'glass'
  | 'eco_ind'
  | 'brick'
  | 'cedar'
  | 'deco_stone'
  | 'sage_stucco'
  | 'coral_stucco'
  | 'retail_podium';

export type StoryCount = 2 | 4 | 6 | 8;

interface FacadePalette {
  base: string;
  trim: string;
  win: string;
  frame: string;
  cols: number;
  kind: 'brick' | 'timber' | 'deco' | 'curtain' | 'stucco' | 'factory' | 'retail';
}

const FACADE_PALETTES: Record<FacadeStyle, FacadePalette> = {
  plaster: {
    base: '#f1e7d6',
    trim: '#d9c8ae',
    win: '#466c82',
    frame: '#fbf7ef',
    cols: 3,
    kind: 'stucco',
  },
  mixed: {
    base: '#ead8c0',
    trim: '#c9ae8c',
    win: '#3f657a',
    frame: '#f7f0e4',
    cols: 4,
    kind: 'stucco',
  },
  brick: {
    base: '#b86449',
    trim: '#dfcfb9',
    win: '#37586c',
    frame: '#ede3d2',
    cols: 4,
    kind: 'brick',
  },
  cedar: {
    base: '#c9935e',
    trim: '#5c4b3c',
    win: '#3b6d82',
    frame: '#3d332a',
    cols: 3,
    kind: 'timber',
  },
  deco_stone: {
    base: '#e4dac7',
    trim: '#b8a990',
    win: '#36546a',
    frame: '#7c705f',
    cols: 4,
    kind: 'deco',
  },
  glass: {
    base: '#8db7cf',
    trim: '#426073',
    win: '#2f6f91',
    frame: '#cbe1ee',
    cols: 5,
    kind: 'curtain',
  },
  sage_stucco: {
    base: '#c8d6c3',
    trim: '#a4b59d',
    win: '#3d6375',
    frame: '#f3f6f0',
    cols: 3,
    kind: 'stucco',
  },
  coral_stucco: {
    base: '#df9d81',
    trim: '#c47e62',
    win: '#3d5f73',
    frame: '#f8efe6',
    cols: 3,
    kind: 'stucco',
  },
  eco_ind: {
    base: '#9f5744',
    trim: '#69787d',
    win: '#41697c',
    frame: '#49565c',
    cols: 4,
    kind: 'factory',
  },
  retail_podium: {
    base: '#545b63',
    trim: '#3a4047',
    win: '#4e7b8f',
    frame: '#d9cbb6',
    cols: 3,
    kind: 'retail',
  },
};

/**
 * Generates and caches crisp procedural HTML5 Canvas textures at startup (zero external assets):
 * - Painted diorama grain for terrain grass & sandstone cliffs
 * - 10 crisp 256×256 architectural facade textures scaled cleanly by floor count (2/4/6/8 stories)
 *   plus matching per-window night emissive maps
 * - Subtle asphalt & sandstone plaza paving textures
 * - Seamless water ripple texture + bump map
 * - Soft radial contact ambient occlusion shadow decal & drifting cloud shadow sprites
 */
class ProceduralTextureFactory {
  private terrainGrain: THREE.CanvasTexture | null = null;
  private waterAlbedo: THREE.CanvasTexture | null = null;
  private waterBump: THREE.CanvasTexture | null = null;
  private roadSurface: THREE.CanvasTexture | null = null;
  private plazaStone: THREE.CanvasTexture | null = null;
  private contactAO: THREE.CanvasTexture | null = null;
  private cloudShadow: THREE.CanvasTexture | null = null;
  private facadeMaps = new Map<string, THREE.CanvasTexture>();
  private nightEmissiveMaps = new Map<string, THREE.CanvasTexture>();

  private seededRand(seed: number): () => number {
    let s = seed >>> 0;
    return () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }

  private makeCanvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D | null] {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    return [canvas, canvas.getContext('2d')];
  }

  /** Subtle painterly paper/grass stipple texture multiplied with vertex colors on terrain. */
  public getTerrainGrain(): THREE.CanvasTexture {
    if (this.terrainGrain) return this.terrainGrain;
    const size = 128;
    const [canvas, ctx] = this.makeCanvas(size);
    if (ctx) {
      ctx.fillStyle = '#f8f7f2';
      ctx.fillRect(0, 0, size, size);

      const rand = this.seededRand(9101);
      for (let i = 0; i < 420; i++) {
        const x = rand() * size;
        const y = rand() * size;
        const r = 1.5 + rand() * 4.5;
        const bright = rand() > 0.5;
        ctx.fillStyle = bright ? 'rgba(255,255,255,0.08)' : 'rgba(28,45,32,0.07)';
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
      for (let i = 0; i < 240; i++) {
        const x = rand() * size;
        const y = rand() * size;
        ctx.fillStyle = rand() > 0.45 ? 'rgba(40,65,42,0.08)' : 'rgba(255,252,240,0.08)';
        ctx.fillRect(x, y, 1.5, 3);
      }
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    this.terrainGrain = tex;
    return tex;
  }

  /** Subtle weathered slate asphalt grain for Complete Streets. */
  public getRoadSurface(): THREE.CanvasTexture {
    if (this.roadSurface) return this.roadSurface;
    const size = 128;
    const [canvas, ctx] = this.makeCanvas(size);
    if (ctx) {
      ctx.fillStyle = '#4c5664';
      ctx.fillRect(0, 0, size, size);
      const rand = this.seededRand(4409);
      for (let i = 0; i < 650; i++) {
        const x = rand() * size;
        const y = rand() * size;
        ctx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.045)' : 'rgba(15,23,42,0.08)';
        ctx.fillRect(x, y, 2, 2);
      }
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    this.roadSurface = tex;
    return tex;
  }

  /** Warm Mediterranean sandstone paver grid for Pedestrian Plazas & Civic Squares. */
  public getPlazaStone(): THREE.CanvasTexture {
    if (this.plazaStone) return this.plazaStone;
    const size = 128;
    const [canvas, ctx] = this.makeCanvas(size);
    if (ctx) {
      ctx.fillStyle = '#dfd3be';
      ctx.fillRect(0, 0, size, size);
      const rand = this.seededRand(7811);
      const tile = 16;
      for (let r = 0; r < size / tile; r++) {
        const offset = (r % 2) * (tile / 2);
        for (let c = -1; c <= size / tile; c++) {
          const x = c * tile + offset;
          const y = r * tile;
          const shade = (rand() - 0.5) * 14;
          const R = Math.min(255, Math.max(0, 224 + shade));
          const G = Math.min(255, Math.max(0, 211 + shade));
          const B = Math.min(255, Math.max(0, 190 + shade));
          ctx.fillStyle = `rgb(${R | 0},${G | 0},${B | 0})`;
          ctx.fillRect(x + 1, y + 1, tile - 2, tile - 2);
        }
      }
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    this.plazaStone = tex;
    return tex;
  }

  /** Seamless scrolling water shimmer texture. */
  public getWaterAlbedo(): THREE.CanvasTexture {
    if (this.waterAlbedo) return this.waterAlbedo;
    const size = 128;
    const [canvas, ctx] = this.makeCanvas(size);
    if (ctx) {
      ctx.fillStyle = '#2989aa';
      ctx.fillRect(0, 0, size, size);

      const rand = this.seededRand(3344);
      for (let y = 0; y < size; y += 8) {
        ctx.strokeStyle = y % 16 === 0 ? 'rgba(186, 230, 253, 0.22)' : 'rgba(14, 72, 98, 0.16)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        for (let x = 0; x <= size; x += 8) {
          const wy = y + Math.sin((x / size) * Math.PI * 2 + y * 0.25) * 2.4;
          if (x === 0) ctx.moveTo(x, wy);
          else ctx.lineTo(x, wy);
        }
        ctx.stroke();
      }
      for (let i = 0; i < 65; i++) {
        const x = rand() * size;
        const y = rand() * size;
        ctx.fillStyle = 'rgba(224, 242, 254, 0.28)';
        ctx.fillRect(x, y, 4 + rand() * 5, 1.3);
      }
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(6, 6);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    this.waterAlbedo = tex;
    return tex;
  }

  /** Matching greyscale bump map for sunlit wave highlights. */
  public getWaterBump(): THREE.CanvasTexture {
    if (this.waterBump) return this.waterBump;
    const size = 128;
    const [canvas, ctx] = this.makeCanvas(size);
    if (ctx) {
      ctx.fillStyle = '#808080';
      ctx.fillRect(0, 0, size, size);
      for (let y = 0; y < size; y += 8) {
        ctx.strokeStyle = y % 16 === 0 ? 'rgba(240,240,240,0.45)' : 'rgba(40,40,40,0.35)';
        ctx.lineWidth = 3;
        ctx.beginPath();
        for (let x = 0; x <= size; x += 8) {
          const wy = y + Math.sin((x / size) * Math.PI * 2 + y * 0.25) * 2.5;
          if (x === 0) ctx.moveTo(x, wy);
          else ctx.lineTo(x, wy);
        }
        ctx.stroke();
      }
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(6, 6);
    tex.needsUpdate = true;
    this.waterBump = tex;
    return tex;
  }

  /** Crisp 256×256 architectural facade scaled accurately by story count (2, 4, 6, or 8 floors). */
  public getFacadeMap(style: FacadeStyle, stories: StoryCount = 4): THREE.CanvasTexture {
    const cacheKey = `${style}-${stories}`;
    const existing = this.facadeMaps.get(cacheKey);
    if (existing) return existing;

    const pal = FACADE_PALETTES[style];
    const size = 256;
    const [canvas, ctx] = this.makeCanvas(size);
    if (ctx) {
      const seed = style.split('').reduce((a, ch) => a * 31 + ch.charCodeAt(0), 17) + stories * 97;
      const rand = this.seededRand(seed);

      ctx.fillStyle = pal.base;
      ctx.fillRect(0, 0, size, size);

      // Material-specific wall surface craft
      if (pal.kind === 'brick' || pal.kind === 'factory') {
        const brickH = 8;
        const brickW = 20;
        for (let y = 0; y < size; y += brickH) {
          const shift = ((y / brickH) % 2) * (brickW / 2);
          ctx.fillStyle = 'rgba(240, 228, 210, 0.16)';
          ctx.fillRect(0, y, size, 1);
          for (let x = -brickW; x < size; x += brickW) {
            const v = rand();
            ctx.fillStyle = v > 0.6 ? 'rgba(255,220,190,0.08)' : v < 0.3 ? 'rgba(50,20,12,0.12)' : 'rgba(0,0,0,0)';
            ctx.fillRect(x + shift + 1, y + 1, brickW - 2, brickH - 2);
            ctx.fillStyle = 'rgba(240, 228, 210, 0.14)';
            ctx.fillRect(x + shift, y, 1, brickH);
          }
        }
      } else if (pal.kind === 'timber') {
        // Warm Nordic vertical cedar slats
        for (let x = 0; x < size; x += 8) {
          ctx.fillStyle = x % 16 === 0 ? 'rgba(72, 42, 18, 0.14)' : 'rgba(255, 232, 198, 0.09)';
          ctx.fillRect(x, 0, 2, size);
        }
      } else if (pal.kind === 'deco') {
        // Classic SC2000 Art-Deco fluted limestone vertical piers
        const colW = size / pal.cols;
        for (let c = 0; c < pal.cols; c++) {
          const px = c * colW;
          ctx.fillStyle = 'rgba(255,252,245,0.22)';
          ctx.fillRect(px, 0, 5, size);
          ctx.fillStyle = 'rgba(85,72,56,0.16)';
          ctx.fillRect(px + 5, 0, 3, size);
        }
      } else if (pal.kind === 'curtain') {
        // Reflective teal-blue sky sheen gradient across glass wall
        const grad = ctx.createLinearGradient(0, 0, size, size);
        grad.addColorStop(0, 'rgba(224, 244, 255, 0.25)');
        grad.addColorStop(0.45, 'rgba(30, 82, 114, 0.12)');
        grad.addColorStop(0.7, 'rgba(186, 230, 253, 0.26)');
        grad.addColorStop(1, 'rgba(15, 45, 70, 0.18)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, size, size);
      } else {
        // Subtle painterly stucco mottling
        for (let i = 0; i < 280; i++) {
          ctx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.08)' : 'rgba(55,42,32,0.06)';
          ctx.fillRect(rand() * size, rand() * size, 5 + rand() * 14, 4 + rand() * 10);
        }
      }

      const rows = pal.kind === 'retail' ? 1 : stories;
      const cols = pal.cols;
      const rowH = size / rows;
      const colW = size / cols;

      for (let r = 0; r < rows; r++) {
        const y0 = r * rowH;

        // Horizontal floor slab / cornice band
        ctx.fillStyle = pal.trim;
        const bandH = pal.kind === 'curtain' ? Math.max(4, rowH * 0.2) : Math.max(3, rowH * 0.1);
        ctx.fillRect(0, y0, size, bandH);
        ctx.fillStyle = 'rgba(15, 23, 42, 0.16)';
        ctx.fillRect(0, y0 + bandH, size, 2);

        for (let c = 0; c < cols; c++) {
          const x0 = c * colW;
          const padX =
            pal.kind === 'curtain'
              ? 4
              : pal.kind === 'retail'
                ? 10
                : pal.kind === 'deco'
                  ? 11
                  : 10;
          const padTop = pal.kind === 'curtain' ? bandH + 3 : bandH + Math.max(4, rowH * 0.14);
          const padBot = pal.kind === 'curtain' ? 3 : pal.kind === 'retail' ? 14 : Math.max(5, rowH * 0.16);
          const w = colW - padX * 2;
          const h = Math.max(8, rowH - padTop - padBot);

          // Deep recessed window shadow box
          ctx.fillStyle = 'rgba(15, 23, 42, 0.34)';
          ctx.fillRect(x0 + padX - 2, y0 + padTop - 2, w + 4, h + 4);

          // Window glass pane
          ctx.fillStyle = pal.win;
          ctx.fillRect(x0 + padX, y0 + padTop, w, h);

          // Angled sunlit sky reflection
          ctx.fillStyle = pal.kind === 'curtain' ? 'rgba(218, 242, 255, 0.34)' : 'rgba(224, 244, 255, 0.22)';
          ctx.beginPath();
          ctx.moveTo(x0 + padX, y0 + padTop);
          ctx.lineTo(x0 + padX + w * 0.62, y0 + padTop);
          ctx.lineTo(x0 + padX, y0 + padTop + h * 0.58);
          ctx.closePath();
          ctx.fill();

          // Mullion crossbars for architectural crispness
          ctx.fillStyle = pal.frame;
          if (pal.kind === 'factory' || pal.kind === 'brick' || pal.kind === 'stucco') {
            ctx.fillRect(x0 + padX + w * 0.48, y0 + padTop, 2, h);
            if (h > 18) ctx.fillRect(x0 + padX, y0 + padTop + h * 0.52, w, 2);
          } else if (pal.kind === 'curtain') {
            ctx.fillRect(x0 + padX + w * 0.5, y0 + padTop, 1.5, h);
          }

          // Stone lintel & crisp sill
          if (pal.kind !== 'curtain') {
            ctx.fillStyle = pal.frame;
            ctx.fillRect(x0 + padX - 3, y0 + padTop - 4, w + 6, 3);
            ctx.fillRect(x0 + padX - 3, y0 + padTop + h + 1, w + 6, 3);
          }

          // Subtle window box greenery on timber / stucco facades
          if ((pal.kind === 'timber' || pal.kind === 'stucco') && (r + c) % 3 === 0 && h > 14) {
            ctx.fillStyle = '#3c8d4c';
            ctx.fillRect(x0 + padX + 2, y0 + padTop + h - 3, w - 4, 4);
          }
        }
      }
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    this.facadeMaps.set(cacheKey, tex);
    return tex;
  }

  /** Speckled per-window night emissive mask matched to exact story count so towers twinkle crisply! */
  public getNightEmissiveMap(style: FacadeStyle, stories: StoryCount = 4): THREE.CanvasTexture {
    const cacheKey = `${style}-${stories}`;
    const existing = this.nightEmissiveMaps.get(cacheKey);
    if (existing) return existing;

    const pal = FACADE_PALETTES[style];
    const size = 256;
    const [canvas, ctx] = this.makeCanvas(size);
    if (ctx) {
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, size, size);

      const seed = style.split('').reduce((a, ch) => a * 41 + ch.charCodeAt(0), 91) + stories * 131;
      const rand = this.seededRand(seed);
      const rows = pal.kind === 'retail' ? 1 : stories;
      const cols = pal.cols;
      const rowH = size / rows;
      const colW = size / cols;
      const bandH = pal.kind === 'curtain' ? Math.max(4, rowH * 0.2) : Math.max(3, rowH * 0.1);

      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const litChance = pal.kind === 'retail' ? 0.88 : pal.kind === 'curtain' ? 0.55 : 0.62;
          if (rand() > litChance) continue;
          const x0 = c * colW;
          const y0 = r * rowH;
          const padX =
            pal.kind === 'curtain'
              ? 4
              : pal.kind === 'retail'
                ? 10
                : pal.kind === 'deco'
                  ? 11
                  : 10;
          const padTop = pal.kind === 'curtain' ? bandH + 3 : bandH + Math.max(4, rowH * 0.14);
          const padBot = pal.kind === 'curtain' ? 3 : pal.kind === 'retail' ? 14 : Math.max(5, rowH * 0.16);
          const w = colW - padX * 2;
          const h = Math.max(8, rowH - padTop - padBot);

          // Mix of warm golden amber, cozy cream, and occasional soft teal office glow
          const tone = rand();
          ctx.fillStyle =
            pal.kind === 'curtain' && tone > 0.78
              ? '#bae6fd'
              : tone > 0.42
                ? '#ffd27d'
                : '#fff1c9';
          ctx.fillRect(x0 + padX + 2, y0 + padTop + 2, Math.max(4, w - 4), Math.max(4, h - 4));
        }
      }
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    this.nightEmissiveMaps.set(cacheKey, tex);
    return tex;
  }

  /** Soft radial ambient occlusion ground shadow quad texture. */
  public getContactAO(): THREE.CanvasTexture {
    if (this.contactAO) return this.contactAO;
    const size = 64;
    const [canvas, ctx] = this.makeCanvas(size);
    if (ctx) {
      const grad = ctx.createRadialGradient(size / 2, size / 2, 6, size / 2, size / 2, size / 2);
      grad.addColorStop(0, 'rgba(15, 25, 22, 0.36)');
      grad.addColorStop(0.62, 'rgba(15, 25, 22, 0.18)');
      grad.addColorStop(1, 'rgba(15, 25, 22, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    this.contactAO = tex;
    return tex;
  }

  /** Soft organic cloud shadow blob texture that drifts gently over the sunlit city. */
  public getCloudShadow(): THREE.CanvasTexture {
    if (this.cloudShadow) return this.cloudShadow;
    const size = 128;
    const [canvas, ctx] = this.makeCanvas(size);
    if (ctx) {
      ctx.clearRect(0, 0, size, size);
      const puffs = [
        [64, 64, 42],
        [42, 68, 30],
        [88, 66, 28],
        [56, 48, 28],
        [74, 52, 26],
      ];
      for (const [cx, cy, r] of puffs) {
        const grad = ctx.createRadialGradient(cx, cy, 2, cx, cy, r);
        grad.addColorStop(0, 'rgba(16, 36, 44, 0.16)');
        grad.addColorStop(0.65, 'rgba(16, 36, 44, 0.08)');
        grad.addColorStop(1, 'rgba(16, 36, 44, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    this.cloudShadow = tex;
    return tex;
  }
}

export const textureFactory = new ProceduralTextureFactory();

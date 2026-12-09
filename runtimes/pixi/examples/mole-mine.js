// A little game scene in PixiJS 8 with @spritebuddy/pixi: a mole miner walks round a mine with
// the cursor keys. It has a walk for each of eight directions, bumps into the rock walls, and is
// lit through its normal map by whichever lantern is nearest.
//
// The mine is three pictures the same size: the background you see, a collision map you don't,
// and an overlay of the things the mole can walk behind (the lantern posts). On the map, red
// (0xff0000) is solid and each green (0x00ff00) blob is a lantern. Paint your own map and overlay
// over a background the same way and this code works unchanged.
// Needs PixiJS 8's WebGL renderer and a file exported from SpriteBuddy Pro with normal maps.
import * as PIXI from 'pixi.js';
import { spriteBuddy } from '@spritebuddy/pixi';

const SCALE = 1.3; // the mole is drawn a bit bigger than it was exported
const SPEED = 84; // the mole's walking speed, in mine pixels a second
const STRIDE = 1.5; // the walks play this much faster, so the feet keep up with the faster mole
const FEET = 14 * SCALE; // the mole's feet are this far above its frames' pivot
const LANTERN_REACH = 190; // how far a lantern's light carries, in mine pixels
const status = document.getElementById('status');
const asset = (name) => new URL(`./assets/mole-mine/${name}`, import.meta.url).href;

// The canvas is the mine's own size, one canvas pixel per art pixel, shown twice as big. Lit
// sprites are shaded per canvas pixel, so the mole's light bands line up with its pixels.
const background = await PIXI.Assets.load(asset('mine.png'));
const backgroundImage = await loadImage(asset('mine.png'));
const overlayImage = await loadImage(asset('mine_overlay.png'));
background.source.scaleMode = 'nearest';
const { width: WIDTH, height: HEIGHT } = background;
const app = new PIXI.Application();
await app.init({
  width: WIDTH,
  height: HEIGHT,
  background: '#000000',
  antialias: false,
  preference: 'webgl', // lit sprites use a WebGL shader
});
app.canvas.style.width = `${WIDTH * 2}px`;
document.getElementById('stage').append(app.canvas);

// The collision map, read once into an array of pixels.
const map = await readPixels(asset('mine_map.png'));
const red = (x, y) => {
  if (x < 0 || y < 0 || x >= WIDTH || y >= HEIGHT) return true; // the edge of the mine is solid
  const i = (Math.floor(y) * WIDTH + Math.floor(x)) * 4;
  return map[i + 3] > 128 && map[i] > 128 && map[i + 1] < 128;
};
const green = (x, y) => {
  const i = (y * WIDTH + x) * 4;
  return map[i + 3] > 128 && map[i + 1] > 128 && map[i] < 128;
};
const lanterns = findBlobs(green);

// The scene is sorted by y, like a top-down game: the background at the bottom, then the mole
// and the overlay's pieces, each drawn in front of whatever stands further up the screen.
app.stage.sortableChildren = true;
const mine = new PIXI.Sprite(background);
mine.zIndex = -Infinity;
app.stage.addChild(mine);

// The overlay, cut into its separate pieces (here two lanterns, one on a post). Each piece
// stands at its lowest pixel, so the mole walks behind the post when it is further up the screen
// than the post's foot, and in front of it when it is further down.
const overlay = await readPixels(asset('mine_overlay.png'));
const opaque = (x, y) => overlay[(y * WIDTH + x) * 4 + 3] > 0;
const pieces = findBlobs(opaque)
  .filter((blob) => blob.pixels > 8) // stray specks of the overlay are left out
  .map((blob) => {
    const piece = new PIXI.Sprite(overlayPiece(blob));
    piece.position.set(blob.left, blob.top);
    piece.zIndex = blob.bottom;
    app.stage.addChild(piece);
    return piece;
  });

const sb = spriteBuddy(PIXI);
// `load` also loads the normal map the file names (mole_n.png), which lit sprites need.
const sheet = await sb.load(asset('mole.anims.json'));

// The animations as SpriteBuddy exported them, one walk per direction, named after the Mixamo
// clip: mixamo_com_s walks down the screen (towards you), mixamo_com_ne up and to the right.
const WALKS = {
  '0,1': 'mixamo_com_s',
  '-1,1': 'mixamo_com_sw',
  '-1,0': 'mixamo_com_w',
  '-1,-1': 'mixamo_com_nw',
  '0,-1': 'mixamo_com_n',
  '1,-1': 'mixamo_com_ne',
  '1,0': 'mixamo_com_e',
  '1,1': 'mixamo_com_se',
};

// One point light lights the mole. In @spritebuddy/pixi a sprite is lit by one light, so rather
// than one light per lantern, this light sits on whichever lantern is nearest. When another
// lantern becomes the nearest, the light fades out, jumps there and fades back in: sliding it
// across instead would carry it right over the mole's head on the way, which flashes.
// The cel bands are the ones SpriteBuddy Pro's preview used for this art.
const light = sb.light({
  radius: LANTERN_REACH,
  z: 28, // the lanterns hang well above the floor
  color: '#ffb466',
  brightness: 2.4,
  ambient: 0.45,
  size: 0.4,
  bands: sheet.editorLight('mixamo_com_s')?.bands ?? 0,
});
const distance = (lantern) => Math.hypot(lantern.x - mole.x, lantern.y - feetY());
const nearest = () => lanterns.reduce((a, b) => (distance(b) < distance(a) ? b : a));
const SWITCH = 12; // another lantern must be this much nearer, so the light doesn't flip-flop
const FADE = 0.25; // seconds for the light to fade out, or back in, when it changes lantern

// The mole stands on its feet at `feet`; its sprite's origin is the frame pivot, a bit lower.
const mole = sheet.sprite('mixamo_com_s', { light, autoPlay: false, speed: STRIDE });
mole.scale.set(SCALE);
const feet = { x: 250, y: 200 };
const feetY = () => mole.y - FEET;
const place = () => {
  mole.position.set(Math.round(feet.x), Math.round(feet.y + FEET));
  mole.zIndex = feet.y;
};
place();
app.stage.addChild(mole);

// A soft glow on each lantern, added on top of everything, the mole included.
const glowTexture = makeGlow(160);
const glows = lanterns.map((lantern) => {
  const glow = new PIXI.Sprite(glowTexture);
  glow.anchor.set(0.5);
  glow.position.set(lantern.x, lantern.y);
  glow.blendMode = 'add';
  glow.zIndex = Infinity;
  app.stage.addChild(glow);
  return glow;
});
let lit = nearest(); // the lantern the light is on
let fade = 1; // how far the light is faded in: 0 is off, 1 is full
light.set({ x: lit.x, y: lit.y });

/** Whether the mole's feet, a small box round `x, y`, would touch anything red. */
const blocked = (x, y) => {
  for (let dy = -4; dy <= 1; dy++)
    for (let dx = -6; dx <= 6; dx++) if (red(x + dx, y + dy)) return true;
  return false;
};

// Cursor keys walk; two at once walk diagonally.
const held = new Set();
const KEYS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'];
addEventListener('keydown', (e) => {
  if (!KEYS.includes(e.key)) return;
  e.preventDefault(); // don't scroll the page
  held.add(e.key);
});
addEventListener('keyup', (e) => held.delete(e.key));
addEventListener('blur', () => held.clear());

let time = 0;
let diagonalUntil = 0; // when a diagonal walk can turn into a straight one
app.ticker.add((ticker) => {
  const dt = Math.min(ticker.deltaMS, 100) / 1000;
  time += dt;

  const dx = (held.has('ArrowRight') ? 1 : 0) - (held.has('ArrowLeft') ? 1 : 0);
  const dy = (held.has('ArrowDown') ? 1 : 0) - (held.has('ArrowUp') ? 1 : 0);
  if (dx || dy) {
    // Face the way the keys say, even when a wall stops the mole moving that way. Two keys are
    // rarely let go of at the same moment, so a diagonal is kept for a moment after one goes up.
    if (dx && dy) diagonalUntil = time + 0.12;
    const walk = !(dx && dy) && time < diagonalUntil ? mole.animation : WALKS[`${dx},${dy}`];
    if (mole.animation !== walk || !mole.playing) mole.play(walk, mole.player.state.time);
    // Move along x and y separately, so the mole slides along a wall it walks into at an angle.
    const step = (SPEED * dt) / Math.hypot(dx, dy);
    if (!blocked(feet.x + dx * step, feet.y)) feet.x += dx * step;
    if (!blocked(feet.x, feet.y + dy * step)) feet.y += dy * step;
  } else if (mole.playing) {
    mole.seek(0).stop(); // stand still, facing the last way it walked
  }
  place();

  // Move the light to a nearer lantern: fade out, jump, fade back in.
  const target = nearest();
  const moving = target !== lit && distance(target) < distance(lit) - SWITCH;
  fade = Math.min(1, Math.max(0, fade + (moving ? -dt : dt) / FADE));
  if (moving && fade === 0) {
    lit = target;
    light.set({ x: lit.x, y: lit.y });
  }

  // Flicker: change the light whenever you like; it takes effect on the next render.
  const flicker = 0.08 * Math.sin(time * 11) + 0.05 * Math.sin(time * 27 + 1.3);
  light.brightness = (2.4 + 2 * flicker) * fade;
  glows.forEach((glow, i) => (glow.alpha = 0.55 + 1.5 * flicker * (i % 2 ? -1 : 1)));

  showStatus(lit, dx, dy);
});

const NAMES = { s: 'south', n: 'north', e: 'east', w: 'west' };
/** Says which way the mole faces and how far off its lantern is. */
function showStatus(lantern, dx, dy) {
  const facing = mole.animation.replace('mixamo_com_', '');
  const way = [...facing].map((c) => NAMES[c]).join('-');
  const away = Math.round(Math.hypot(lantern.x - feet.x, lantern.y - feet.y));
  const reach = away < LANTERN_REACH ? 'lit by' : 'out of reach of';
  status.textContent = `${dx || dy ? 'Walking' : 'Facing'} ${way}, ${reach} lantern ${lanterns.indexOf(lantern) + 1} (${away} px away)`;
}

/** An image, loaded and decoded. */
async function loadImage(url) {
  const image = new Image();
  image.src = url;
  await image.decode();
  return image;
}

/** An image's RGBA pixels, drawn on a 2D canvas. */
async function readPixels(url) {
  const image = await loadImage(url);
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(image, 0, 0);
  return ctx.getImageData(0, 0, image.width, image.height).data;
}

/**
 * One piece of the overlay as a texture. Its pixels are taken from the background through the
 * overlay's shape, so the piece always matches the background, even after the background is
 * repainted (darker, say) and the overlay isn't.
 */
function overlayPiece({ left, top, right, bottom }) {
  const canvas = document.createElement('canvas');
  canvas.width = right - left + 1;
  canvas.height = bottom - top + 1;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(backgroundImage, -left, -top);
  ctx.globalCompositeOperation = 'destination-in';
  ctx.drawImage(overlayImage, -left, -top);
  const texture = PIXI.Texture.from(canvas);
  texture.source.scaleMode = 'nearest';
  return texture;
}

/**
 * Each separate blob of pixels where `inside(x, y)` is true: its middle (`x`, `y`) and its
 * edges (`left`, `top`, `right`, `bottom`), and how many `pixels` it has.
 */
function findBlobs(inside) {
  const seen = new Uint8Array(WIDTH * HEIGHT);
  const blobs = [];
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) {
      if (seen[y * WIDTH + x] || !inside(x, y)) continue;
      // Flood fill from here, adding up the blob's pixels.
      let sx = 0;
      let sy = 0;
      let n = 0;
      const box = { left: x, top: y, right: x, bottom: y };
      const todo = [[x, y]];
      seen[y * WIDTH + x] = 1;
      while (todo.length) {
        const [px, py] = todo.pop();
        sx += px;
        sy += py;
        n++;
        box.left = Math.min(box.left, px);
        box.right = Math.max(box.right, px);
        box.top = Math.min(box.top, py);
        box.bottom = Math.max(box.bottom, py);
        for (const [nx, ny] of [
          [px + 1, py],
          [px - 1, py],
          [px, py + 1],
          [px, py - 1],
        ]) {
          if (nx < 0 || ny < 0 || nx >= WIDTH || ny >= HEIGHT) continue;
          if (seen[ny * WIDTH + nx] || !inside(nx, ny)) continue;
          seen[ny * WIDTH + nx] = 1;
          todo.push([nx, ny]);
        }
      }
      blobs.push({ x: Math.round(sx / n), y: Math.round(sy / n), pixels: n, ...box });
    }
  }
  return blobs;
}

/** A round, soft, warm glow `size` pixels across, drawn on a 2D canvas. */
function makeGlow(size) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const r = size / 2;
  const gradient = ctx.createRadialGradient(r, r, 0, r, r, r);
  gradient.addColorStop(0, 'rgba(255, 170, 80, 0.5)');
  gradient.addColorStop(0.35, 'rgba(255, 130, 50, 0.16)');
  gradient.addColorStop(1, 'rgba(255, 110, 40, 0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);
  return PIXI.Texture.from(canvas);
}

window.moleMineExample = { mole, feet, light, lanterns, pieces, blocked, lit: () => lit }; // for the repo's tests

// A dark pirate ship's cabin in PixiJS 8 with @spritebuddy/pixi, lit only by its candles and the
// moonlight through its portholes. Every character and prop is lit in real time through the
// normal map SpriteBuddy Pro exported, from whichever side the light is on: walk the Bomb Guy
// past a candle and watch the flame light one side of him, then the other. Now and then lightning
// flashes through the portholes, and a bomb (B) lights the whole cabin for a moment.
// Art: Pirate Bomb by Pixel Frog (CC0), https://pixelfrog-assets.itch.io/pirate-bomb
// Needs PixiJS 8's WebGL renderer and a file exported from SpriteBuddy Pro with normal maps.
import * as PIXI from 'pixi.js';
import { spriteBuddy } from '@spritebuddy/pixi';

const TILE = 64;
// The cabin, one character per 64 px tile: # is wall, - a plank platform you can jump up
// through, . is open cabin. The walls and the back wall pick their tiles from their neighbours.
const MAP = [
  '##############',
  '#............#',
  '#............#',
  '#............#',
  '#............#',
  '#....---.....#',
  '#.........####',
  '##############',
];
const WIDTH = MAP[0].length * TILE;
const HEIGHT = MAP.length * TILE;

// The room is very dark: this little light reaches everything, lit or not. All the rest of the
// light comes from the light sources below.
const AMBIENT = 0.06;
const NIGHT = [0.025, 0.025, 0.05]; // the colour of the dark, for the walls

const RUN = 190; // the Bomb Guy's running speed, in pixels a second
const JUMP = 620; // his take-off speed
const GRAVITY = 1500;
const FUSE = 2; // seconds before a bomb goes off
const status = document.getElementById('status');
const asset = (name) => new URL(`./assets/pirate-room/${name}`, import.meta.url).href;

const app = new PIXI.Application();
await app.init({
  width: WIDTH,
  height: HEIGHT,
  background: '#000000',
  antialias: false,
  preference: 'webgl', // lit sprites use a WebGL shader
});
document.getElementById('stage').append(app.canvas);

const sb = spriteBuddy(PIXI);
// `load` also loads the normal map the file names (pirate_pack_n.png), which lit sprites need.
const [sheet, tiles] = await Promise.all([
  sb.load(asset('pirate_pack.anims.json')),
  PIXI.Assets.load(asset('tiles.png')),
]);
tiles.source.scaleMode = 'nearest';

// Layers, back to front: the cabin's walls, the darkness over them (a light map, multiplied),
// the moonbeams, then the lit props and characters, then things that glow.
const scene = new PIXI.Container();
app.stage.addChild(scene);
const walls = scene.addChild(new PIXI.Container());
const darkness = scene.addChild(new PIXI.Sprite());
const beams = scene.addChild(new PIXI.Container());
const props = scene.addChild(new PIXI.Container());
const actors = scene.addChild(new PIXI.Container());
const glows = scene.addChild(new PIXI.Container());
beams.blendMode = 'add';
glows.blendMode = 'add';

buildCabin();

// ---------------------------------------------------------------------------------------------
// Light sources. Each is a point light: where it is, its colour, how far it reaches and how
// bright it is. Change them whenever you like; everything is lit from them on the next frame.
// ---------------------------------------------------------------------------------------------
const sources = [];
const addSource = (source) => (sources.push({ z: 40, ...source }), sources.at(-1));

// The portholes, with moonlight streaming in. Lightning makes them flash.
const MOON = 0x7d9cff;
const portholes = [250, 640].map((x) => {
  const frame = place(lit('7-Objects_Window'), x, 205);
  // Moonbeams fall from the porthole, drawn twice: faintly in the air, and into the light map.
  const beam = corner(unlit('7-Objects_Window Light'), x - 20, 165, beams);
  beam.tint = MOON;
  const light = addSource({ x, y: 175, z: 30, color: MOON, radius: 300, brightness: 0.6 });
  return { frame, beam, light };
});

// Candles: on the table, on the plank platform and on the barrel. Each flickers on its own.
const table = place(lit('7-Objects_Table'), 330, 448);
place(lit('7-Objects_Chair'), 266, 448);
place(lit('7-Objects_Bottles'), 355, 320);
const barrel = place(lit('7-Objects_Barrel'), 780, 384);
place(lit('7-Objects_Skull'), 690, 384);
place(lit('7-Objects_ChainBig'), 112, 64, props, true);
place(lit('7-Objects_ChainSmall'), 540, 64, props, true);
place(lit('7-Objects_ChainBig'), 760, 64, props, true);
const door = place(lit('7-Objects_Closed'), 150, 448);
const candles = [
  [330, top(table)],
  [470, 320],
  [780, top(barrel)],
].map(([x, y], i) => {
  const candle = place(unlit('7-Objects_Candle'), x, y + 2, props); // a flame isn't lit: it shines
  const halo = unlit('7-Objects_Candle Light');
  place(halo, x, y + 13, glows);
  halo.alpha = 0.35;
  const light = addSource({ x, y: y - 26, z: 24, color: 0xffa64d, radius: 200, brightness: 1.5 });
  return { candle, halo, light, seed: i * 2.3 };
});

// The bomb's fuse and its explosion are lights too, made when a bomb is dropped.
let bomb = null;

// ---------------------------------------------------------------------------------------------
// Characters: the Bomb Guy you play, and a bald pirate on patrol.
// ---------------------------------------------------------------------------------------------
const player = lit('1-Player-Bomb Guy_Door-out', actors);
const me = { x: 150, y: 448, vx: 0, vy: 0, ground: true, facing: 1, busy: 'door' };
once(player, () => {
  me.busy = null;
  player.play('1-Player-Bomb Guy_Idle');
});
door.play('7-Objects_Opening');
once(door, () => door.play('7-Objects_Closing') && once(door, () => door.play('7-Objects_Closed')));

const pirate = lit('2-Enemy-Bold Pirate_Run', actors);
const patrol = { x: 600, y: 448, from: 420, to: 600, dir: -1, wait: 0, hurt: false };

// ---------------------------------------------------------------------------------------------
// Lighting. The walls are lit by a light map: darkness, with a soft pool of colour added for
// each source, multiplied over them. The sprites are lit through their normal maps: each has
// its own light, set every frame to stand for all the sources at once, coming from the way the
// most light comes from, as bright and as coloured as they are together. A lit sprite in
// @spritebuddy/pixi takes one light, and this is how one light shows many.
// ---------------------------------------------------------------------------------------------
const lightMap = PIXI.RenderTexture.create({ width: WIDTH, height: HEIGHT });
darkness.texture = lightMap;
darkness.blendMode = 'multiply';
const pools = new PIXI.Container();
const poolTexture = makePool(256);
const mapBeams = new PIXI.Container();
for (const { beam } of portholes) {
  const copy = unlit('7-Objects_Window Light');
  copy.position.copyFrom(beam.position);
  copy.tint = MOON;
  copy.alpha = 0.8;
  mapBeams.addChild(copy);
}
pools.addChild(mapBeams);
mapBeams.blendMode = 'add';

function drawLightMap() {
  while (pools.children.length < sources.length + 1) {
    const pool = new PIXI.Sprite(poolTexture);
    pool.anchor.set(0.5);
    pool.blendMode = 'add';
    pools.addChild(pool);
  }
  pools.children.forEach((pool, i) => {
    if (pool === mapBeams) return;
    const source = sources[i - 1];
    pool.visible = !!source && source.brightness > 0;
    if (!pool.visible) return;
    pool.position.set(source.x, source.y);
    pool.width = pool.height = source.radius * 2;
    pool.tint = source.color;
    pool.alpha = Math.min(1, source.brightness * 0.45);
  });
  app.renderer.render({
    container: pools,
    target: lightMap,
    clear: true,
    clearColor: [...NIGHT, 1],
  });
}

/** Sets a lit sprite's own light to stand for every source, as seen from (`x`, `y`). */
function shine(light, x, y) {
  let total = 0;
  let r = 0;
  let g = 0;
  let b = 0;
  let dx = 0;
  let dy = 0;
  let dz = 0;
  for (const s of sources) {
    const ex = s.x - x;
    const ey = s.y - y;
    const fade = Math.max(0, 1 - Math.hypot(ex, ey) / s.radius);
    const amount = fade * fade * s.brightness; // the same falloff as a lit sprite's own light
    if (amount <= 0) continue;
    const length = Math.hypot(ex, ey, s.z);
    dx += (ex / length) * amount;
    dy += (ey / length) * amount;
    dz += (s.z / length) * amount;
    r += ((s.color >> 16) & 255) * amount;
    g += ((s.color >> 8) & 255) * amount;
    b += (s.color & 255) * amount;
    total += amount;
  }
  if (total === 0) return void (light.brightness = 0);
  // The light stands a little way off toward where the light comes from, so it falls across the
  // sprite from that side, and its radius is too big to fade over the sprite.
  const length = Math.hypot(dx, dy, dz);
  const color =
    (Math.round(r / total) << 16) | (Math.round(g / total) << 8) | Math.round(b / total);
  light.set({
    x: x + (dx / length) * 80,
    y: y + (dy / length) * 80,
    z: Math.max(12, (dz / length) * 80),
    color,
    brightness: 2.2 * total,
  });
}

// ---------------------------------------------------------------------------------------------
// The game loop.
// ---------------------------------------------------------------------------------------------
const held = new Set();
const KEYS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', ' ', 'b', 'B'];
addEventListener('keydown', (e) => {
  if (!KEYS.includes(e.key)) return;
  e.preventDefault(); // don't scroll the page
  if (!e.repeat && (e.key === ' ' || e.key === 'ArrowUp')) jump();
  if (!e.repeat && (e.key === 'b' || e.key === 'B')) dropBomb();
  held.add(e.key);
});
addEventListener('keyup', (e) => held.delete(e.key));
addEventListener('blur', () => held.clear());

let time = 0;
let nextLightning = 3; // the first flash comes soon, then every few seconds
let lightningAt = -10;
let shake = 0;
app.ticker.add((ticker) => {
  const dt = Math.min(ticker.deltaMS, 100) / 1000;
  time += dt;
  movePlayer(dt);
  movePirate(dt);
  updateBomb(dt);
  flicker();
  if (time > nextLightning) lightning();

  // Shake the cabin after an explosion.
  shake = Math.max(0, shake - dt * 3);
  scene.position.set(
    Math.round((Math.random() - 0.5) * 14 * shake),
    Math.round((Math.random() - 0.5) * 14 * shake),
  );

  for (const sprite of [...props.children, ...actors.children]) {
    if (sprite.light)
      shine(sprite.light, sprite.x + sprite.lightOffset.x, sprite.y + sprite.lightOffset.y);
  }
  drawLightMap();
  showStatus();
});

function flicker() {
  for (const { light, halo, seed } of candles) {
    const f = 0.09 * Math.sin(time * 9 + seed) + 0.06 * Math.sin(time * 23 + seed * 3);
    light.brightness = 1.5 + 3 * f;
    halo.alpha = 0.3 + 1.5 * f;
  }
  // Lightning: a bright flash, a second one a moment later, and a slow fade.
  const t = time - lightningAt;
  const flash = t < 0 ? 0 : Math.exp(-t * 7) + (t > 0.22 ? 0.8 * Math.exp(-(t - 0.22) * 4) : 0);
  for (const { light, beam } of portholes) {
    light.brightness = 0.6 + 6 * flash;
    light.radius = 300 + 400 * Math.min(1, flash);
    light.color = flash > 0.15 ? 0xdde6ff : MOON;
    beam.alpha = 0.35 + 0.65 * Math.min(1, flash);
  }
  mapBeams.alpha = Math.min(1, 0.5 + flash);
}

/** Lightning flashes through the portholes. */
function lightning() {
  lightningAt = time;
  nextLightning = time + 5 + Math.random() * 5;
}

function jump() {
  if (!me.ground || me.busy) return;
  me.vy = -JUMP;
  me.ground = false;
}

function movePlayer(dt) {
  const dir = me.busy ? 0 : (held.has('ArrowRight') ? 1 : 0) - (held.has('ArrowLeft') ? 1 : 0);
  if (dir) me.facing = dir;
  me.vx = dir * RUN;

  // Across, stopping at walls; then down, landing on walls and (only from above) platforms.
  const x = me.x + me.vx * dt;
  if (!solid(x + 12 * Math.sign(me.vx), me.y - 4) && !solid(x + 12 * Math.sign(me.vx), me.y - 40)) {
    me.x = x;
  }
  me.vy += GRAVITY * dt;
  const y = me.y + me.vy * dt;
  const wasGround = me.ground;
  me.ground = false;
  if (me.vy >= 0) {
    const floor = Math.floor(y / TILE) * TILE; // the top of the tile the feet would be in
    // Platforms only hold him when his feet were above them, so he jumps up through them.
    const standing = [me.x - 10, me.x + 10].some(
      (fx) => solid(fx, y) || (platform(fx, y) && me.y <= floor + 1),
    );
    if (standing) {
      me.y = floor;
      me.vy = 0;
      me.ground = true;
    } else me.y = y;
  } else if (solid(me.x, y - 44)) {
    me.vy = 0; // bumped his head
  } else me.y = y;

  if (!me.busy) {
    let anim = '1-Player-Bomb Guy_Idle';
    if (!me.ground) anim = me.vy < 0 ? '1-Player-Bomb Guy_Jump' : '1-Player-Bomb Guy_Fall';
    else if (!wasGround) anim = '1-Player-Bomb Guy_Ground';
    else if (dir) anim = '1-Player-Bomb Guy_Run';
    else if (player.animation === '1-Player-Bomb Guy_Ground' && player.playing) anim = null;
    if (anim === '1-Player-Bomb Guy_Ground')
      once(player, () => player.play('1-Player-Bomb Guy_Idle'));
    if (anim && player.animation !== anim) player.play(anim);
  }
  player.position.set(Math.round(me.x), Math.round(me.y));
  player.scale.x = me.facing; // flipped sprites are lit from the right side too
}

function movePirate(dt) {
  if (patrol.hurt) return;
  if (patrol.wait > 0) {
    patrol.wait -= dt;
    if (patrol.wait <= 0) pirate.play('2-Enemy-Bold Pirate_Run');
  } else {
    patrol.x += patrol.dir * 70 * dt;
    if (patrol.x < patrol.from || patrol.x > patrol.to) {
      patrol.x = Math.max(patrol.from, Math.min(patrol.to, patrol.x));
      patrol.dir = -patrol.dir;
      patrol.wait = 1.6;
      pirate.play('2-Enemy-Bold Pirate_Idle');
    }
  }
  pirate.position.set(Math.round(patrol.x), patrol.y);
  pirate.scale.x = patrol.dir;
}

/** Drops a lit bomb at the Bomb Guy's feet: its fuse sparks, then it goes off. */
function dropBomb() {
  if (bomb || me.busy) return;
  const x = Math.round(me.x + me.facing * 22);
  const sprite = place(lit('7-Objects_Bomb-On', actors), x, me.y, actors);
  const fuse = addSource({ x, y: top(sprite), z: 20, color: 0xff7a2a, radius: 130, brightness: 1 });
  bomb = { sprite, x, y: me.y, fuse, timer: FUSE, flash: null };
}

function updateBomb(dt) {
  if (!bomb) return;
  bomb.timer -= dt;
  if (!bomb.flash) {
    bomb.fuse.brightness = 0.9 + 0.5 * Math.random(); // sparks
    if (bomb.timer > 0) return;
    // Bang: the bomb becomes the explosion, which shines rather than being lit.
    const { x, y } = bomb;
    bomb.sprite.destroy();
    bomb.sprite = place(unlit('7-Objects_Bomb Explotion'), x, y + 20, glows); // round the bomb
    once(bomb.sprite, () => (bomb.sprite.visible = false));
    bomb.fuse.brightness = 0;
    bomb.flash = addSource({ x, y: y - 30, z: 50, color: 0xffc070, radius: 560, brightness: 8 });
    bomb.age = 0;
    shake = 1;
    if (Math.abs(patrol.x - x) < 140 && !patrol.hurt) {
      patrol.hurt = true;
      pirate.play('2-Enemy-Bold Pirate_Hit');
      once(pirate, () => ((patrol.hurt = false), pirate.play('2-Enemy-Bold Pirate_Run')));
    }
    return;
  }
  bomb.age += dt;
  bomb.flash.brightness = 8 * Math.exp(-bomb.age * 3);
  if (bomb.age > 1.6) {
    sources.splice(sources.indexOf(bomb.flash), 1);
    sources.splice(sources.indexOf(bomb.fuse), 1);
    bomb.sprite.destroy();
    bomb = null;
  }
}

function showStatus() {
  const { light } = player;
  const level =
    light.brightness < 0.15 ? 'in the dark' : light.brightness < 1 ? 'in dim light' : 'lit up';
  status.textContent = `←/→ run, Space jumps, B drops a bomb. The Bomb Guy is ${level}.`;
}

// ---------------------------------------------------------------------------------------------
// Helpers.
// ---------------------------------------------------------------------------------------------

/** A sprite lit through its normal map by a light of its own, which `shine` sets every frame. */
function lit(animation, parent = props) {
  const light = sb.light({ radius: 100000, ambient: AMBIENT, size: 0.5, brightness: 0 });
  const sprite = sheet.sprite(animation, { light });
  // Where the sprite is lit from: about the middle of its first frame, above its feet.
  sprite.lightOffset = { x: 0, y: -box(animation).h / 2 };
  parent.addChild(sprite);
  return sprite;
}

/** A sprite that isn't lit, for things that shine: flames, moonbeams, explosions. */
function unlit(animation) {
  return sheet.sprite(animation);
}

/**
 * Puts a sprite's art (not its frame) with its bottom middle at (`x`, `y`), or with its top
 * middle there when `hang` is set, like a chain from the ceiling.
 */
function place(sprite, x, y, parent = props, hang = false) {
  const { left, top, w, h } = box(sprite.animation);
  sprite.position.set(Math.round(x - left - w / 2), Math.round(y - (hang ? top : top + h)));
  if (sprite.parent !== parent) parent.addChild(sprite);
  return sprite;
}

/** Puts a sprite's art with its top left corner at (`x`, `y`). */
function corner(sprite, x, y, parent = props) {
  const { left, top } = box(sprite.animation);
  sprite.position.set(x - left, y - top);
  parent.addChild(sprite);
  return sprite;
}

/** The top of a placed sprite's art. */
function top(sprite) {
  return sprite.y + box(sprite.animation).top;
}

/** Where an animation's first frame has art, relative to the sprite's origin (its pivot). */
function box(animation) {
  const def = sheet.file.animations.find((a) => a.name === animation);
  const frame = sheet.file.frames[def.frames[0].frame];
  const trim = frame.trim ?? { x: 0, y: 0 };
  return {
    left: trim.x - frame.pivot.x,
    top: trim.y - frame.pivot.y,
    w: frame.rect.w,
    h: frame.rect.h,
  };
}

/** Calls `done` once, when `sprite`'s animation reaches its last frame and that frame ends. */
function once(sprite, done) {
  const animation = sprite.animation;
  const frames = sheet.file.animations.find((a) => a.name === animation).frames.length;
  sprite.onFrame = (i) => {
    if (sprite.animation !== animation) return void (sprite.onFrame = null);
    if (i === frames - 1) {
      sprite.onFrame = (j) => {
        if (j !== 0) return;
        sprite.onFrame = null;
        done();
      };
    }
  };
  return true;
}

function cell(x, y) {
  const row = MAP[Math.floor(y / TILE)];
  return row?.[Math.floor(x / TILE)] ?? '#';
}
function solid(x, y) {
  return cell(x, y) === '#';
}
function platform(x, y) {
  return cell(x, y) === '-';
}

/** Lays the cabin's tiles: back wall everywhere open, walls and platforms over it. */
function buildCabin() {
  const tile = (col, row) =>
    new PIXI.Texture({
      source: tiles.source,
      frame: new PIXI.Rectangle(col * TILE, row * TILE, TILE, TILE),
    });
  const wall = (c, r) => (MAP[r]?.[c] ?? '#') === '#';
  MAP.forEach((line, r) => {
    [...line].forEach((ch, c) => {
      const at = (texture) => {
        const s = new PIXI.Sprite(texture);
        s.position.set(c * TILE, r * TILE);
        walls.addChild(s);
      };
      if (ch === '#') {
        // A wall shows bricks on each side that faces the cabin.
        const up = !wall(c, r - 1);
        const down = !wall(c, r + 1);
        const left = !wall(c - 1, r);
        const right = !wall(c + 1, r);
        const col = left ? 0 : right ? 2 : 1;
        if (up) at(tile(col, 0));
        else if (down) at(tile(col, 2));
        else if (left || right) at(tile(col, 1));
        else if (!wall(c + 1, r + 1)) at(tile(0, 3));
        else if (!wall(c - 1, r + 1)) at(tile(1, 3));
        else if (!wall(c + 1, r - 1)) at(tile(0, 4));
        else if (!wall(c - 1, r - 1)) at(tile(1, 4));
        else at(tile(1, 1));
        return;
      }
      // The back wall, shaded where it meets the walls.
      const col = wall(c - 1, r) ? 3 : wall(c + 1, r) ? 5 : 4;
      const row = wall(c, r - 1) ? 0 : wall(c, r + 1) ? 2 : 1;
      at(tile(col, row));
      if (ch === '-') {
        // Plank platforms: ends and middles.
        const l = line[c - 1] === '-';
        const rt = line[c + 1] === '-';
        at(l && rt ? tile(5, 3) : rt ? tile(4, 3) : l ? tile(4, 4) : tile(5, 4));
      }
    });
  });
}

/** A soft round pool of light, white, fading out like a point light: (1 - d / r)². */
function makePool(size) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const r = size / 2;
  const gradient = ctx.createRadialGradient(r, r, 0, r, r, r);
  for (let i = 0; i <= 10; i++) {
    const f = 1 - i / 10;
    gradient.addColorStop(i / 10, `rgba(255, 255, 255, ${f * f})`);
  }
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);
  return PIXI.Texture.from(canvas);
}

window.pirateRoomExample = {
  player,
  pirate,
  me,
  patrol,
  sources,
  portholes,
  candles,
  lightning,
  dropBomb,
  bomb: () => bomb,
}; // for the repo's tests

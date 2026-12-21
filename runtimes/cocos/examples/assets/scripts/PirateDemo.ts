import * as cc from 'cc';
import {
  _decorator,
  Color,
  Component,
  EventKeyboard,
  gfx,
  ImageAsset,
  Input,
  input,
  KeyCode,
  Label,
  Material,
  Node,
  Rect,
  resources,
  Sprite,
  SpriteFrame,
  Texture2D,
  UITransform,
} from 'cc';
import {
  spriteBuddy,
  type SpriteBuddyLight,
  type SpriteBuddySheet,
  type SpriteBuddySprite,
} from '@spritebuddy/cocos';
import { statusLine } from './status';
const { ccclass } = _decorator;

const TILE = 64;
/**
 * The cabin, one character per 64 px tile: # is wall, - a plank platform you can jump up
 * through, . is open cabin. The walls and the back wall pick their tiles from their neighbours.
 */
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
const WIDTH = MAP[0]!.length * TILE;
const HEIGHT = MAP.length * TILE;

/** The room is very dark: this little light reaches everything. */
const AMBIENT = 0.06;
const NIGHT = [0.06, 0.06, 0.1];
const MOON = 0x7d9cff;
const FLASH = 0xdde6ff;
const CANDLE = 0xffa64d;

const RUN = 190; // the Bomb Guy's running speed, in pixels a second
const JUMP = 620; // his take-off speed
const GRAVITY = 1500;
const FUSE = 2; // seconds before a bomb goes off
/** The light map's cells, in pixels: the walls' light is worked out this coarsely, then smoothed. */
const CELL = 8;

/** A light source, in the map's coordinates: x right and y down from its top left. */
interface Source {
  x: number;
  y: number;
  z: number;
  color: number;
  radius: number;
  brightness: number;
}

/** A sprite in the cabin, with where it stands in the map's coordinates. */
interface Thing {
  sprite: SpriteBuddySprite;
  /** Its own light, set every frame to stand for all the sources; null when it isn't lit. */
  light: SpriteBuddyLight | null;
  x: number;
  y: number;
}

/**
 * A dark pirate ship's cabin, lit only by its candles and the moonlight through its portholes.
 * Every character and prop is lit in real time through the normal map SpriteBuddy Pro exported,
 * from whichever side the light is on: walk the Bomb Guy past a candle and watch it light one side
 * of him, then the other. Now and then lightning flashes through the portholes, and a bomb (B)
 * lights the whole cabin for a moment. The arrow keys run; Space or Up jumps.
 *
 * A lit sprite takes one light, so each gets a light of its own, set every frame to stand for all
 * the sources at once (see `shine`). The walls have no normal map: a small light map, worked out
 * here every frame, is multiplied over them.
 * Art: Pirate Bomb by Pixel Frog (CC0), https://pixelfrog-assets.itch.io/pirate-bomb
 */
@ccclass('PirateDemo')
export class PirateDemo extends Component {
  private sb = spriteBuddy(cc);
  private sheet: SpriteBuddySheet | null = null;
  private effect: unknown = null;
  private layers: Record<'walls' | 'beams' | 'props' | 'actors' | 'glows', Node> | null = null;
  private things: Thing[] = [];
  private sources: Source[] = [];
  private portholes: { beam: Thing; light: Source }[] = [];
  private candles: { halo: Thing; light: Source; seed: number }[] = [];
  private player: Thing | null = null;
  private pirate: Thing | null = null;
  private me = { x: 150, y: 448, vy: 0, ground: true, facing: 1, busy: true };
  private patrol = { x: 600, from: 420, to: 600, dir: -1, wait: 0, hurt: false };
  private bomb: {
    thing: Thing;
    x: number;
    y: number;
    fuse: Source;
    timer: number;
    flash: Source | null;
    age: number;
  } | null = null;
  private keys = new Set<KeyCode>();
  private time = 0;
  private nextLightning = 3; // the first flash comes soon, then every few seconds
  private lightningAt = -10;
  private shake = 0;
  private lightMap: { texture: Texture2D; data: Uint8Array; w: number; h: number } | null = null;
  private additive: Material | null = null;
  private status: Label | null = null;

  async start() {
    const [sheet, effect, tiles] = await Promise.all([
      this.sb.load('pirate/pirate.anims'),
      this.sb.loadEffect(),
      new Promise<ImageAsset>((resolve, reject) =>
        resources.load('pirate/tiles', ImageAsset, (err, asset) =>
          err ? reject(err) : resolve(asset),
        ),
      ),
    ]);
    this.sheet = sheet;
    this.effect = effect;
    this.additive = blended(gfx.BlendFactor.SRC_ALPHA, gfx.BlendFactor.ONE);

    // Layers, back to front.
    const layer = (name: string) => {
      const node = new Node(name);
      node.layer = this.node.layer;
      this.node.addChild(node);
      return node;
    };
    this.layers = {
      walls: layer('Walls'),
      beams: layer('Beams'),
      props: layer('Props'),
      actors: layer('Actors'),
      glows: layer('Glows'),
    };
    this.buildCabin(tiles);
    this.makeLightMap();

    // The portholes, with moonlight streaming in. Lightning makes them flash.
    for (const x of [250, 640]) {
      this.place(this.add('7-Objects_Window', 'props', true), x, 205);
      const beam = this.corner(this.add('7-Objects_Window Light', 'beams', false), x - 20, 165);
      const light = this.addSource({ x, y: 175, z: 30, color: MOON, radius: 320, brightness: 0.9 });
      this.portholes.push({ beam, light });
    }

    // Candles: on the table, on the plank platform and on the barrel. Each flickers on its own.
    const table = this.place(this.add('7-Objects_Table', 'props', true), 330, 448);
    this.place(this.add('7-Objects_Chair', 'props', true), 266, 448);
    this.place(this.add('7-Objects_Bottles', 'props', true), 355, 320);
    const barrel = this.place(this.add('7-Objects_Barrel', 'props', true), 780, 384);
    this.place(this.add('7-Objects_Skull', 'props', true), 690, 384);
    this.place(this.add('7-Objects_ChainBig', 'props', true), 112, 64, true);
    this.place(this.add('7-Objects_ChainSmall', 'props', true), 540, 64, true);
    this.place(this.add('7-Objects_ChainBig', 'props', true), 760, 64, true);
    const door = this.place(this.add('7-Objects_Closed', 'props', true), 150, 448);
    const spots = [
      [330, this.top(table)],
      [470, 320],
      [780, this.top(barrel)],
    ];
    spots.forEach(([x, y], i) => {
      // A flame isn't lit: it shines.
      this.place(this.add('7-Objects_Candle', 'props', false), x!, y! + 2);
      const halo = this.corner(
        this.add('7-Objects_Candle Light', 'glows', false),
        x! - 29,
        y! - 45,
      );
      const light = this.addSource({
        x: x!,
        y: y! - 26,
        z: 24,
        color: CANDLE,
        radius: 220,
        brightness: 1.5,
      });
      this.candles.push({ halo, light, seed: i * 2.3 });
    });

    // The Bomb Guy you play: he comes out of the door first.
    const player = (this.player = this.add('1-Player-Bomb Guy_Door-out', 'actors', true));
    this.whenDone(player, () => {
      this.me.busy = false;
      player.sprite.play('1-Player-Bomb Guy_Idle');
    });
    door.sprite.play('7-Objects_Opening');
    this.whenDone(door, () => {
      door.sprite.play('7-Objects_Closing');
      this.whenDone(door, () => door.sprite.play('7-Objects_Closed'));
    });

    // A bald pirate on patrol, in and out of the light.
    this.pirate = this.add('2-Enemy-Bold Pirate_Run', 'actors', true);

    this.status = statusLine(this.node, 'Arrows run, Space jumps, B drops a bomb');
    input.on(Input.EventType.KEY_DOWN, this.onKeyDown, this);
    input.on(Input.EventType.KEY_UP, this.onKeyUp, this);
  }

  onDestroy() {
    input.off(Input.EventType.KEY_DOWN, this.onKeyDown, this);
    input.off(Input.EventType.KEY_UP, this.onKeyUp, this);
  }

  private onKeyDown(event: EventKeyboard) {
    this.keys.add(event.keyCode);
    if (event.keyCode === KeyCode.SPACE || event.keyCode === KeyCode.ARROW_UP) this.jump();
    if (event.keyCode === KeyCode.KEY_B) this.dropBomb();
  }

  private onKeyUp(event: EventKeyboard) {
    this.keys.delete(event.keyCode);
  }

  update(dt: number) {
    if (!this.player || !this.pirate) return;
    dt = Math.min(dt, 0.1);
    this.time += dt;
    this.movePlayer(dt);
    this.movePirate(dt);
    this.updateBomb(dt);
    this.flicker();
    if (this.time > this.nextLightning) this.lightning();

    // Shake the cabin after an explosion.
    this.shake = Math.max(0, this.shake - dt * 3);
    for (const node of Object.values(this.layers!)) {
      node.setPosition(
        (Math.random() - 0.5) * 14 * this.shake,
        (Math.random() - 0.5) * 14 * this.shake,
      );
    }
    for (const thing of this.things) if (thing.light) this.shine(thing);
    this.drawLightMap();
  }

  /** Lightning flashes through the portholes. */
  lightning() {
    this.lightningAt = this.time;
    this.nextLightning = this.time + 5 + Math.random() * 5;
  }

  private flicker() {
    const t = this.time;
    for (const { light, halo, seed } of this.candles) {
      const f = 0.09 * Math.sin(t * 9 + seed) + 0.06 * Math.sin(t * 23 + seed * 3);
      light.brightness = 1.5 + 3 * f;
      this.tint(halo, 0xffffff, 0.3 + 1.5 * f);
    }
    // Lightning: a bright flash, a second one a moment later, and a slow fade.
    const since = t - this.lightningAt;
    const flash =
      since < 0
        ? 0
        : Math.exp(-since * 7) + (since > 0.22 ? 0.8 * Math.exp(-(since - 0.22) * 4) : 0);
    for (const { light, beam } of this.portholes) {
      light.brightness = 0.9 + 5 * flash;
      light.radius = 320 + 400 * Math.min(1, flash);
      light.color = flash > 0.15 ? FLASH : MOON;
      this.tint(beam, MOON, 0.35 + 0.65 * Math.min(1, flash));
    }
  }

  private jump() {
    if (!this.me.ground || this.me.busy) return;
    this.me.vy = -JUMP;
    this.me.ground = false;
  }

  private movePlayer(dt: number) {
    const { me } = this;
    const player = this.player!;
    const down = (key: KeyCode) => (this.keys.has(key) ? 1 : 0);
    const dir = me.busy ? 0 : down(KeyCode.ARROW_RIGHT) - down(KeyCode.ARROW_LEFT);
    if (dir) me.facing = dir;

    // Across, stopping at walls; then down, landing on walls and (only from above) platforms.
    const x = me.x + dir * RUN * dt;
    if (!solid(x + 12 * dir, me.y - 4) && !solid(x + 12 * dir, me.y - 40)) me.x = x;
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
      const now = player.sprite.animation;
      let anim: string | null = '1-Player-Bomb Guy_Idle';
      if (!me.ground) anim = me.vy < 0 ? '1-Player-Bomb Guy_Jump' : '1-Player-Bomb Guy_Fall';
      else if (!wasGround) anim = '1-Player-Bomb Guy_Ground';
      else if (dir) anim = '1-Player-Bomb Guy_Run';
      else if (now === '1-Player-Bomb Guy_Ground') anim = null; // still landing
      if (anim && now !== anim) {
        player.sprite.play(anim);
        if (anim === '1-Player-Bomb Guy_Ground') {
          this.whenDone(player, () => player.sprite.play('1-Player-Bomb Guy_Idle'));
        }
      }
    }
    this.move(player, Math.round(me.x), Math.round(me.y));
    player.sprite.flipX = me.facing < 0; // flipped with flipX, lit sprites are lit from the right side
  }

  private movePirate(dt: number) {
    const { patrol } = this;
    const pirate = this.pirate!;
    if (patrol.hurt) return;
    if (patrol.wait > 0) {
      patrol.wait -= dt;
      if (patrol.wait <= 0) pirate.sprite.play('2-Enemy-Bold Pirate_Run');
    } else {
      patrol.x += patrol.dir * 70 * dt;
      if (patrol.x < patrol.from || patrol.x > patrol.to) {
        patrol.x = Math.min(patrol.to, Math.max(patrol.from, patrol.x));
        patrol.dir = -patrol.dir;
        patrol.wait = 1.6;
        pirate.sprite.play('2-Enemy-Bold Pirate_Idle');
      }
    }
    this.move(pirate, Math.round(patrol.x), 448);
    pirate.sprite.flipX = patrol.dir < 0;
  }

  /** Drops a lit bomb at the Bomb Guy's feet: its fuse sparks, then it goes off. */
  dropBomb() {
    const { me } = this;
    if (this.bomb || me.busy || !this.player) return;
    const x = Math.round(me.x + me.facing * 22);
    const thing = this.place(this.add('7-Objects_Bomb-On', 'actors', true), x, me.y);
    const fuse = this.addSource({
      x,
      y: this.top(thing),
      z: 20,
      color: 0xff7a2a,
      radius: 130,
      brightness: 1,
    });
    this.bomb = { thing, x, y: me.y, fuse, timer: FUSE, flash: null, age: 0 };
  }

  private updateBomb(dt: number) {
    const { bomb, patrol } = this;
    if (!bomb) return;
    bomb.timer -= dt;
    if (!bomb.flash) {
      bomb.fuse.brightness = 0.9 + 0.5 * Math.random(); // sparks
      if (bomb.timer > 0) return;
      // Bang: the bomb becomes the explosion, which shines rather than being lit.
      this.remove(bomb.thing);
      const boom = this.place(
        this.add('7-Objects_Bomb Explotion', 'glows', false),
        bomb.x,
        bomb.y + 20,
      );
      this.whenDone(boom, () => (boom.sprite.node.active = false));
      bomb.thing = boom;
      this.removeSource(bomb.fuse);
      bomb.flash = this.addSource({
        ...{ x: bomb.x, y: bomb.y - 30, z: 50, radius: 640 },
        ...{ color: 0xffc070, brightness: 6 },
      });
      this.shake = 1;
      if (Math.abs(patrol.x - bomb.x) < 140 && !patrol.hurt) {
        const pirate = this.pirate!;
        patrol.hurt = true;
        pirate.sprite.play('2-Enemy-Bold Pirate_Hit');
        this.whenDone(pirate, () => {
          patrol.hurt = false;
          pirate.sprite.play('2-Enemy-Bold Pirate_Run');
        });
      }
      return;
    }
    bomb.age += dt;
    bomb.flash.brightness = 6 * Math.exp(-bomb.age * 3);
    if (bomb.age > 1.6) {
      this.removeSource(bomb.flash);
      this.remove(bomb.thing);
      this.bomb = null;
    }
  }

  // --- Lighting -------------------------------------------------------------------------------

  private addSource(source: Source): Source {
    this.sources.push(source);
    return source;
  }

  private removeSource(source: Source) {
    this.sources.splice(this.sources.indexOf(source), 1);
  }

  /** How much light, and of what colour, reaches (x, y) from every source: [r, g, b, total]. */
  private lightAt(x: number, y: number, out: number[]) {
    let r = 0;
    let g = 0;
    let b = 0;
    for (const s of this.sources) {
      const fade = Math.max(0, 1 - Math.hypot(s.x - x, s.y - y) / s.radius);
      const amount = fade * fade * s.brightness; // the same falloff as a lit sprite's light
      if (amount <= 0) continue;
      r += (((s.color >> 16) & 255) / 255) * amount;
      g += (((s.color >> 8) & 255) / 255) * amount;
      b += ((s.color & 255) / 255) * amount;
    }
    out[0] = r;
    out[1] = g;
    out[2] = b;
    return out;
  }

  /**
   * Sets a lit sprite's own light to stand for every source, as seen from the middle of its art:
   * from the way the most light comes from, as bright and as coloured as they are together.
   */
  private shine(thing: Thing) {
    const light = thing.light!;
    const box = this.box(thing.sprite.animation!);
    const x = thing.x;
    const y = thing.y + box.top + box.h / 2;
    let total = 0;
    let r = 0;
    let g = 0;
    let b = 0;
    let dx = 0;
    let dy = 0;
    let dz = 0;
    for (const s of this.sources) {
      const ex = s.x - x;
      const ey = s.y - y;
      const fade = Math.max(0, 1 - Math.hypot(ex, ey) / s.radius);
      const amount = fade * fade * s.brightness;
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
    if (total === 0) {
      light.brightness = 0;
      return;
    }
    // The light stands a little way off toward where the light comes from, so it falls across
    // the sprite from that side; its radius is too big to fade over the sprite.
    const length = Math.hypot(dx, dy, dz);
    const at = this.world(x + (dx / length) * 80, y + (dy / length) * 80);
    light.set({
      x: at.x,
      y: at.y,
      z: Math.max(12, (dz / length) * 80),
      color: (Math.round(r / total) << 16) | (Math.round(g / total) << 8) | Math.round(b / total),
      brightness: 2.2 * total,
    });
  }

  /** A small texture of the cabin's light, multiplied over the walls (smoothed as it's stretched). */
  private makeLightMap() {
    const w = WIDTH / CELL;
    const h = HEIGHT / CELL;
    const texture = new Texture2D();
    texture.reset({ width: w, height: h, format: Texture2D.PixelFormat.RGBA8888 });
    texture.setFilters(Texture2D.Filter.LINEAR, Texture2D.Filter.LINEAR);
    const frame = new SpriteFrame();
    frame.texture = texture;
    const node = new Node('Light map');
    node.layer = this.node.layer;
    this.layers!.walls.addChild(node);
    node.addComponent(UITransform).setContentSize(WIDTH, HEIGHT);
    const sprite = node.addComponent(Sprite);
    sprite.sizeMode = Sprite.SizeMode.CUSTOM;
    sprite.spriteFrame = frame;
    sprite.customMaterial = blended(gfx.BlendFactor.DST_COLOR, gfx.BlendFactor.ZERO);
    this.lightMap = { texture, data: new Uint8Array(w * h * 4), w, h };
  }

  private drawLightMap() {
    const map = this.lightMap!;
    const light = [0, 0, 0];
    for (let cy = 0; cy < map.h; cy++) {
      for (let cx = 0; cx < map.w; cx++) {
        this.lightAt((cx + 0.5) * CELL, (cy + 0.5) * CELL, light);
        const i = (cy * map.w + cx) * 4;
        for (let c = 0; c < 3; c++)
          map.data[i + c] = Math.min(255, (NIGHT[c]! + 0.5 * light[c]!) * 255);
        map.data[i + 3] = 255;
      }
    }
    map.texture.uploadData(map.data);
  }

  // --- Sprites --------------------------------------------------------------------------------

  /** A sprite on a layer: lit through its normal map by a light of its own, or shining. */
  private add(
    animation: string,
    layer: keyof NonNullable<PirateDemo['layers']>,
    lit: boolean,
  ): Thing {
    const light = lit
      ? this.sb.light(this.effect, { radius: 100000, ambient: AMBIENT, brightness: 0 })
      : null;
    const sprite = this.sheet!.sprite(this.layers![layer], animation, { light });
    const thing = { sprite, light, x: 0, y: 0 };
    this.things.push(thing);
    if (layer === 'beams' || layer === 'glows') this.tint(thing, 0xffffff, 1);
    return thing;
  }

  private remove(thing: Thing) {
    thing.sprite.node.destroy();
    this.things.splice(this.things.indexOf(thing), 1);
  }

  /** Draws a shining sprite additively, in `color` this bright. */
  private tint(thing: Thing, color: number, alpha: number) {
    const a = Math.max(0, Math.min(1, alpha));
    const c = new Color((color >> 16) & 255, (color >> 8) & 255, color & 255, Math.round(a * 255));
    for (const part of thing.sprite.parts) {
      const sprite = part.getComponent(Sprite);
      if (!sprite) continue;
      if (sprite.customMaterial !== this.additive) sprite.customMaterial = this.additive;
      sprite.color = c;
    }
  }

  /** The map's (x, y), y down from its top left, in this node's space (y up, from the middle). */
  private local(x: number, y: number) {
    return { x: x - WIDTH / 2, y: HEIGHT / 2 - y };
  }

  /** The map's (x, y) in world space, where the lights are. */
  private world(x: number, y: number) {
    const p = this.node.worldPosition;
    const l = this.local(x, y);
    return { x: p.x + l.x, y: p.y + l.y };
  }

  private move(thing: Thing, x: number, y: number) {
    thing.x = x;
    thing.y = y;
    const l = this.local(x, y);
    thing.sprite.node.setPosition(l.x, l.y);
    return thing;
  }

  /** Where an animation's first frame has art, relative to the sprite's origin (its pivot), y down. */
  private box(animation: string) {
    const { file } = this.sheet!;
    const def = file.animations.find((a) => a.name === animation)!;
    const frame = file.frames[def.frames[0]!.frame]!;
    const trim = frame.trim ?? { x: 0, y: 0 };
    return {
      left: trim.x - frame.pivot.x,
      top: trim.y - frame.pivot.y,
      w: frame.rect.w,
      h: frame.rect.h,
    };
  }

  /**
   * Puts a sprite's art (not its frame) with its bottom middle at (x, y), or with its top middle
   * there when `hang` is set, like a chain from the ceiling.
   */
  private place(thing: Thing, x: number, y: number, hang = false) {
    const { left, top, w, h } = this.box(thing.sprite.animation!);
    return this.move(thing, Math.round(x - left - w / 2), Math.round(y - (hang ? top : top + h)));
  }

  /** Puts a sprite's art with its top left corner at (x, y). */
  private corner(thing: Thing, x: number, y: number) {
    const { left, top } = this.box(thing.sprite.animation!);
    return this.move(thing, x - left, y - top);
  }

  /** The top of a placed sprite's art. */
  private top(thing: Thing) {
    return thing.y + this.box(thing.sprite.animation!).top;
  }

  /** Calls `done` once, when the sprite's animation has played its last frame through. */
  private whenDone(thing: Thing, done: () => void) {
    const { sprite } = thing;
    const animation = sprite.animation!;
    const last = this.sheet!.file.animations.find((a) => a.name === animation)!.frames.length - 1;
    let seenLast = false;
    sprite.onFrame = (index) => {
      if (sprite.animation !== animation) sprite.onFrame = null;
      else if (index === last) seenLast = true;
      else if (index === 0 && seenLast) {
        sprite.onFrame = null;
        done();
      }
    };
  }

  /** Lays the cabin's tiles: back wall everywhere open, walls and platforms over it. */
  private buildCabin(image: ImageAsset) {
    const texture = new Texture2D();
    texture.image = image;
    texture.setFilters(Texture2D.Filter.NEAREST, Texture2D.Filter.NEAREST);
    const wall = (c: number, r: number) => (MAP[r]?.[c] ?? '#') === '#';
    const at = (c: number, r: number, col: number, row: number) => {
      const frame = new SpriteFrame();
      frame.texture = texture;
      frame.rect = new Rect(col * TILE, row * TILE, TILE, TILE);
      const node = new Node(`Tile ${c},${r}`);
      node.layer = this.node.layer;
      this.layers!.walls.addChild(node);
      node.addComponent(UITransform).setContentSize(TILE, TILE);
      node.addComponent(Sprite).spriteFrame = frame;
      const l = this.local(c * TILE + TILE / 2, r * TILE + TILE / 2);
      node.setPosition(l.x, l.y);
    };
    MAP.forEach((line, r) => {
      [...line].forEach((ch, c) => {
        if (ch === '#') {
          // A wall shows bricks on each side that faces the cabin.
          const up = !wall(c, r - 1);
          const down = !wall(c, r + 1);
          const left = !wall(c - 1, r);
          const right = !wall(c + 1, r);
          const col = left ? 0 : right ? 2 : 1;
          if (up) at(c, r, col, 0);
          else if (down) at(c, r, col, 2);
          else if (left || right) at(c, r, col, 1);
          else if (!wall(c + 1, r + 1)) at(c, r, 0, 3);
          else if (!wall(c - 1, r + 1)) at(c, r, 1, 3);
          else if (!wall(c + 1, r - 1)) at(c, r, 0, 4);
          else if (!wall(c - 1, r - 1)) at(c, r, 1, 4);
          else at(c, r, 1, 1);
          return;
        }
        // The back wall, shaded where it meets the walls.
        at(
          c,
          r,
          wall(c - 1, r) ? 3 : wall(c + 1, r) ? 5 : 4,
          wall(c, r - 1) ? 0 : wall(c, r + 1) ? 2 : 1,
        );
        if (ch === '-') {
          // Plank platforms: ends and middles.
          const l = line[c - 1] === '-';
          const rt = line[c + 1] === '-';
          if (l && rt) at(c, r, 5, 3);
          else if (rt) at(c, r, 4, 3);
          else if (l) at(c, r, 4, 4);
          else at(c, r, 5, 4);
        }
      });
    });
  }
}

function cell(x: number, y: number) {
  return MAP[Math.floor(y / TILE)]?.[Math.floor(x / TILE)] ?? '#';
}
function solid(x: number, y: number) {
  return cell(x, y) === '#';
}
function platform(x: number, y: number) {
  return cell(x, y) === '-';
}

/** A sprite material that blends with these factors: additive, or multiplied over what's below. */
function blended(src: gfx.BlendFactor, dst: gfx.BlendFactor): Material {
  const material = new Material();
  material.initialize({
    effectName: 'builtin-sprite',
    defines: { USE_TEXTURE: true },
    states: {
      blendState: {
        targets: [
          {
            blend: true,
            blendSrc: src,
            blendDst: dst,
            blendSrcAlpha: gfx.BlendFactor.ZERO,
            blendDstAlpha: gfx.BlendFactor.ONE,
          },
        ],
      },
    },
  });
  return material;
}

// A dark pirate ship's cabin in Phaser 4 with @spritebuddy/phaser, lit only by its candles and
// the moonlight through its portholes. Phaser's own lights light everything: the walls, and every
// character and prop through the normal map SpriteBuddy Pro exported, from whichever side each
// light is on. Walk the Bomb Guy past a candle and watch it light one side of him, then the
// other. Now and then lightning flashes through the portholes, and a bomb (B) lights the whole
// cabin for a moment.
// Art: Pirate Bomb by Pixel Frog (CC0), https://pixelfrog-assets.itch.io/pirate-bomb
// Needs WebGL and a file exported from SpriteBuddy Pro with normal maps.
import Phaser from 'phaser';
import { spriteBuddy } from '@spritebuddy/phaser';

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

// The room is very dark: this little light reaches everything. All the rest comes from the
// candles, the portholes and the bombs.
const AMBIENT = 0.05;
const MOON = 0x7d9cff;
const CANDLE = 0xffa64d;

const RUN = 190; // the Bomb Guy's running speed, in pixels a second
const JUMP = 620; // his take-off speed
const GRAVITY = 1500;
const FUSE = 2; // seconds before a bomb goes off
const status = document.getElementById('status');
const asset = (name) => new URL(`./assets/pirate-room/${name}`, import.meta.url).href;

const sb = spriteBuddy(Phaser);

// Draw order, back to front.
const DEPTH = { walls: 0, beams: 1, props: 2, actors: 3, glows: 4 };

class PirateCabin extends Phaser.Scene {
  preload() {
    // Also loads the normal map the file names (pirate_n.png), which lit sprites need.
    this.load.spritebuddy('pirate', asset('pirate.anims.json'));
    this.load.spritesheet('tiles', asset('tiles.png'), { frameWidth: TILE, frameHeight: TILE });
  }

  create() {
    this.sheet = sb.sheet(this, 'pirate');
    this.buildCabin();

    // Light sources: Phaser point lights made with sb.light. Change them whenever you like.
    const light = (settings) => sb.light(this, { ambient: AMBIENT, z: 40, ...settings });

    // The portholes, with moonlight streaming in. Lightning makes them flash.
    this.portholes = [250, 640].map((x) => {
      this.place(this.lit('7-Objects_Window'), x, 205);
      // A moonbeam falls from the porthole, drawn additively so it looks like light in the air.
      const beam = this.glow('7-Objects_Window Light', x - 20, 165, DEPTH.beams).setTint(MOON);
      return {
        beam,
        light: light({ x, y: 175, z: 30, color: MOON, radius: 320, brightness: 0.8 }),
      };
    });

    // Candles: on the table, on the plank platform and on the barrel. Each flickers on its own.
    const table = this.place(this.lit('7-Objects_Table'), 330, 448);
    this.place(this.lit('7-Objects_Chair'), 266, 448);
    this.place(this.lit('7-Objects_Bottles'), 355, 320);
    const barrel = this.place(this.lit('7-Objects_Barrel'), 780, 384);
    this.place(this.lit('7-Objects_Skull'), 690, 384);
    this.place(this.lit('7-Objects_ChainBig'), 112, 64, true);
    this.place(this.lit('7-Objects_ChainSmall'), 540, 64, true);
    this.place(this.lit('7-Objects_ChainBig'), 760, 64, true);
    const door = this.place(this.lit('7-Objects_Closed'), 150, 448);
    this.candles = [
      [330, this.top(table)],
      [470, 320],
      [780, this.top(barrel)],
    ].map(([x, y], i) => {
      // A flame isn't lit: it shines.
      this.place(this.add.spritebuddy(0, 0, 'pirate', '7-Objects_Candle'), x, y + 2).setDepth(
        DEPTH.props,
      );
      const halo = this.glow('7-Objects_Candle Light', x - 29, y - 45, DEPTH.glows);
      const flame = light({ x, y: y - 26, z: 24, color: CANDLE, radius: 220, brightness: 1.2 });
      return { halo, light: flame, seed: i * 2.3 };
    });

    // The Bomb Guy you play: he comes out of the door first.
    this.player = this.lit('1-Player-Bomb Guy_Door-out', DEPTH.actors);
    this.me = { x: 150, y: 448, vy: 0, ground: true, facing: 1, busy: 'door' };
    this.whenDone(this.player, () => {
      this.me.busy = null;
      this.player.play('1-Player-Bomb Guy_Idle');
    });
    door.play('7-Objects_Opening');
    this.whenDone(door, () => {
      door.play('7-Objects_Closing');
      this.whenDone(door, () => door.play('7-Objects_Closed'));
    });

    // A bald pirate on patrol, in and out of the light.
    this.pirate = this.lit('2-Enemy-Bold Pirate_Run', DEPTH.actors);
    this.patrol = { x: 600, y: 448, from: 420, to: 600, dir: -1, wait: 0, hurt: false };

    this.bomb = null;
    this.time0 = 0;
    this.nextLightning = 3; // the first flash comes soon, then every few seconds
    this.lightningAt = -10;
    this.shake = 0;

    this.keys = this.input.keyboard.createCursorKeys();
    this.keys.space.on('down', () => this.jump());
    this.keys.up.on('down', () => this.jump());
    this.input.keyboard.on('keydown-B', () => this.dropBomb());

    window.pirateRoomExample = this; // for the repo's tests
  }

  update(_time, delta) {
    const dt = Math.min(delta, 100) / 1000;
    this.time0 += dt;
    this.movePlayer(dt);
    this.movePirate(dt);
    this.updateBomb(dt);
    this.flicker();
    if (this.time0 > this.nextLightning) this.lightning();

    // Shake the cabin after an explosion.
    this.shake = Math.max(0, this.shake - dt * 3);
    const camera = this.cameras.main;
    camera.setScroll(
      Math.round((Math.random() - 0.5) * 14 * this.shake),
      Math.round((Math.random() - 0.5) * 14 * this.shake),
    );
    this.showStatus();
  }

  flicker() {
    const t = this.time0;
    for (const { light, halo, seed } of this.candles) {
      const f = 0.09 * Math.sin(t * 9 + seed) + 0.06 * Math.sin(t * 23 + seed * 3);
      light.brightness = 1.2 + 2.5 * f;
      halo.setAlpha(0.3 + 1.5 * f);
    }
    // Lightning: a bright flash, a second one a moment later, and a slow fade.
    const since = t - this.lightningAt;
    const flash =
      since < 0
        ? 0
        : Math.exp(-since * 7) + (since > 0.22 ? 0.8 * Math.exp(-(since - 0.22) * 4) : 0);
    for (const { light, beam } of this.portholes) {
      light.brightness = 0.8 + 5 * flash;
      light.radius = 320 + 400 * Math.min(1, flash);
      // Raised high, a light reaches flat walls far away: the flash floods the cabin.
      light.z = 30 + 400 * Math.min(1, flash);
      light.color = flash > 0.15 ? 0xdde6ff : MOON;
      beam.setAlpha(0.35 + 0.65 * Math.min(1, flash));
    }
  }

  /** Lightning flashes through the portholes. */
  lightning() {
    this.lightningAt = this.time0;
    this.nextLightning = this.time0 + 5 + Math.random() * 5;
  }

  jump() {
    if (!this.me.ground || this.me.busy) return;
    this.me.vy = -JUMP;
    this.me.ground = false;
  }

  movePlayer(dt) {
    const { me, player, keys } = this;
    const dir = me.busy ? 0 : (keys.right.isDown ? 1 : 0) - (keys.left.isDown ? 1 : 0);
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
      let anim = '1-Player-Bomb Guy_Idle';
      if (!me.ground) anim = me.vy < 0 ? '1-Player-Bomb Guy_Jump' : '1-Player-Bomb Guy_Fall';
      else if (!wasGround) anim = '1-Player-Bomb Guy_Ground';
      else if (dir) anim = '1-Player-Bomb Guy_Run';
      else if (player.animation === '1-Player-Bomb Guy_Ground') anim = null; // still landing
      if (anim === '1-Player-Bomb Guy_Ground') {
        this.whenDone(player, () => player.play('1-Player-Bomb Guy_Idle'));
      }
      if (anim && player.animation !== anim) player.play(anim);
    }
    player.setPosition(Math.round(me.x), Math.round(me.y));
    player.setFlipX(me.facing < 0); // lit sprites flip with setFlipX, so the light stays right
  }

  movePirate(dt) {
    const { patrol, pirate } = this;
    if (patrol.hurt) return;
    if (patrol.wait > 0) {
      patrol.wait -= dt;
      if (patrol.wait <= 0) pirate.play('2-Enemy-Bold Pirate_Run');
    } else {
      patrol.x += patrol.dir * 70 * dt;
      if (patrol.x < patrol.from || patrol.x > patrol.to) {
        patrol.x = Phaser.Math.Clamp(patrol.x, patrol.from, patrol.to);
        patrol.dir = -patrol.dir;
        patrol.wait = 1.6;
        pirate.play('2-Enemy-Bold Pirate_Idle');
      }
    }
    pirate.setPosition(Math.round(patrol.x), patrol.y);
    pirate.setFlipX(patrol.dir < 0);
  }

  /** Drops a lit bomb at the Bomb Guy's feet: its fuse sparks, then it goes off. */
  dropBomb() {
    const { me } = this;
    if (this.bomb || me.busy) return;
    const x = Math.round(me.x + me.facing * 22);
    const sprite = this.place(this.lit('7-Objects_Bomb-On', DEPTH.actors), x, me.y);
    const fuse = sb.light(this, {
      ...{ x, y: this.top(sprite), z: 20, radius: 130 },
      ...{ color: 0xff7a2a, brightness: 1, ambient: AMBIENT },
    });
    this.bomb = { sprite, x, y: me.y, fuse, timer: FUSE, flash: null };
  }

  updateBomb(dt) {
    const { bomb, patrol, pirate } = this;
    if (!bomb) return;
    bomb.timer -= dt;
    if (!bomb.flash) {
      bomb.fuse.brightness = 0.9 + 0.5 * Math.random(); // sparks
      if (bomb.timer > 0) return;
      // Bang: the bomb becomes the explosion, which shines rather than being lit.
      bomb.sprite.destroy();
      bomb.sprite = this.add.spritebuddy(0, 0, 'pirate', '7-Objects_Bomb Explotion');
      this.place(bomb.sprite, bomb.x, bomb.y + 20).setDepth(DEPTH.glows); // round the bomb
      this.whenDone(bomb.sprite, () => bomb.sprite.setVisible(false));
      bomb.fuse.destroy();
      bomb.flash = sb.light(this, {
        ...{ x: bomb.x, y: bomb.y - 30, z: 220, radius: 640 },
        ...{ color: 0xffc070, brightness: 6, ambient: AMBIENT },
      });
      bomb.age = 0;
      this.shake = 1;
      if (Math.abs(patrol.x - bomb.x) < 140 && !patrol.hurt) {
        patrol.hurt = true;
        pirate.play('2-Enemy-Bold Pirate_Hit');
        this.whenDone(pirate, () => {
          patrol.hurt = false;
          pirate.play('2-Enemy-Bold Pirate_Run');
        });
      }
      return;
    }
    bomb.age += dt;
    bomb.flash.brightness = 6 * Math.exp(-bomb.age * 3);
    if (bomb.age > 1.6) {
      bomb.flash.destroy();
      bomb.sprite.destroy();
      this.bomb = null;
    }
  }

  showStatus() {
    status.textContent = '←/→ run, Space jumps, B drops a bomb.';
  }

  /** A sprite lit through its normal map by the scene's lights. */
  lit(animation, depth = DEPTH.props) {
    return this.add.spritebuddy(0, 0, 'pirate', animation, { lit: true }).setDepth(depth);
  }

  /** One frame that shines, drawn additively, its art's top left corner at (`x`, `y`). */
  glow(animation, x, y, depth) {
    const def = this.sheet.file.animations.find((a) => a.name === animation);
    const name = this.sheet.file.frames[def.frames[0].frame].name;
    return this.add
      .image(x, y, 'pirate', name)
      .setOrigin(0, 0)
      .setBlendMode(Phaser.BlendModes.ADD)
      .setDepth(depth);
  }

  /**
   * Puts a sprite's art (not its frame) with its bottom middle at (`x`, `y`), or with its top
   * middle there when `hang` is set, like a chain from the ceiling.
   */
  place(sprite, x, y, hang = false) {
    const { left, top, w, h } = this.box(sprite.animation);
    return sprite.setPosition(Math.round(x - left - w / 2), Math.round(y - (hang ? top : top + h)));
  }

  /** The top of a placed sprite's art. */
  top(sprite) {
    return sprite.y + this.box(sprite.animation).top;
  }

  /** Where an animation's first frame has art, relative to the sprite's origin (its pivot). */
  box(animation) {
    const { file } = this.sheet;
    const def = file.animations.find((a) => a.name === animation);
    const frame = file.frames[def.frames[0].frame];
    const trim = frame.trim ?? { x: 0, y: 0 };
    return {
      left: trim.x - frame.pivot.x,
      top: trim.y - frame.pivot.y,
      w: frame.rect.w,
      h: frame.rect.h,
    };
  }

  /** Calls `done` once, when `sprite`'s animation has played its last frame through. */
  whenDone(sprite, done) {
    const animation = sprite.animation;
    const frames = this.sheet.file.animations.find((a) => a.name === animation).frames.length;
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
  }

  /** Lays the cabin's tiles, lit by the scene's lights like everything else. */
  buildCabin() {
    const wall = (c, r) => (MAP[r]?.[c] ?? '#') === '#';
    const at = (c, r, col, row) =>
      this.add
        .image(c * TILE, r * TILE, 'tiles', row * 6 + col)
        .setOrigin(0, 0)
        .setLighting(true)
        .setDepth(DEPTH.walls);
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

function cell(x, y) {
  return MAP[Math.floor(y / TILE)]?.[Math.floor(x / TILE)] ?? '#';
}
function solid(x, y) {
  return cell(x, y) === '#';
}
function platform(x, y) {
  return cell(x, y) === '-';
}

new Phaser.Game({
  type: Phaser.WEBGL, // lit sprites need WebGL
  parent: 'stage',
  width: WIDTH,
  height: HEIGHT,
  backgroundColor: '#000000',
  pixelArt: true,
  render: { maxLights: 16 }, // how many lights can shine at once
  scene: PirateCabin,
});

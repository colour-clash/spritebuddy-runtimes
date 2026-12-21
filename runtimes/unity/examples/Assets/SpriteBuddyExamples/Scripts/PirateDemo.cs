using System;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.Rendering.Universal;

namespace SpriteBuddy.Examples
{
    /// <summary>
    /// A dark pirate ship's cabin, lit only by its candles and the moonlight through its
    /// portholes. URP's 2D lights do it all: a dim Global Light 2D makes the cabin nearly black,
    /// and each candle, porthole and bomb is a Point Light 2D. They light the walls, and every
    /// character and prop through the normal map SpriteBuddy Pro exported, from whichever side
    /// each light is on. Walk the Bomb Guy past a candle and watch it light one side of him, then
    /// the other. Now and then lightning flashes through the portholes, and a bomb (B) lights the
    /// whole cabin. The arrow keys run, Space or Up jumps, B drops a bomb.
    /// </summary>
    /// <remarks>
    /// The scene (Pirate.unity) holds the camera and the lights, ready to be moved; this script
    /// builds the cabin from the map below and puts each light in place. Things that shine (the
    /// candles, their halos, the moonbeams, the explosion) use the unlit sprite material, because
    /// they make light rather than receive it.
    /// Art: Pirate Bomb by Pixel Frog (CC0), https://pixelfrog-assets.itch.io/pirate-bomb
    /// </remarks>
    public sealed class PirateDemo : MonoBehaviour
    {
        const int Tile = 64;
        const float PixelsPerUnit = 64f;

        /// <summary>
        /// The cabin, one character per 64 px tile: # is wall, - a plank platform you can jump up
        /// through, . is open cabin. The walls and the back wall pick their tiles from their neighbours.
        /// </summary>
        static readonly string[] Map =
        {
            "##############",
            "#............#",
            "#............#",
            "#............#",
            "#............#",
            "#....---.....#",
            "#.........####",
            "##############",
        };

        static readonly Color Moon = new Color(0.49f, 0.61f, 1f);
        static readonly Color Flash = new Color(0.87f, 0.9f, 1f);
        const float Run = 190f; // the Bomb Guy's running speed, in pixels a second
        const float JumpSpeed = 620f; // his take-off speed
        const float Gravity = 1500f;
        const float Fuse = 2f; // seconds before a bomb goes off

        [Tooltip("The runtime file (pirate.anims.json).")]
        [SerializeField] TextAsset file;
        [SerializeField] Texture2D sheet;
        [SerializeField] Texture2D normalMap;
        [Tooltip("The cabin's tile set: 64 px tiles.")]
        [SerializeField] Texture2D tiles;
        [Tooltip("For things that shine: URP's Sprite-Unlit-Default.")]
        [SerializeField] Material unlit;
        [Tooltip("One Point Light 2D for each candle: on the table, on the plank platform, on the barrel.")]
        [SerializeField] Light2D[] candleLights = new Light2D[0];
        [Tooltip("One Point Light 2D for each porthole.")]
        [SerializeField] Light2D[] moonLights = new Light2D[0];
        [Tooltip("A Point Light 2D for a bomb's fuse; off until a bomb is dropped.")]
        [SerializeField] Light2D fuseLight;
        [Tooltip("A big Point Light 2D for the explosion; off until a bomb goes off.")]
        [SerializeField] Light2D blastLight;

        SpriteBuddySheet _lit;
        SpriteBuddySheet _shining;
        readonly List<Porthole> _portholes = new List<Porthole>();
        readonly List<Candle> _candles = new List<Candle>();
        readonly List<SpriteBuddySprite> _shiningSprites = new List<SpriteBuddySprite>();
        readonly Dictionary<SpriteBuddySprite, Waiting> _waiting = new Dictionary<SpriteBuddySprite, Waiting>();
        SpriteBuddySprite _player;
        SpriteBuddySprite _pirate;
        Camera _camera;
        Vector3 _cameraAt;

        // The Bomb Guy, in map pixels (y down): he comes out of the door first.
        float _x = 150f, _y = 448f, _vy;
        bool _ground = true, _busy = true;
        int _facing = 1;
        // The bald pirate's patrol.
        float _patrolX = 600f, _patrolWait;
        int _patrolDir = -1;
        bool _hurt;
        // The bomb, while there is one.
        SpriteBuddySprite _bomb;
        float _bombX, _bombY, _bombTimer, _bombAge;
        bool _exploded;

        float _time;
        float _nextLightning = 3f; // the first flash comes soon, then every few seconds
        float _lightningAt = -10f;
        float _shake;
        float _candleIntensity = 1.2f;
        float _candleRadius;
        float _moonIntensity = 0.8f;
        float _moonRadius;
        float _blastIntensity = 3f;

        sealed class Porthole
        {
            public SpriteBuddySprite Beam;
            public Light2D Light;
        }

        sealed class Candle
        {
            public SpriteBuddySprite Halo;
            public Light2D Light;
            public float Seed;
        }

        sealed class Waiting
        {
            public string Animation;
            public int Last;
            public bool SeenLast;
            public Action Done;
        }

        /// <summary>Whether a bomb is out (for tests).</summary>
        public bool HasBomb => _bomb != null;

        void Start()
        {
            _lit = SpriteBuddySheet.Load(file, sheet, normalMap, PixelsPerUnit);
            _shining = SpriteBuddySheet.Load(file, sheet, null, PixelsPerUnit);
            _camera = Camera.main;
            if (_camera != null) _cameraAt = _camera.transform.position;
            if (candleLights.Length > 0)
            {
                _candleIntensity = candleLights[0].intensity;
                _candleRadius = candleLights[0].pointLightOuterRadius;
            }
            if (moonLights.Length > 0)
            {
                _moonIntensity = moonLights[0].intensity;
                _moonRadius = moonLights[0].pointLightOuterRadius;
            }
            if (blastLight != null)
            {
                _blastIntensity = blastLight.intensity;
                blastLight.enabled = false;
            }
            if (fuseLight != null) fuseLight.enabled = false;
            BuildCabin();

            // The portholes, with moonlight streaming in. Lightning makes them flash.
            var windows = new[] { 250f, 640f };
            for (var i = 0; i < windows.Length; i++)
            {
                var x = windows[i];
                Place(Lit("7-Objects_Window", 1), x, 205f);
                var beam = Shining("7-Objects_Window Light", 4);
                Corner(beam, x - 20f, 165f);
                beam.Color = Moon;
                var light = i < moonLights.Length ? moonLights[i] : null;
                if (light != null) light.transform.position = World(x, 175f);
                _portholes.Add(new Porthole { Beam = beam, Light = light });
            }

            // Candles: on the table, on the plank platform and on the barrel. Each flickers on its own.
            var table = Place(Lit("7-Objects_Table", 1), 330f, 448f);
            Place(Lit("7-Objects_Chair", 1), 266f, 448f);
            Place(Lit("7-Objects_Bottles", 1), 355f, 320f);
            var barrel = Place(Lit("7-Objects_Barrel", 1), 780f, 384f);
            Place(Lit("7-Objects_Skull", 1), 690f, 384f);
            Place(Lit("7-Objects_ChainBig", 1), 112f, 64f, true);
            Place(Lit("7-Objects_ChainSmall", 1), 540f, 64f, true);
            Place(Lit("7-Objects_ChainBig", 1), 760f, 64f, true);
            var door = Place(Lit("7-Objects_Closed", 1), 150f, 448f);
            var spots = new[] { new Vector2(330f, Top(table)), new Vector2(470f, 320f), new Vector2(780f, Top(barrel)) };
            for (var i = 0; i < spots.Length; i++)
            {
                var at = spots[i];
                Place(Shining("7-Objects_Candle", 2), at.x, at.y + 2f);
                var halo = Shining("7-Objects_Candle Light", 4);
                Corner(halo, at.x - 29f, at.y - 45f);
                var light = i < candleLights.Length ? candleLights[i] : null;
                if (light != null) light.transform.position = World(at.x, at.y - 26f);
                _candles.Add(new Candle { Halo = halo, Light = light, Seed = i * 2.3f });
            }

            // The Bomb Guy you play: he comes out of the door first.
            _player = Lit("1-Player-Bomb Guy_Door-out", 3);
            WhenDone(_player, () =>
            {
                _busy = false;
                _player.Play("1-Player-Bomb Guy_Idle");
            });
            door.Play("7-Objects_Opening");
            WhenDone(door, () =>
            {
                door.Play("7-Objects_Closing");
                WhenDone(door, () => door.Play("7-Objects_Closed"));
            });

            // A bald pirate on patrol, in and out of the light.
            _pirate = Lit("2-Enemy-Bold Pirate_Run", 3);
        }

        void Update()
        {
            var dt = Mathf.Min(Time.deltaTime, 0.1f);
            _time += dt;
            if (Input.GetKeyDown(KeyCode.Space) || Input.GetKeyDown(KeyCode.UpArrow)) Jump();
            if (Input.GetKeyDown(KeyCode.B)) DropBomb();
            MovePlayer(dt);
            MovePirate(dt);
            UpdateBomb(dt);
            Flicker();
            if (_time > _nextLightning) Lightning();
            // Shake the cabin after an explosion.
            _shake = Mathf.Max(0f, _shake - dt * 3f);
            if (_camera != null)
            {
                var jolt = new Vector3(UnityEngine.Random.value - 0.5f, UnityEngine.Random.value - 0.5f, 0f) * 14f * _shake / PixelsPerUnit;
                _camera.transform.position = _cameraAt + jolt;
            }
        }

        void LateUpdate()
        {
            // A sprite draws with hidden child renderers it makes as it needs them: keep the ones
            // that shine on the unlit material.
            if (unlit == null) return;
            foreach (var sprite in _shiningSprites)
            {
                if (sprite == null) continue;
                foreach (var renderer in sprite.GetComponentsInChildren<SpriteRenderer>(true))
                    if (renderer.sharedMaterial != unlit) renderer.sharedMaterial = unlit;
            }
        }

        void Flicker()
        {
            foreach (var candle in _candles)
            {
                var f = 0.09f * Mathf.Sin(_time * 9f + candle.Seed) + 0.06f * Mathf.Sin(_time * 23f + candle.Seed * 3f);
                if (candle.Light != null)
                {
                    candle.Light.intensity = _candleIntensity + 2.5f * f;
                    candle.Light.pointLightOuterRadius = _candleRadius * (1f + 0.3f * f);
                }
                candle.Halo.Color = new Color(1f, 1f, 1f, Mathf.Clamp01(0.3f + 1.5f * f));
            }
            // Lightning: a bright flash, a second one a moment later, and a slow fade.
            var since = _time - _lightningAt;
            var flash = 0f;
            if (since >= 0f)
                flash = Mathf.Exp(-since * 7f) + (since > 0.22f ? 0.8f * Mathf.Exp(-(since - 0.22f) * 4f) : 0f);
            var strong = Mathf.Min(1f, flash);
            foreach (var porthole in _portholes)
            {
                if (porthole.Light != null)
                {
                    porthole.Light.intensity = _moonIntensity + 2.5f * flash;
                    porthole.Light.pointLightOuterRadius = _moonRadius + 400f / PixelsPerUnit * strong;
                    porthole.Light.color = flash > 0.15f ? Flash : Moon;
                }
                porthole.Beam.Color = new Color(Moon.r, Moon.g, Moon.b, 0.35f + 0.65f * strong);
            }
        }

        /// <summary>Lightning flashes through the portholes.</summary>
        public void Lightning()
        {
            _lightningAt = _time;
            _nextLightning = _time + 5f + UnityEngine.Random.value * 5f;
        }

        public void Jump()
        {
            if (!_ground || _busy) return;
            _vy = -JumpSpeed;
            _ground = false;
        }

        void MovePlayer(float dt)
        {
            var dir = 0;
            if (!_busy) dir = (Input.GetKey(KeyCode.RightArrow) ? 1 : 0) - (Input.GetKey(KeyCode.LeftArrow) ? 1 : 0);
            if (dir != 0) _facing = dir;

            // Across, stopping at walls; then down, landing on walls and (only from above) platforms.
            var x = _x + dir * Run * dt;
            if (!Solid(x + 12 * dir, _y - 4) && !Solid(x + 12 * dir, _y - 40)) _x = x;
            _vy += Gravity * dt;
            var y = _y + _vy * dt;
            var wasGround = _ground;
            _ground = false;
            if (_vy >= 0f)
            {
                var floorY = Mathf.Floor(y / Tile) * Tile; // the top of the tile the feet would be in
                // Platforms only hold him when his feet were above them, so he jumps up through them.
                var standing = false;
                foreach (var fx in new[] { _x - 10f, _x + 10f })
                    if (Solid(fx, y) || (Platform(fx, y) && _y <= floorY + 1f)) standing = true;
                if (standing)
                {
                    _y = floorY;
                    _vy = 0f;
                    _ground = true;
                }
                else _y = y;
            }
            else if (Solid(_x, y - 44f)) _vy = 0f; // bumped his head
            else _y = y;

            if (!_busy)
            {
                var anim = "1-Player-Bomb Guy_Idle";
                if (!_ground) anim = _vy < 0f ? "1-Player-Bomb Guy_Jump" : "1-Player-Bomb Guy_Fall";
                else if (!wasGround)
                {
                    anim = "1-Player-Bomb Guy_Ground";
                    WhenDone(_player, () => _player.Play("1-Player-Bomb Guy_Idle"));
                }
                else if (dir != 0) anim = "1-Player-Bomb Guy_Run";
                else if (_player.Animation == "1-Player-Bomb Guy_Ground") anim = null; // still landing
                if (anim != null && _player.Animation != anim) _player.Play(anim);
            }
            _player.transform.position = World(Mathf.Round(_x), Mathf.Round(_y));
            // FlipX (not a negative scale), so URP's lights still light him from the right side.
            _player.FlipX = _facing < 0;
        }

        void MovePirate(float dt)
        {
            if (_hurt) return;
            if (_patrolWait > 0f)
            {
                _patrolWait -= dt;
                if (_patrolWait <= 0f) _pirate.Play("2-Enemy-Bold Pirate_Run");
            }
            else
            {
                _patrolX += _patrolDir * 70f * dt;
                if (_patrolX < 420f || _patrolX > 600f)
                {
                    _patrolX = Mathf.Clamp(_patrolX, 420f, 600f);
                    _patrolDir = -_patrolDir;
                    _patrolWait = 1.6f;
                    _pirate.Play("2-Enemy-Bold Pirate_Idle");
                }
            }
            _pirate.transform.position = World(Mathf.Round(_patrolX), 448f);
            _pirate.FlipX = _patrolDir < 0;
        }

        /// <summary>Drops a lit bomb at the Bomb Guy's feet: its fuse sparks, then it goes off.</summary>
        public void DropBomb()
        {
            if (_bomb != null || _busy) return;
            _bombX = Mathf.Round(_x + _facing * 22f);
            _bombY = _y;
            _bomb = Place(Lit("7-Objects_Bomb-On", 3), _bombX, _bombY);
            _bombTimer = Fuse;
            _bombAge = 0f;
            _exploded = false;
            if (fuseLight != null)
            {
                fuseLight.transform.position = World(_bombX, Top(_bomb));
                fuseLight.enabled = true;
            }
        }

        void UpdateBomb(float dt)
        {
            if (_bomb == null) return;
            _bombTimer -= dt;
            if (!_exploded)
            {
                if (fuseLight != null) fuseLight.intensity = 0.9f + 0.5f * UnityEngine.Random.value; // sparks
                if (_bombTimer > 0f) return;
                // Bang: the bomb becomes the explosion, which shines rather than being lit.
                Destroy(_bomb.gameObject);
                var boom = Shining("7-Objects_Bomb Explotion", 4);
                Place(boom, _bombX, _bombY + 20f); // round the bomb
                WhenDone(boom, () => boom.gameObject.SetActive(false));
                _bomb = boom;
                _exploded = true;
                if (fuseLight != null) fuseLight.enabled = false;
                if (blastLight != null)
                {
                    blastLight.transform.position = World(_bombX, _bombY - 30f);
                    blastLight.intensity = _blastIntensity;
                    blastLight.enabled = true;
                }
                _shake = 1f;
                if (Mathf.Abs(_patrolX - _bombX) < 140f && !_hurt)
                {
                    _hurt = true;
                    _pirate.Play("2-Enemy-Bold Pirate_Hit");
                    WhenDone(_pirate, () =>
                    {
                        _hurt = false;
                        _pirate.Play("2-Enemy-Bold Pirate_Run");
                    });
                }
                return;
            }
            _bombAge += dt;
            if (blastLight != null) blastLight.intensity = _blastIntensity * Mathf.Exp(-_bombAge * 3f);
            if (_bombAge > 1.6f)
            {
                if (blastLight != null) blastLight.enabled = false;
                _shiningSprites.Remove(_bomb);
                Destroy(_bomb.gameObject);
                _bomb = null;
            }
        }

        /// <summary>Map pixels (y down, from the cabin's top-left) to world units, the cabin centred.</summary>
        static Vector3 World(float x, float y) =>
            new Vector3((x - Map[0].Length * Tile / 2f) / PixelsPerUnit, (Map.Length * Tile / 2f - y) / PixelsPerUnit, 0f);

        /// <summary>A sprite lit by URP's 2D lights through the pack's normal map.</summary>
        SpriteBuddySprite Lit(string animation, int order) => MakeSprite(animation, order, _lit);

        /// <summary>A sprite that shines: drawn with the unlit material, so the darkness doesn't touch it.</summary>
        SpriteBuddySprite Shining(string animation, int order)
        {
            var sprite = MakeSprite(animation, order, _shining);
            _shiningSprites.Add(sprite);
            return sprite;
        }

        SpriteBuddySprite MakeSprite(string animation, int order, SpriteBuddySheet source)
        {
            var go = new GameObject(animation);
            go.transform.SetParent(transform, false);
            var sprite = go.AddComponent<SpriteBuddySprite>();
            go.GetComponent<SortingGroup>().sortingOrder = order;
            sprite.SetSheet(source);
            sprite.Play(animation);
            return sprite;
        }

        /// <summary>
        /// Puts a sprite's art (not its frame) with its bottom middle at (x, y) in map pixels, or
        /// with its top middle there when <paramref name="hang"/> is set, like a chain from the ceiling.
        /// </summary>
        SpriteBuddySprite Place(SpriteBuddySprite sprite, float x, float y, bool hang = false)
        {
            var box = Box(sprite.Animation);
            var top = hang ? y - box.yMin : y - box.yMax;
            sprite.transform.position = World(Mathf.Round(x - box.xMin - box.width / 2f), Mathf.Round(top));
            return sprite;
        }

        /// <summary>Puts a sprite's art with its top left corner at (x, y) in map pixels.</summary>
        void Corner(SpriteBuddySprite sprite, float x, float y)
        {
            var box = Box(sprite.Animation);
            sprite.transform.position = World(x - box.xMin, y - box.yMin);
        }

        /// <summary>The top of a placed sprite's art, in map pixels.</summary>
        float Top(SpriteBuddySprite sprite)
        {
            var originY = Map.Length * Tile / 2f - sprite.transform.position.y * PixelsPerUnit;
            return originY + Box(sprite.Animation).yMin;
        }

        /// <summary>Where an animation's first frame has art, in pixels (y down) from the sprite's origin (its pivot).</summary>
        Rect Box(string animation)
        {
            var frame = _lit.File.Frames[_lit.File.FindAnimation(animation).Frames[0].Frame];
            float trimX = frame.Trimmed ? frame.TrimX : 0, trimY = frame.Trimmed ? frame.TrimY : 0;
            return new Rect(trimX - frame.PivotX, trimY - frame.PivotY, frame.Width, frame.Height);
        }

        /// <summary>
        /// Calls <paramref name="done"/> once, when the sprite's animation has played its last
        /// frame through. Playing another animation first cancels it.
        /// </summary>
        void WhenDone(SpriteBuddySprite sprite, Action done)
        {
            var last = _lit.File.FindAnimation(sprite.Animation).Frames.Count - 1;
            if (!_waiting.ContainsKey(sprite)) sprite.FrameChanged += index => OnFrame(sprite, index);
            _waiting[sprite] = new Waiting { Animation = sprite.Animation, Last = last, Done = done };
        }

        void OnFrame(SpriteBuddySprite sprite, int index)
        {
            if (!_waiting.TryGetValue(sprite, out var waiting) || waiting == null) return;
            if (sprite.Animation != waiting.Animation) _waiting[sprite] = null;
            else if (index == waiting.Last) waiting.SeenLast = true;
            else if (index == 0 && waiting.SeenLast)
            {
                _waiting[sprite] = null;
                waiting.Done();
            }
        }

        static char Cell(float x, float y)
        {
            var r = Mathf.FloorToInt(y / Tile);
            var c = Mathf.FloorToInt(x / Tile);
            if (r < 0 || r >= Map.Length || c < 0 || c >= Map[r].Length) return '#';
            return Map[r][c];
        }

        static bool Solid(float x, float y) => Cell(x, y) == '#';

        static bool Platform(float x, float y) => Cell(x, y) == '-';

        static bool Wall(int c, int r) => r < 0 || r >= Map.Length || c < 0 || c >= Map[r].Length || Map[r][c] == '#';

        /// <summary>Lays the cabin's tiles. They have no normal map, so the lights light them evenly.</summary>
        void BuildCabin()
        {
            var cabin = new GameObject("Cabin");
            cabin.transform.SetParent(transform, false);
            for (var r = 0; r < Map.Length; r++)
            {
                var line = Map[r];
                for (var c = 0; c < line.Length; c++)
                {
                    if (line[c] == '#')
                    {
                        // A wall shows bricks on each side that faces the cabin.
                        var up = !Wall(c, r - 1);
                        var down = !Wall(c, r + 1);
                        var left = !Wall(c - 1, r);
                        var right = !Wall(c + 1, r);
                        var col = left ? 0 : right ? 2 : 1;
                        if (up) TileAt(cabin, c, r, col, 0, 0);
                        else if (down) TileAt(cabin, c, r, col, 2, 0);
                        else if (left || right) TileAt(cabin, c, r, col, 1, 0);
                        else if (!Wall(c + 1, r + 1)) TileAt(cabin, c, r, 0, 3, 0);
                        else if (!Wall(c - 1, r + 1)) TileAt(cabin, c, r, 1, 3, 0);
                        else if (!Wall(c + 1, r - 1)) TileAt(cabin, c, r, 0, 4, 0);
                        else if (!Wall(c - 1, r - 1)) TileAt(cabin, c, r, 1, 4, 0);
                        else TileAt(cabin, c, r, 1, 1, 0);
                        continue;
                    }
                    // The back wall, shaded where it meets the walls.
                    var backCol = Wall(c - 1, r) ? 3 : Wall(c + 1, r) ? 5 : 4;
                    var backRow = Wall(c, r - 1) ? 0 : Wall(c, r + 1) ? 2 : 1;
                    TileAt(cabin, c, r, backCol, backRow, 0);
                    if (line[c] == '-')
                    {
                        // Plank platforms: ends and middles.
                        var l = c > 0 && line[c - 1] == '-';
                        var rt = c + 1 < line.Length && line[c + 1] == '-';
                        if (l && rt) TileAt(cabin, c, r, 5, 3, 1);
                        else if (rt) TileAt(cabin, c, r, 4, 3, 1);
                        else if (l) TileAt(cabin, c, r, 4, 4, 1);
                        else TileAt(cabin, c, r, 5, 4, 1);
                    }
                }
            }
        }

        /// <summary>Tile (<paramref name="col"/>, <paramref name="row"/>) of the tile set, counted from its top-left, in cell (c, r).</summary>
        void TileAt(GameObject cabin, int c, int r, int col, int row, int order)
        {
            var rect = new Rect(col * Tile, tiles.height - (row + 1) * Tile, Tile, Tile);
            var sprite = Sprite.Create(tiles, rect, new Vector2(0f, 1f), PixelsPerUnit, 0, SpriteMeshType.FullRect);
            var go = new GameObject("Tile");
            go.transform.SetParent(cabin.transform, false);
            go.transform.position = World(c * Tile, r * Tile);
            var renderer = go.AddComponent<SpriteRenderer>();
            renderer.sprite = sprite;
            renderer.sortingOrder = -100 + order;
        }

        void OnGUI()
        {
            GUI.Label(new Rect(10, 8, 700, 24), "Arrows run, Space jumps, B drops a bomb");
        }
    }
}

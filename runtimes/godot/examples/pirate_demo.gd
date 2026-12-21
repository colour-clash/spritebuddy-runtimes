extends Node2D
## A dark pirate ship's cabin, lit only by its candles and the moonlight through its portholes.
## Godot's own 2D lights do it all: a CanvasModulate makes the cabin nearly black, and each
## candle, porthole and bomb is a PointLight2D. They light the walls, and every character and
## prop through the normal map SpriteBuddy Pro exported, from whichever side each light is on.
## Walk the Bomb Guy past a candle and watch it light one side of him, then the other. Now and
## then lightning flashes through the portholes, and a bomb (B) lights the whole cabin.
## The arrow keys run, Space (ui_accept) or Up jumps, B drops a bomb.
##
## The scene (pirate_demo.tscn) is only this script and a label: the cabin is built here, from
## the map below, so it is easy to change.
## Art: Pirate Bomb by Pixel Frog (CC0), https://pixelfrog-assets.itch.io/pirate-bomb

const PACK := "res://examples/art/pirate/pirate.anims.json"
const TILES := preload("res://examples/art/pirate/tiles.png")
const TILE := 64
## The cabin, one character per 64 px tile: # is wall, - a plank platform you can jump up
## through, . is open cabin. The walls and the back wall pick their tiles from their neighbours.
const MAP := [
	"##############",
	"#............#",
	"#............#",
	"#............#",
	"#............#",
	"#....---.....#",
	"#.........####",
	"##############",
]

## The darkness: everything is multiplied by this before the lights are added.
const NIGHT := Color(0.06, 0.06, 0.1)
const MOON := Color(0.49, 0.61, 1.0)
const CANDLE := Color(1.0, 0.65, 0.3)

const RUN := 190.0 ## the Bomb Guy's running speed, in pixels a second
const JUMP := 620.0 ## his take-off speed
const GRAVITY := 1500.0
const FUSE := 2.0 ## seconds before a bomb goes off

@onready var status: Label = $Hud/Status

var file: SpriteBuddyFile
var world: Node2D ## the cabin and everything lit in it
var glows: CanvasLayer ## things that shine, which the darkness doesn't touch
var portholes: Array[Dictionary] = []
var candles: Array[Dictionary] = []
var player: SpriteBuddySprite2D
var pirate: SpriteBuddySprite2D
var me := { "x": 150.0, "y": 448.0, "vy": 0.0, "ground": true, "facing": 1, "busy": true }
var patrol := { "x": 600.0, "from": 420.0, "to": 600.0, "dir": -1, "wait": 0.0, "hurt": false }
var bomb: Dictionary = {}
var time := 0.0
var next_lightning := 3.0 ## the first flash comes soon, then every few seconds
var lightning_at := -10.0
var shake := 0.0
var camera: Camera2D

var _light_texture := _make_light_texture()
var _add := _additive()


func _ready() -> void:
	file = SpriteBuddyFile.load_path(PACK)
	var darkness := CanvasModulate.new()
	darkness.color = NIGHT
	add_child(darkness)
	world = Node2D.new()
	add_child(world)
	glows = CanvasLayer.new()
	glows.follow_viewport_enabled = true # moves with the camera like the world does
	add_child(glows)
	_build_cabin()

	# The portholes, with moonlight streaming in. Lightning makes them flash.
	for x in [250.0, 640.0]:
		_place(_sprite("7-Objects_Window"), x, 205.0)
		var beam := _glow("7-Objects_Window Light")
		_corner(beam, x - 20.0, 165.0)
		beam.modulate = MOON
		portholes.append({ "beam": beam, "light": _light(Vector2(x, 175), MOON, 320.0, 0.9, 30.0) })

	# Candles: on the table, on the plank platform and on the barrel. Each flickers on its own.
	var table := _place(_sprite("7-Objects_Table"), 330.0, 448.0)
	_place(_sprite("7-Objects_Chair"), 266.0, 448.0)
	_place(_sprite("7-Objects_Bottles"), 355.0, 320.0)
	var barrel := _place(_sprite("7-Objects_Barrel"), 780.0, 384.0)
	_place(_sprite("7-Objects_Skull"), 690.0, 384.0)
	_place(_sprite("7-Objects_ChainBig"), 112.0, 64.0, true)
	_place(_sprite("7-Objects_ChainSmall"), 540.0, 64.0, true)
	_place(_sprite("7-Objects_ChainBig"), 760.0, 64.0, true)
	var door := _place(_sprite("7-Objects_Closed"), 150.0, 448.0)
	var spots := [Vector2(330, _top(table)), Vector2(470, 320), Vector2(780, _top(barrel))]
	for i in spots.size():
		var at: Vector2 = spots[i]
		_place(_sprite("7-Objects_Candle"), at.x, at.y + 2.0)
		var halo := _glow("7-Objects_Candle Light")
		_corner(halo, at.x - 29.0, at.y - 45.0)
		var light := _light(Vector2(at.x, at.y - 26.0), CANDLE, 220.0, 1.4, 24.0)
		candles.append({ "halo": halo, "light": light, "seed": i * 2.3 })

	# The Bomb Guy you play: he comes out of the door first.
	player = _sprite("1-Player-Bomb Guy_Door-out")
	_when_done(player, func() -> void:
		me.busy = false
		player.play("1-Player-Bomb Guy_Idle"))
	door.play("7-Objects_Opening")
	_when_done(door, func() -> void:
		door.play("7-Objects_Closing")
		_when_done(door, func() -> void: door.play("7-Objects_Closed")))

	# A bald pirate on patrol, in and out of the light.
	pirate = _sprite("2-Enemy-Bold Pirate_Run")

	# The camera follows the Bomb Guy round the cabin.
	camera = Camera2D.new()
	camera.limit_right = MAP[0].length() * TILE
	camera.limit_bottom = MAP.size() * TILE
	camera.limit_left = 0
	camera.limit_top = 0
	world.add_child(camera)
	camera.make_current()


func _unhandled_input(event: InputEvent) -> void:
	if event.is_action_pressed("ui_accept") or event.is_action_pressed("ui_up"):
		jump()
	if event is InputEventKey and event.pressed and not event.echo and event.keycode == KEY_B:
		drop_bomb()


func _process(delta: float) -> void:
	var dt := minf(delta, 0.1)
	time += dt
	_move_player(dt)
	_move_pirate(dt)
	_update_bomb(dt)
	_flicker()
	if time > next_lightning:
		lightning()
	# Shake the cabin after an explosion.
	shake = maxf(0.0, shake - dt * 3.0)
	camera.offset = Vector2(randf() - 0.5, randf() - 0.5) * 14.0 * shake
	camera.position = player.position
	status.text = "Arrows run, Space jumps, B drops a bomb"


func _flicker() -> void:
	for candle in candles:
		var f: float = 0.09 * sin(time * 9.0 + candle.seed) + 0.06 * sin(time * 23.0 + candle.seed * 3.0)
		var light: PointLight2D = candle.light
		light.energy = 1.4 + 3.0 * f
		candle.halo.modulate.a = 0.3 + 1.5 * f
	# Lightning: a bright flash, a second one a moment later, and a slow fade.
	var since := time - lightning_at
	var flash := 0.0
	if since >= 0.0:
		flash = exp(-since * 7.0) + (0.8 * exp(-(since - 0.22) * 4.0) if since > 0.22 else 0.0)
	for porthole in portholes:
		var light: PointLight2D = porthole.light
		light.energy = 0.9 + 2.5 * flash
		light.texture_scale = (320.0 + 400.0 * minf(1.0, flash)) / 128.0
		light.color = Color(0.87, 0.9, 1.0) if flash > 0.15 else MOON
		porthole.beam.modulate.a = 0.35 + 0.65 * minf(1.0, flash)


## Lightning flashes through the portholes.
func lightning() -> void:
	lightning_at = time
	next_lightning = time + 5.0 + randf() * 5.0


func jump() -> void:
	if not me.ground or me.busy:
		return
	me.vy = -JUMP
	me.ground = false


func _move_player(dt: float) -> void:
	var dir := 0
	if not me.busy:
		dir = int(Input.is_action_pressed("ui_right")) - int(Input.is_action_pressed("ui_left"))
	if dir != 0:
		me.facing = dir

	# Across, stopping at walls; then down, landing on walls and (only from above) platforms.
	var x: float = me.x + dir * RUN * dt
	if not _solid(x + 12 * dir, me.y - 4) and not _solid(x + 12 * dir, me.y - 40):
		me.x = x
	me.vy += GRAVITY * dt
	var y: float = me.y + me.vy * dt
	var was_ground: bool = me.ground
	me.ground = false
	if me.vy >= 0.0:
		var floor_y := floorf(y / TILE) * TILE # the top of the tile the feet would be in
		# Platforms only hold him when his feet were above them, so he jumps up through them.
		var standing := false
		for fx in [me.x - 10.0, me.x + 10.0]:
			if _solid(fx, y) or (_platform(fx, y) and me.y <= floor_y + 1.0):
				standing = true
		if standing:
			me.y = floor_y
			me.vy = 0.0
			me.ground = true
		else:
			me.y = y
	elif _solid(me.x, y - 44.0):
		me.vy = 0.0 # bumped his head
	else:
		me.y = y

	if not me.busy:
		var anim := "1-Player-Bomb Guy_Idle"
		if not me.ground:
			anim = "1-Player-Bomb Guy_Jump" if me.vy < 0.0 else "1-Player-Bomb Guy_Fall"
		elif not was_ground:
			anim = "1-Player-Bomb Guy_Ground"
			_when_done(player, func() -> void: player.play("1-Player-Bomb Guy_Idle"))
		elif dir != 0:
			anim = "1-Player-Bomb Guy_Run"
		elif player.animation == "1-Player-Bomb Guy_Ground":
			anim = "" # still landing
		if anim != "" and player.animation != anim:
			player.play(anim)
	player.position = Vector2(roundf(me.x), roundf(me.y))
	# Godot turns the normals with the sprite, so a mirrored sprite is still lit from the right side.
	player.scale.x = me.facing


func _move_pirate(dt: float) -> void:
	if patrol.hurt:
		return
	if patrol.wait > 0.0:
		patrol.wait -= dt
		if patrol.wait <= 0.0:
			pirate.play("2-Enemy-Bold Pirate_Run")
	else:
		patrol.x += patrol.dir * 70.0 * dt
		if patrol.x < patrol.from or patrol.x > patrol.to:
			patrol.x = clampf(patrol.x, patrol.from, patrol.to)
			patrol.dir = -patrol.dir
			patrol.wait = 1.6
			pirate.play("2-Enemy-Bold Pirate_Idle")
	pirate.position = Vector2(roundf(patrol.x), 448.0)
	pirate.scale.x = patrol.dir


## Drops a lit bomb at the Bomb Guy's feet: its fuse sparks, then it goes off.
func drop_bomb() -> void:
	if not bomb.is_empty() or me.busy:
		return
	var x := roundf(me.x + me.facing * 22.0)
	var sprite := _place(_sprite("7-Objects_Bomb-On"), x, me.y)
	var fuse := _light(Vector2(x, _top(sprite)), Color(1.0, 0.48, 0.16), 130.0, 1.0, 20.0)
	bomb = { "sprite": sprite, "x": x, "y": me.y, "fuse": fuse, "timer": FUSE, "flash": null, "age": 0.0 }


func _update_bomb(dt: float) -> void:
	if bomb.is_empty():
		return
	bomb.timer -= dt
	if bomb.flash == null:
		bomb.fuse.energy = 0.9 + 0.5 * randf() # sparks
		if bomb.timer > 0.0:
			return
		# Bang: the bomb becomes the explosion, which shines rather than being lit.
		bomb.sprite.queue_free()
		var boom := _glow("7-Objects_Bomb Explotion")
		_place(boom, bomb.x, bomb.y + 20.0) # round the bomb
		_when_done(boom, func() -> void: boom.visible = false)
		bomb.sprite = boom
		bomb.fuse.queue_free()
		bomb.flash = _light(Vector2(bomb.x, bomb.y - 30.0), Color(1.0, 0.75, 0.44), 640.0, 3.0, 120.0)
		shake = 1.0
		if absf(patrol.x - bomb.x) < 140.0 and not patrol.hurt:
			patrol.hurt = true
			pirate.play("2-Enemy-Bold Pirate_Hit")
			_when_done(pirate, func() -> void:
				patrol.hurt = false
				pirate.play("2-Enemy-Bold Pirate_Run"))
		return
	bomb.age += dt
	bomb.flash.energy = 3.0 * exp(-bomb.age * 3.0)
	if bomb.age > 1.6:
		bomb.flash.queue_free()
		bomb.sprite.queue_free()
		bomb = {}


## A sprite lit by Godot's lights through the pack's normal map.
func _sprite(animation: String) -> SpriteBuddySprite2D:
	var sprite := SpriteBuddySprite2D.new()
	sprite.set_file(file)
	sprite.animation = animation
	world.add_child(sprite)
	return sprite


## A sprite that shines: drawn additively on its own layer, which the darkness doesn't reach.
func _glow(animation: String) -> SpriteBuddySprite2D:
	var sprite := SpriteBuddySprite2D.new()
	sprite.set_file(file)
	sprite.use_normals = false
	sprite.material = _add
	sprite.animation = animation
	glows.add_child(sprite)
	return sprite


## A point light: it fades out `radius` pixels away, and shines from `height` pixels toward the
## viewer onto normal-mapped sprites.
func _light(at: Vector2, color: Color, radius: float, energy: float, height: float) -> PointLight2D:
	var light := PointLight2D.new()
	light.position = at
	light.color = color
	light.energy = energy
	light.height = height
	light.texture = _light_texture
	light.texture_scale = radius / 128.0 # the texture is 256 px across
	world.add_child(light)
	return light


## Puts a sprite's art (not its frame) with its bottom middle at (`x`, `y`), or with its top
## middle there when `hang` is set, like a chain from the ceiling.
func _place(sprite: SpriteBuddySprite2D, x: float, y: float, hang := false) -> SpriteBuddySprite2D:
	var box := _box(sprite.animation)
	var top := y - box.position.y if hang else y - box.end.y
	sprite.position = Vector2(roundf(x - box.position.x - box.size.x / 2.0), roundf(top))
	return sprite


## Puts a sprite's art with its top left corner at (`x`, `y`).
func _corner(sprite: SpriteBuddySprite2D, x: float, y: float) -> void:
	sprite.position = Vector2(x, y) - _box(sprite.animation).position


## The top of a placed sprite's art.
func _top(sprite: SpriteBuddySprite2D) -> float:
	return sprite.position.y + _box(sprite.animation).position.y


## Where an animation's first frame has art, relative to the sprite's origin (its pivot).
func _box(animation: String) -> Rect2:
	var frame: Dictionary = file.frames[file.find_animation(animation).frames[0].frame]
	var trim := Vector2(frame.trim) if typeof(frame.trim) != TYPE_NIL else Vector2.ZERO
	var rect: Rect2i = frame.rect
	return Rect2(trim - frame.pivot, Vector2(rect.size))


## Calls `done` once, when `sprite`'s animation has played its last frame through. Playing
## another animation first cancels it.
func _when_done(sprite: SpriteBuddySprite2D, done: Callable) -> void:
	var last: int = file.find_animation(sprite.animation).frames.size() - 1
	sprite.set_meta("when_done", { "animation": sprite.animation, "last": last, "seen_last": false, "done": done })
	if not sprite.has_meta("watched"):
		sprite.set_meta("watched", true)
		sprite.frame_changed.connect(_on_frame.bind(sprite))


func _on_frame(index: int, sprite: SpriteBuddySprite2D) -> void:
	if not sprite.has_meta("when_done"):
		return
	var waiting: Dictionary = sprite.get_meta("when_done")
	if sprite.animation != waiting.animation:
		sprite.remove_meta("when_done")
	elif index == waiting.last:
		waiting.seen_last = true
	elif index == 0 and waiting.seen_last:
		sprite.remove_meta("when_done")
		waiting.done.call()


func _cell(x: float, y: float) -> String:
	var r := floori(y / TILE)
	var c := floori(x / TILE)
	if r < 0 or r >= MAP.size() or c < 0 or c >= MAP[r].length():
		return "#"
	return MAP[r][c]


func _solid(x: float, y: float) -> bool:
	return _cell(x, y) == "#"


func _platform(x: float, y: float) -> bool:
	return _cell(x, y) == "-"


## Lays the cabin's tiles. They have no normal map, so the lights light them evenly.
func _build_cabin() -> void:
	for r in MAP.size():
		var line: String = MAP[r]
		for c in line.length():
			if line[c] == "#":
				# A wall shows bricks on each side that faces the cabin.
				var up := not _wall(c, r - 1)
				var down := not _wall(c, r + 1)
				var left := not _wall(c - 1, r)
				var right := not _wall(c + 1, r)
				var col := 0 if left else (2 if right else 1)
				if up:
					_tile(c, r, col, 0)
				elif down:
					_tile(c, r, col, 2)
				elif left or right:
					_tile(c, r, col, 1)
				elif not _wall(c + 1, r + 1):
					_tile(c, r, 0, 3)
				elif not _wall(c - 1, r + 1):
					_tile(c, r, 1, 3)
				elif not _wall(c + 1, r - 1):
					_tile(c, r, 0, 4)
				elif not _wall(c - 1, r - 1):
					_tile(c, r, 1, 4)
				else:
					_tile(c, r, 1, 1)
				continue
			# The back wall, shaded where it meets the walls.
			var back_col := 3 if _wall(c - 1, r) else (5 if _wall(c + 1, r) else 4)
			var back_row := 0 if _wall(c, r - 1) else (2 if _wall(c, r + 1) else 1)
			_tile(c, r, back_col, back_row)
			if line[c] == "-":
				# Plank platforms: ends and middles.
				var l := c > 0 and line[c - 1] == "-"
				var rt := c + 1 < line.length() and line[c + 1] == "-"
				if l and rt:
					_tile(c, r, 5, 3)
				elif rt:
					_tile(c, r, 4, 3)
				elif l:
					_tile(c, r, 4, 4)
				else:
					_tile(c, r, 5, 4)


func _wall(c: int, r: int) -> bool:
	if r < 0 or r >= MAP.size() or c < 0 or c >= MAP[r].length():
		return true
	return MAP[r][c] == "#"


func _tile(c: int, r: int, col: int, row: int) -> void:
	var sprite := Sprite2D.new()
	var region := AtlasTexture.new()
	region.atlas = TILES
	region.region = Rect2(col * TILE, row * TILE, TILE, TILE)
	sprite.texture = region
	sprite.centered = false
	sprite.position = Vector2(c * TILE, r * TILE)
	world.add_child(sprite)


## A soft round light, white, fading out like the browser examples' lights: (1 - d / r)².
static func _make_light_texture() -> GradientTexture2D:
	var gradient := Gradient.new()
	var offsets := PackedFloat32Array()
	var colors := PackedColorArray()
	for i in 11:
		var f := 1.0 - i / 10.0
		offsets.append(i / 10.0)
		colors.append(Color(f * f, f * f, f * f))
	gradient.offsets = offsets
	gradient.colors = colors
	var texture := GradientTexture2D.new()
	texture.gradient = gradient
	texture.width = 256
	texture.height = 256
	texture.fill = GradientTexture2D.FILL_RADIAL
	texture.fill_from = Vector2(0.5, 0.5)
	texture.fill_to = Vector2(0.5, 0.0)
	return texture


static func _additive() -> CanvasItemMaterial:
	var material := CanvasItemMaterial.new()
	material.blend_mode = CanvasItemMaterial.BLEND_MODE_ADD
	material.light_mode = CanvasItemMaterial.LIGHT_MODE_UNSHADED
	return material

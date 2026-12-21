#version 140

// The cabin's walls, lit by up to eight point lights at once. They have no normal map, so each
// light simply fades out towards its radius like the sprites' lights do: (1 - d / r)^2.

in mediump vec2 var_texcoord0;
in highp vec2 var_world;

out vec4 out_fragColor;

uniform mediump sampler2D texture_sampler;

uniform fs_uniforms
{
    mediump vec4 tint;
    // rgb: the light every pixel gets, lit or not.
    mediump vec4 ambient;
    // Each light: xy its world position, w its radius (0 for none); rgb its colour, a brightness.
    highp vec4 light_pos0;
    mediump vec4 light_color0;
    highp vec4 light_pos1;
    mediump vec4 light_color1;
    highp vec4 light_pos2;
    mediump vec4 light_color2;
    highp vec4 light_pos3;
    mediump vec4 light_color3;
    highp vec4 light_pos4;
    mediump vec4 light_color4;
    highp vec4 light_pos5;
    mediump vec4 light_color5;
    highp vec4 light_pos6;
    mediump vec4 light_color6;
    highp vec4 light_pos7;
    mediump vec4 light_color7;
};

vec3 shine(vec4 pos, vec4 color)
{
    if (pos.w <= 0.0)
    {
        return vec3(0.0);
    }
    float f = clamp(1.0 - length(pos.xy - var_world) / pos.w, 0.0, 1.0);
    return color.rgb * color.a * f * f;
}

void main()
{
    vec3 light = ambient.rgb;
    light += shine(light_pos0, light_color0);
    light += shine(light_pos1, light_color1);
    light += shine(light_pos2, light_color2);
    light += shine(light_pos3, light_color3);
    light += shine(light_pos4, light_color4);
    light += shine(light_pos5, light_color5);
    light += shine(light_pos6, light_color6);
    light += shine(light_pos7, light_color7);
    vec4 c = texture(texture_sampler, var_texcoord0.xy) * tint;
    out_fragColor = vec4(c.rgb * min(light, vec3(1.0)), c.a);
}

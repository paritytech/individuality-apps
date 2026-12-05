// @material 1
// @control {"name":"art","label":"Art image","type":"samplerVec4"}
// @control {"name":"channel","label":"Channel (0 R, 1 G, 2 B)","type":"float","default":0,"min":0,"max":2}
// @control {"name":"box","label":"Art box (dp: x from the anchor edge, y, width or right inset, height)","type":"vec4","default":[0,0,420,234]}
// @control {"name":"anchor","label":"Anchor (0 left edge, 1 right edge, 2 stretched between insets)","type":"float","default":0,"min":0,"max":2}
// @control {"name":"colour","label":"Ink colour","type":"vec3","default":[0.07,0.07,0.08]}
// @control {"name":"amount","label":"Ink amount","type":"float","default":0.92,"min":0,"max":1}
// @control {"name":"grain","label":"Ink texture","type":"float","default":0.3,"min":0,"max":1}
// @control {"name":"foil","label":"Foil (metallic ink)","type":"float","default":0,"min":0,"max":1}
// @control {"name":"etch","label":"Etched into the glass","type":"float","default":0,"min":0,"max":1}
// @control {"name":"cardHeight","label":"Card height (dp)","type":"float","default":234,"min":50,"max":1000}
// @control {"name":"tiltAmount","label":"Tilt response","type":"float","default":0.7,"min":0,"max":1.5}
// @control {"name":"tiltRange","label":"Tilt range (deg)","type":"float","default":22,"min":5,"max":90}
// @control {"name":"restPitch","label":"Resting pitch (deg)","type":"float","default":40,"min":0,"max":90}
// @control {"name":"tiltTail","label":"Tilt beyond the range","type":"float","default":0.18,"min":0,"max":1}
// @control {"name":"drift","label":"Idle drift","type":"float","default":0.04,"min":0,"max":0.3}
// Ink laid through one channel of an image placed at real size in a box anchored
// to the card's left or right edge, or stretched between two insets: printed with
// a faint grain and soft relief, hot-foil metal with a sweeping highlight, or
// etched glass.
vec2 lightFromTilt() {
  // Eased around the resting pose, never flat: past the range the light keeps
  // moving at the tail's rate, and a slow drift keeps a still phone alive.
  vec2 x = vec2(sl_tilt.x * 90.0, sl_tilt.y * 90.0 - p_restPitch) / p_tiltRange;
  vec2 eased = tanh(x) + p_tiltTail * x;
  vec2 idle = vec2(sin(sl_time * 0.37), cos(sl_time * 0.29)) * p_drift;
  return p_tiltAmount * eased + idle;
}

float coverAt(vec2 at) {
  if (at.x < 0.0 || at.y < 0.0 || at.x > 1.0 || at.y > 1.0) return 0.0;
  vec4 art = texture(sp_art, at);
  return p_channel < 0.5 ? art.r : (p_channel < 1.5 ? art.g : art.b);
}

vec4 material(vec2 uv) {
  vec4 colour = texture(r_input, uv);
  vec2 size = sl_resolution;
  float dp = size.y / p_cardHeight;
  vec2 q = uv * size / dp;
  float cardWidth = size.x / dp;
  float width = p_anchor > 1.5 ? cardWidth - p_box.x - p_box.z : p_box.z;
  float fromLeft = p_anchor > 0.5 && p_anchor < 1.5 ? cardWidth - p_box.x - p_box.z : p_box.x;
  vec2 boxSize = vec2(max(width, 1.0), p_box.w);
  vec2 at = (q - vec2(fromLeft, p_box.y)) / boxSize;
  float cover = coverAt(at);
  if (cover <= 0.0) return colour;
  vec2 light = lightFromTilt();
  vec2 tap = 0.8 / boxSize;
  float gx = coverAt(at + vec2(tap.x, 0.0)) - coverAt(at - vec2(tap.x, 0.0));
  float gy = coverAt(at + vec2(0.0, tap.y)) - coverAt(at - vec2(0.0, tap.y));
  vec3 n = normalize(vec3(-gx, -gy, 1.0));
  vec3 lightDir = normalize(vec3(-0.35 - light.x * 0.6, -0.45 - light.y * 0.5, 0.8));
  float ndl = max(dot(n, lightDir), 0.0);
  float fibre = texture(r_noise, floor(q * 2.0) / 1024.0);
  float speck = texture(r_noise, floor(q * 0.7) / 1024.0 + 0.5);
  float density = 1.0 - p_grain * (0.18 * fibre + 0.12 * speck);
  vec3 printed = p_colour * (0.82 + 0.18 * ndl) + vec3(p_grain * 0.04 * (fibre - 0.5));
  float sweep = 0.5 + 0.5 * sin((uv.x * 1.4 + uv.y * 0.8) * 5.0 - light.x * 3.0 + light.y * 2.0);
  vec3 halfway = normalize(lightDir + vec3(0.0, 0.0, 1.0));
  float glint = pow(max(dot(n, halfway), 0.0), 50.0);
  vec3 metal = p_colour * (0.45 + 0.8 * sweep * sweep) + vec3(glint * 0.7) + vec3(0.25 * fibre * sweep);
  vec3 etched = mix(colour.rgb, vec3(1.0), 0.35) * (0.9 + 0.2 * ndl) - vec3(0.12) * (1.0 - ndl);
  vec3 ink = mix(mix(printed, metal, p_foil), etched, p_etch);
  colour.rgb = mix(colour.rgb, clamp(ink, 0.0, 1.0), cover * p_amount * density);
  return colour;
}

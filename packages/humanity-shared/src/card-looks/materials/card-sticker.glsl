// @material 1
// @control {"name":"art","label":"Sticker image (R shape, G field, B symbol)","type":"samplerVec4"}
// @control {"name":"box","label":"Image box (dp: x from the anchor edge, y, width or right inset, height)","type":"vec4","default":[0,58,40,44]}
// @control {"name":"anchor","label":"Anchor (0 left edge, 1 right edge, 2 stretched between insets)","type":"float","default":1,"min":0,"max":2}
// @control {"name":"colour","label":"Field colour","type":"vec3","default":[0.88,0.54,0.07]}
// @control {"name":"symbol","label":"Symbol colour","type":"vec3","default":[0.16,0.11,0.02]}
// @control {"name":"lift","label":"Lift off the card","type":"float","default":0.8,"min":0,"max":2}
// @control {"name":"gloss","label":"Laminate gloss","type":"float","default":0.45,"min":0,"max":1}
// @control {"name":"cardHeight","label":"Card height (dp)","type":"float","default":234,"min":50,"max":1000}
// @control {"name":"tiltAmount","label":"Tilt response","type":"float","default":0.7,"min":0,"max":1.5}
// @control {"name":"tiltRange","label":"Tilt range (deg)","type":"float","default":22,"min":5,"max":90}
// @control {"name":"restPitch","label":"Resting pitch (deg)","type":"float","default":40,"min":0,"max":90}
// @control {"name":"tiltTail","label":"Tilt beyond the range","type":"float","default":0.18,"min":0,"max":1}
// @control {"name":"drift","label":"Idle drift","type":"float","default":0.04,"min":0,"max":0.3}
// A vinyl sticker on the card. The image's red channel is the die-cut shape
// (with its white border), green the printed field, blue the symbol. The sticker
// stands a little off the card: a soft shadow under it, a thin edge that
// catches the light, and a glossy laminate whose highlight slides with the tilt.
// The card under it shows through the thin vinyl.
vec2 lightFromTilt() {
  // Eased around the resting pose, never flat: past the range the light keeps
  // moving at the tail's rate, and a slow drift keeps a still phone alive.
  vec2 x = vec2(sl_tilt.x * 90.0, sl_tilt.y * 90.0 - p_restPitch) / p_tiltRange;
  vec2 eased = tanh(x) + p_tiltTail * x;
  vec2 idle = vec2(sin(sl_time * 0.37), cos(sl_time * 0.29)) * p_drift;
  return p_tiltAmount * eased + idle;
}

vec4 artAt(vec2 at) {
  if (at.x < 0.0 || at.y < 0.0 || at.x > 1.0 || at.y > 1.0) return vec4(0.0);
  return texture(sp_art, at);
}

float shapeSoft(vec2 at, vec2 boxSize, float r) {
  vec2 t = r / boxSize;
  float s = artAt(at).r * 0.2;
  for (int i = 0; i < 8; i++) {
    float a = float(i) * 0.785398;
    s += artAt(at + vec2(cos(a), sin(a)) * t).r * 0.1;
  }
  return s;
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
  vec2 light = lightFromTilt();

  // Contact shadow: hugging the die-cut edge, barely offset, as thin vinyl casts.
  vec2 away = vec2(0.35 + light.x * 0.6, 0.45 + light.y * 0.5) * p_lift * 0.5;
  float shadow = shapeSoft(at - away / boxSize, boxSize, 0.9);
  vec4 art = artAt(at);
  float shape = art.r;
  colour.rgb *= 1.0 - 0.3 * shadow * (1.0 - shape);
  if (shape <= 0.0) return colour;

  // What the sticker is pressed onto: the card's local light and its fine detail
  // (the wordmark's relief, the grain) show through the thin vinyl.
  vec2 px = 3.0 / size * dp;
  vec3 c0 = colour.rgb;
  float lum0 = dot(c0, vec3(0.2126, 0.7152, 0.0722));
  float avg = 0.0;
  for (int i = 0; i < 6; i++) {
    float a = float(i) * 1.0472;
    avg += dot(texture(r_input, uv + vec2(cos(a), sin(a)) * px).rgb, vec3(0.2126, 0.7152, 0.0722));
  }
  avg /= 6.0;
  float detail = lum0 - avg;

  // A flat face with a crisp, thin edge: the vinyl's thickness, lit on one side.
  vec2 tap = 0.7 / boxSize;
  float gx = artAt(at + vec2(tap.x, 0.0)).r - artAt(at - vec2(tap.x, 0.0)).r;
  float gy = artAt(at + vec2(0.0, tap.y)).r - artAt(at - vec2(0.0, tap.y)).r;
  vec3 n = normalize(vec3(-gx * 0.5, -gy * 0.5, 1.0));
  vec3 lightDir = normalize(vec3(-0.35 - light.x * 0.6, -0.45 - light.y * 0.5, 0.8));
  float ndl = clamp(dot(n, lightDir), 0.0, 1.0);
  float flatLit = lightDir.z;

  vec3 vinyl = vec3(0.96, 0.96, 0.95);
  vinyl = mix(vinyl, p_colour, art.g);
  vinyl = mix(vinyl, p_symbol, art.b);
  float fibre = texture(r_noise, floor(q * 2.0) / 1024.0) - 0.5;
  vinyl *= 1.0 + (ndl - flatLit) * 0.9;
  vinyl *= 0.74 + 0.42 * avg;
  vinyl += detail * 0.55 + fibre * 0.02;
  // Laminate: a soft sheen that travels with the card's light, and an edge glint.
  float band = (uv.x * 1.2 + uv.y * 0.9) * 3.0 + light.x * 2.4 - light.y * 1.6;
  float sheen = pow(0.5 + 0.5 * sin(band), 12.0) * 0.18;
  vec3 halfway = normalize(lightDir + vec3(0.0, 0.0, 1.0));
  float glint = pow(max(dot(n, halfway), 0.0), 80.0) * 0.25 * step(0.02, abs(gx) + abs(gy));
  vinyl += vec3(sheen + glint) * p_gloss;
  colour.rgb = mix(colour.rgb, clamp(vinyl, 0.0, 1.0), shape);
  return colour;
}

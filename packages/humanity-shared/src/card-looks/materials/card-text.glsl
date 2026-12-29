// @material 1
// @control {"name":"box","label":"Text box (dp: left, top, right inset, height)","type":"vec4","default":[66,14,52,44]}
// @control {"name":"contrast","label":"Brightness between ground and text","type":"float","default":0.91,"min":0.01,"max":1}
// @control {"name":"colour","label":"Ink colour","type":"vec3","default":[0.07,0.07,0.08]}
// @control {"name":"amount","label":"Ink amount","type":"float","default":0.92,"min":0,"max":1}
// @control {"name":"grain","label":"Ink texture","type":"float","default":0.5,"min":0,"max":1}
// @control {"name":"satin","label":"Satin sheen","type":"float","default":0.6,"min":0,"max":1}
// @control {"name":"cardHeight","label":"Card height (dp)","type":"float","default":234,"min":50,"max":1000}
// @control {"name":"tiltAmount","label":"Tilt response","type":"float","default":0.7,"min":0,"max":1.5}
// @control {"name":"tiltRange","label":"Tilt range (deg)","type":"float","default":22,"min":5,"max":90}
// @control {"name":"restPitch","label":"Resting pitch (deg)","type":"float","default":40,"min":0,"max":90}
// @control {"name":"tiltTail","label":"Tilt beyond the range","type":"float","default":0.18,"min":0,"max":1}
// @control {"name":"drift","label":"Idle drift","type":"float","default":0.04,"min":0,"max":0.3}
// The card's own text, as the host set it, printed on the card in satin ink.
// The text is read from the base, the picture of the node's children, inside a
// box where the children lay nothing but text on a solid ground. It is read by
// how far its brightness is from the ground's, light on dark or dark on light,
// so it holds in either theme, and never by alpha: one host's base is opaque and
// another's is clear where nothing is drawn. The ink itself is card-ink's satin
// print.
vec2 lightFromTilt() {
  // Eased around the resting pose, never flat: past the range the light keeps
  // moving at the tail's rate, and a slow drift keeps a still phone alive.
  vec2 x = vec2(sl_tilt.x * 90.0, sl_tilt.y * 90.0 - p_restPitch) / p_tiltRange;
  vec2 eased = tanh(x) + p_tiltTail * x;
  vec2 idle = vec2(sin(sl_time * 0.37), cos(sl_time * 0.29)) * p_drift;
  return p_tiltAmount * eased + idle;
}

float brightnessAt(vec2 at) {
  return dot(texture(r_base, at).rgb, vec3(0.2126, 0.7152, 0.0722));
}

// How much text covers a point of the card, given in dp from its top-left.
float coverAt(vec2 q) {
  vec2 card = sl_resolution * p_cardHeight / sl_resolution.y;
  if (q.x < p_box.x || q.y < p_box.y || q.x > card.x - p_box.z || q.y > p_box.y + p_box.w) return 0.0;
  // The box's own corner is bare ground: the text starts further in.
  float ground = brightnessAt((p_box.xy + 0.5) / card);
  // The ground's own rounding, a level or two of 255, is not text.
  float cover = abs(brightnessAt(q / card) - ground) / max(p_contrast, 0.01);
  return clamp((cover - 0.02) / 0.98, 0.0, 1.0);
}

vec4 material(vec2 uv) {
  vec4 colour = texture(r_input, uv);
  float dp = sl_resolution.y / p_cardHeight;
  vec2 q = uv * sl_resolution / dp;
  float cover = coverAt(q);
  if (cover <= 0.0) return colour;
  vec2 light = lightFromTilt();
  float gx = coverAt(q + vec2(0.8, 0.0)) - coverAt(q - vec2(0.8, 0.0));
  float gy = coverAt(q + vec2(0.0, 0.8)) - coverAt(q - vec2(0.0, 0.8));
  vec3 n = normalize(vec3(-gx, -gy, 1.0));
  vec3 lightDir = normalize(vec3(-0.35 - light.x * 0.6, -0.45 - light.y * 0.5, 0.8));
  float ndl = max(dot(n, lightDir), 0.0);
  float fibre = texture(r_noise, floor(q * 2.0) / 1024.0);
  float speck = texture(r_noise, floor(q * 0.7) / 1024.0 + 0.5);
  float density = 1.0 - p_grain * (0.18 * fibre + 0.12 * speck);
  vec3 printed = p_colour * (0.82 + 0.18 * ndl) + vec3(p_grain * 0.04 * (fibre - 0.5));
  // Satin: a soft sheen of the ink's own that slides across it as the card tilts.
  float satinBand = exp(-pow((uv.x * 1.2 + uv.y * 0.7) - 0.9 - light.x * 0.9 + light.y * 0.6, 2.0) / 0.05);
  printed = mix(printed, printed * 0.85 + vec3(0.32) * (0.75 + 0.25 * fibre), satinBand * p_satin);
  colour.rgb = mix(colour.rgb, clamp(printed, 0.0, 1.0), cover * p_amount * density);
  return colour;
}

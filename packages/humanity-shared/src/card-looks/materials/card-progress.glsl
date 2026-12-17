// @material 1
// @control {"name":"box","label":"Line box (dp: left inset, top, right inset, height)","type":"vec4","default":[68,66,58,7]}
// @control {"name":"fill","label":"Filled share","type":"float","default":0.5,"min":0,"max":1}
// @control {"name":"colour","label":"Fill colour","type":"vec3","default":[0.38,0.4,0.43]}
// @control {"name":"depth","label":"Channel depth","type":"float","default":1,"min":0,"max":2}
// @control {"name":"sheen","label":"Fill sheen","type":"float","default":0.6,"min":0,"max":1}
// @control {"name":"cardHeight","label":"Card height (dp)","type":"float","default":234,"min":50,"max":1000}
// @control {"name":"tiltAmount","label":"Tilt response","type":"float","default":0.7,"min":0,"max":1.5}
// @control {"name":"tiltRange","label":"Tilt range (deg)","type":"float","default":22,"min":5,"max":90}
// @control {"name":"restPitch","label":"Resting pitch (deg)","type":"float","default":40,"min":0,"max":90}
// @control {"name":"tiltTail","label":"Tilt beyond the range","type":"float","default":0.18,"min":0,"max":1}
// @control {"name":"drift","label":"Idle drift","type":"float","default":0.04,"min":0,"max":0.3}
// A progress line inlaid in the card, stretched between two insets. A shallow
// channel is pressed into the surface: its floor a touch darker than the card,
// the wall on the light's side in shade and the far wall catching the light.
// A rounded bar is laid into it, as long as the filled share: smooth enamel,
// domed across its width, with a soft highlight that slides along it with the
// tilt and a bright lip on the side that faces the light. A share too short
// for a rounded bar fades in as a dot.
vec2 lightFromTilt() {
  // Eased around the resting pose, never flat: past the range the light keeps
  // moving at the tail's rate, and a slow drift keeps a still phone alive.
  vec2 x = vec2(sl_tilt.x * 90.0, sl_tilt.y * 90.0 - p_restPitch) / p_tiltRange;
  vec2 eased = tanh(x) + p_tiltTail * x;
  vec2 idle = vec2(sin(sl_time * 0.37), cos(sl_time * 0.29)) * p_drift;
  return p_tiltAmount * eased + idle;
}

// The nearest point to p on the segment from x = a + r to x = b - r of the line y = 0.
vec2 spine(vec2 p, float a, float b, float r) {
  return vec2(clamp(p.x, a + r, max(b - r, a + r)), 0.0);
}

vec4 material(vec2 uv) {
  vec4 colour = texture(r_input, uv);
  vec2 size = sl_resolution;
  float dp = size.y / p_cardHeight;
  vec2 q = uv * size / dp;
  float cardWidth = size.x / dp;
  float width = max(cardWidth - p_box.x - p_box.z, 1.0);
  float r = p_box.w * 0.5;
  // In dp from the line's left end, on its centre line.
  vec2 p = q - vec2(p_box.x, p_box.y + r);
  float px = 1.0 / dp;
  float track = length(p - spine(p, 0.0, width, r)) - r;
  if (track > px) return colour;

  vec2 light = lightFromTilt();
  vec3 lightDir = normalize(vec3(-0.35 - light.x * 0.6, -0.45 - light.y * 0.5, 0.8));
  vec2 toLight = normalize(lightDir.xy);
  float fibre = texture(r_noise, floor(q * 2.0) / 1024.0);

  // The channel. Near its edge the wall shows: in shade where the edge faces
  // the light, lit where it faces away.
  vec2 outward = normalize(p - spine(p, 0.0, width, r) + vec2(0.0, 0.0001));
  float facing = dot(outward, toLight);
  float wall = smoothstep(-1.6, 0.0, track);
  vec3 channel = colour.rgb * (1.0 - 0.06 * p_depth);
  channel *= 1.0 - 0.3 * p_depth * wall * max(facing, 0.0);
  channel += vec3(0.2 * p_depth * wall * max(-facing, 0.0));

  // The bar, 1dp in from the channel's edge.
  float inset = 1.0;
  float br = max(r - inset, 0.5);
  float run = p_fill * (width - 2.0 * inset);
  float end = inset + max(run, 2.0 * br);
  vec2 off = p - spine(p, inset, end, br);
  float bar = length(off) - br;
  float inBar = (1.0 - smoothstep(-px * 0.5, px * 0.5, bar)) * clamp(run / (2.0 * br), 0.0, 1.0);
  // Domed across its width: the surface leans out towards its edge.
  float lean = clamp(length(off) / br, 0.0, 1.0);
  vec3 n = normalize(vec3(normalize(off + vec2(0.0, 0.0001)) * lean * 0.9, 1.0));
  float ndl = max(dot(n, lightDir), 0.0);
  vec3 enamel = p_colour * (0.78 + 0.26 * ndl);
  float band = exp(-pow((uv.x * 1.2 + uv.y * 0.7) - 0.9 - light.x * 0.9 + light.y * 0.6, 2.0) / 0.05);
  enamel = mix(enamel, enamel * 0.85 + vec3(0.3), band * p_sheen * 0.7);
  float lip = pow(max(dot(n, normalize(lightDir + vec3(0.0, 0.0, 1.0))), 0.0), 24.0);
  enamel += vec3(lip * 0.35 * p_sheen) + vec3(0.03 * (fibre - 0.5));
  // A faint shade where the bar meets the channel floor.
  channel *= 1.0 - 0.12 * smoothstep(1.2, 0.0, bar) * (1.0 - inBar) * step(0.0001, run);

  vec3 inlaid = mix(channel, enamel, inBar);
  float inTrack = 1.0 - smoothstep(-px * 0.5, px * 0.5, track);
  colour.rgb = mix(colour.rgb, clamp(inlaid, 0.0, 1.0), inTrack);
  return colour;
}

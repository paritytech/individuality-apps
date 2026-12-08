// @material 1
// @control {"name":"gloss","label":"Clear coat","type":"float","default":0.8,"min":0,"max":1}
// @control {"name":"sharpness","label":"Highlight sharpness","type":"float","default":0.85,"min":0,"max":1}
// @control {"name":"tiltAmount","label":"Tilt response","type":"float","default":0.7,"min":0,"max":1.5}
// @control {"name":"tiltRange","label":"Tilt range (deg)","type":"float","default":22,"min":5,"max":90}
// @control {"name":"restPitch","label":"Resting pitch (deg)","type":"float","default":40,"min":0,"max":90}
// @control {"name":"tiltTail","label":"Tilt beyond the range","type":"float","default":0.18,"min":0,"max":1}
// @control {"name":"drift","label":"Idle drift","type":"float","default":0.04,"min":0,"max":0.3}
// A glossy clear coat over everything beneath it: a softbox reflection and a
// sharp highlight that slide across the card with tilt, stronger at grazing angles.
vec2 lightFromTilt() {
  // Eased around the resting pose, never flat: past the range the light keeps
  // moving at the tail's rate, and a slow drift keeps a still phone alive.
  vec2 x = vec2(sl_tilt.x * 90.0, sl_tilt.y * 90.0 - p_restPitch) / p_tiltRange;
  vec2 eased = tanh(x) + p_tiltTail * x;
  vec2 idle = vec2(sin(sl_time * 0.37), cos(sl_time * 0.29)) * p_drift;
  return p_tiltAmount * eased + idle;
}

vec4 material(vec2 uv) {
  vec4 colour = texture(r_input, uv);
  vec2 light = lightFromTilt();
  vec2 aspect = vec2(sl_resolution.x / max(sl_resolution.y, 1.0), 1.0);
  vec2 p = (uv - 0.5) * aspect;
  vec2 box = vec2(-0.35 - light.x * 0.55, -0.3 - light.y * 0.45);
  float soft = mix(0.5, 0.12, p_sharpness);
  float panel = 1.0 - smoothstep(0.42 - soft * 0.3, 0.42 + soft, length((p - box) * vec2(0.7, 1.5)));
  float streak = 1.0 - smoothstep(0.0, 0.06 + soft * 0.2, abs(dot(p - box * 0.6, normalize(vec2(0.8, -0.6)))) - 0.02);
  float edge = pow(clamp(length(p * vec2(1.0 / aspect.x, 1.0)) * 1.25, 0.0, 1.0), 4.0);
  float coat = (panel * 0.22 + streak * 0.18 + edge * 0.06) * p_gloss;
  colour.rgb = colour.rgb + (1.0 - colour.rgb) * coat;
  return colour;
}

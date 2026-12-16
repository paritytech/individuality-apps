// @material 1
// @control {"name":"art","label":"Card art (G relief)","type":"samplerVec4"}
// @control {"name":"tint","label":"Body tint, top","type":"vec3","default":[0.79,0.8,0.82]}
// @control {"name":"tint2","label":"Body tint, bottom","type":"vec3","default":[0.56,0.58,0.6]}
// @control {"name":"sheen","label":"Sheen (rgb, amount)","type":"vec4","default":[1,1,1,0.3]}
// @control {"name":"arc","label":"Iridescent arc","type":"float","default":0,"min":0,"max":1}
// @control {"name":"glow","label":"Inner glow (rgb, strength)","type":"vec4","default":[1,1,1,0]}
// @control {"name":"film","label":"Thin-film iridescence","type":"float","default":0,"min":0,"max":1}
// @control {"name":"frost","label":"Frosted, matte","type":"float","default":0.5,"min":0,"max":1}
// @control {"name":"relief","label":"Raised art (negative: pressed in)","type":"float","default":1.8,"min":-4,"max":4}
// @control {"name":"stipple","label":"Polka stipple","type":"float","default":0,"min":0,"max":1}
// @control {"name":"artWidth","label":"Art width (dp)","type":"float","default":420,"min":100,"max":1000}
// @control {"name":"cardHeight","label":"Card height (dp)","type":"float","default":234,"min":50,"max":1000}
// @control {"name":"tiltAmount","label":"Tilt response","type":"float","default":0.7,"min":0,"max":1.5}
// @control {"name":"tiltRange","label":"Tilt range (deg)","type":"float","default":22,"min":5,"max":90}
// @control {"name":"restPitch","label":"Resting pitch (deg)","type":"float","default":40,"min":0,"max":90}
// @control {"name":"tiltTail","label":"Tilt beyond the range","type":"float","default":0.18,"min":0,"max":1}
// @control {"name":"drift","label":"Idle drift","type":"float","default":0.04,"min":0,"max":0.3}
// The card's body: brushed metal or matte plastic. A tinted field with one
// broad, soft sheen in a colour of its own; it can also carry an iridescent
// arc, an inner glow or a thin-film hue shift. Frost turns it matte. The art's
// green channel stands out of the body (or is pressed into it, for a negative
// relief), with a polka stipple of raised dots behind it if asked; a fine grit
// covers the whole card, and its edge catches the light in a hairline.
// First stage: it ignores its input.
vec2 lightFromTilt() {
  // Eased around the resting pose, never flat: past the range the light keeps
  // moving at the tail's rate, and a slow drift keeps a still phone alive.
  vec2 x = vec2(sl_tilt.x * 90.0, sl_tilt.y * 90.0 - p_restPitch) / p_tiltRange;
  vec2 eased = tanh(x) + p_tiltTail * x;
  vec2 idle = vec2(sin(sl_time * 0.37), cos(sl_time * 0.29)) * p_drift;
  return p_tiltAmount * eased + idle;
}

vec3 spectrum(float x) {
  vec3 c = vec3(abs(x * 6.0 - 3.0) - 1.0, 2.0 - abs(x * 6.0 - 2.0), 2.0 - abs(x * 6.0 - 4.0));
  return clamp(c, 0.0, 1.0);
}

vec3 field(vec2 uv, vec2 light, float aspect) {
  vec2 p = vec2(uv.x * aspect, uv.y);
  vec3 c = mix(p_tint, p_tint2, smoothstep(0.0, 1.0, uv.y * 0.8 + uv.x * 0.2));
  vec2 sky = vec2(aspect * (0.1 - light.x * 0.08), 0.38 - light.y * 0.1);
  c = mix(c, c * vec3(0.7, 0.8, 0.94), exp(-dot(p - sky, p - sky) / 0.09) * 0.5 * (1.0 - p_frost));
  vec2 centre = vec2(aspect * (0.9 + light.x * 0.12), -0.62 + light.y * 0.12);
  float d = length(p - centre) - 0.98;
  float w = 0.16;
  float band = exp(-d * d / (w * w));
  vec3 arcTone = mix(vec3(0.98, 0.62, 0.32), vec3(0.42, 0.55, 0.95), smoothstep(-w, w, d));
  arcTone = mix(arcTone, vec3(0.7, 0.55, 0.92), smoothstep(0.0, w * 1.4, d));
  c = mix(c, c * arcTone * 1.3, band * p_arc * 0.95);
  // One broad, soft sheen: the surface is brushed, not polished.
  vec2 dir = normalize(vec2(0.62, -0.78));
  float across = dot(p - vec2(aspect * (0.45 - light.x * 0.35), 0.5 - light.y * 0.3), dir);
  c += p_sheen.rgb * exp(-across * across / 0.07) * 0.3 * p_sheen.a;
  // Thin film: a soft hue that turns with the viewing angle across the surface.
  float filmPhase = dot(p, vec2(0.55, 0.85)) * 1.3 + light.x * 0.9 - light.y * 0.7;
  vec3 filmTone = mix(vec3(0.9), spectrum(fract(filmPhase)), 0.35);
  c = mix(c, c * filmTone * 1.12, p_film * 0.6);
  return c;
}

// The raised art's height at `art` (0 to 1 across the art): the image's green,
// and over it the stipple, dots of 1.1dp on a 7dp grid, softened as by a blur.
float heightAt(vec2 art) {
  float h = texture(sp_art, art).g;
  vec2 q = art * vec2(p_artWidth, p_cardHeight);
  vec2 d = q - (floor((q - vec2(3.5, 4.0)) / 7.0 + 0.5) * 7.0 + vec2(3.5, 4.0));
  float bump = 0.64 * exp(-dot(d, d) / 1.88) * p_stipple;
  return h + bump * (1.0 - h);
}

vec4 material(vec2 uv) {
  vec2 size = sl_resolution;
  float aspect = size.x / max(size.y, 1.0);
  float dp = size.y / p_cardHeight;
  vec2 light = lightFromTilt();

  vec2 art = uv * size / dp / vec2(p_artWidth, p_cardHeight);
  vec2 tap = vec2(1.6 / p_artWidth, 1.6 / p_cardHeight);
  float h = heightAt(art);
  float hx = heightAt(art + vec2(tap.x, 0.0)) - heightAt(art - vec2(tap.x, 0.0));
  float hy = heightAt(art + vec2(0.0, tap.y)) - heightAt(art - vec2(0.0, tap.y));
  vec2 slope = vec2(hx, hy) * p_relief * 0.6;

  // The card: distance in from the rounded edge, and which way the edge faces.
  vec2 q = uv * size / dp;
  vec2 card = size / dp;
  vec2 k = abs(q - card * 0.5) - (card * 0.5 - 24.0);
  float inside = 24.0 - length(max(k, 0.0)) - min(max(k.x, k.y), 0.0);
  vec2 outward = normalize(sign(q - card * 0.5) * max(k, 0.0) + 0.0001);

  vec2 bend = slope * 0.03;
  vec3 c = field(uv - bend, light, aspect);
  if (dot(slope, slope) > 0.0004 && p_frost < 0.5) {
    c.r = field(uv - bend * 0.8, light, aspect).r;
    c.b = field(uv - bend * 1.25, light, aspect).b;
  }

  vec3 n = normalize(vec3(-slope * 0.8, 1.0));
  vec3 lightDir = normalize(vec3(-0.4 - light.x * 0.6, -0.5 - light.y * 0.5, 0.75));
  float ndl = max(dot(n, lightDir), 0.0);
  float spec = pow(max(dot(n, normalize(lightDir + vec3(0.0, 0.0, 1.0))), 0.0), mix(120.0, 18.0, p_frost));
  float raised = smoothstep(0.05, 0.6, h);
  float steep = clamp(length(slope) * 1.6, 0.0, 1.0);
  vec3 seen = field(uv - bend * 4.0 + vec2(0.0, 0.08), light, aspect);
  float bands = 0.5 + 0.5 * sin((uv.y + slope.y * 0.6) * 34.0 + light.y * 3.0);
  vec3 letter = seen * mix(vec3(0.72, 0.8, 0.95), vec3(1.04, 1.03, 1.0), (bands * 0.6 + 0.2) * (1.0 - p_frost));
  letter = mix(letter, letter * vec3(0.38, 0.42, 0.52), steep * 0.75 * (1.0 - p_frost * 0.6));
  // Matte letters have no glass in them: they are moulded, lit by their slope.
  letter = mix(letter, c * (0.9 + 0.16 * ndl), p_frost);
  c = mix(c, letter * (0.85 + 0.25 * ndl), raised * 0.9);
  // Pressed in (negative relief): the letters sit below the surface, so their
  // floor is in a little shade and catches no glint.
  float pressedIn = step(p_relief, -0.001);
  c *= 1.0 - raised * pressedIn * 0.13;
  c += vec3(spec) * raised * 0.9 * (1.0 - pressedIn) * (1.0 - p_frost * 0.7);

  // Inner glow: light caught inside the body along the raised art.
  float breathe = 0.9 + 0.1 * sin(sl_time * 0.8);
  c += p_glow.rgb * p_glow.a * raised * 0.35 * breathe;

  // Frost: matte, milky, with a fine powdery surface.
  float powder = texture(r_noise, floor(q * 3.0) / 1024.0) - 0.5;
  c = mix(c, mix(c, vec3(dot(c, vec3(0.33))) * 1.04, 0.35) + powder * 0.03, p_frost);
  // A noise floor: fine grit over the whole card, whatever its frost.
  float grit = texture(r_noise, floor(q * 2.0 + 311.0) / 1024.0) - 0.5;
  c += vec3(grit * 0.045);

  // The edge: a hairline along it, bright where it faces the light.
  float lip = exp(-inside * inside / 0.7);
  float facing = clamp(dot(outward, normalize(lightDir.xy)), 0.0, 1.0);
  c += vec3(lip * (0.1 + 0.55 * facing)) * (1.0 - p_frost * 0.4);
  return vec4(clamp(c, 0.0, 1.0), 1.0);
}

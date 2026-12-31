/* 总览大球 · Web Worker 版（OffscreenCanvas）
   把 Three + bloom + 大 shader 的编译/首帧放到 worker 线程里，主线程只做 DOM 和消息转发。
   换海整页重载时页面/菜单不再被 GLSL 编译卡住；球的样子和 shader 原样不动。 */
import * as THREE from './vendor/three/three.module.min.js'
import { EffectComposer } from './vendor/three/examples/jsm/postprocessing/EffectComposer.js'
import { RenderPass } from './vendor/three/examples/jsm/postprocessing/RenderPass.js'
import { UnrealBloomPass } from './vendor/three/examples/jsm/postprocessing/UnrealBloomPass.js'
import { OutputPass } from './vendor/three/examples/jsm/postprocessing/OutputPass.js'

const VERT = /* glsl */`
varying vec2 vUv;
void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`

const FRAG = /* glsl */`
precision highp float;
uniform vec2 uRes;
uniform float uTime;
uniform vec2 uMouse;
varying vec2 vUv;

#define PI 3.141592653589793
#define TAU 6.283185307179586

float hash11(float p){ p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
float hash21(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float hash31(vec3 p3){ p3 = fract(p3 * 0.1031); p3 += dot(p3, p3.zyx + 31.32); return fract((p3.x + p3.y) * p3.z); }

float vnoise(vec3 x){
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  float n000 = hash31(i + vec3(0,0,0));
  float n100 = hash31(i + vec3(1,0,0));
  float n010 = hash31(i + vec3(0,1,0));
  float n110 = hash31(i + vec3(1,1,0));
  float n001 = hash31(i + vec3(0,0,1));
  float n101 = hash31(i + vec3(1,0,1));
  float n011 = hash31(i + vec3(0,1,1));
  float n111 = hash31(i + vec3(1,1,1));
  return mix(mix(mix(n000,n100,f.x), mix(n010,n110,f.x), f.y),
             mix(mix(n001,n101,f.x), mix(n011,n111,f.x), f.y), f.z);
}

float fbm(vec3 p){
  float s = 0.0, a = 0.5;
  mat3 m = mat3(0.00, 0.80, 0.60, -0.80, 0.36, -0.48, -0.60, -0.48, 0.64);
  for(int i = 0; i < 5; i++){ s += a * vnoise(p); p = m * p * 2.02 + 7.1; a *= 0.5; }
  return s;
}

float ridged(vec3 p){
  float s = 0.0, a = 0.55;
  mat3 m = mat3(0.00, 0.80, 0.60, -0.80, 0.36, -0.48, -0.60, -0.48, 0.64);
  for(int i = 0; i < 4; i++){
    float n = 1.0 - abs(2.0 * vnoise(p) - 1.0);
    s += a * n * n; p = m * p * 2.07 + 3.3; a *= 0.5;
  }
  return s;
}

float stars(vec3 d, float scale, float thresh, float seed){
  vec3 p = d * scale;
  vec3 ip = floor(p);
  vec3 fp = fract(p) - 0.5;
  float h = hash31(ip + seed);
  if(h < thresh) return 0.0;
  float core = smoothstep(0.24, 0.0, length(fp));
  float tw = 0.65 + 0.35 * sin(uTime * (0.6 + h * 2.0) + h * 40.0);
  return core * tw;
}

vec3 background(vec3 rd){
  vec3 col = vec3(0.0008, 0.0010, 0.0017);
  // 深金褐色星云
  float neb = fbm(rd * 2.4 + vec3(0.0, 0.0, uTime * 0.008));
  float neb2 = fbm(rd * 5.5 + vec3(1.7, 0.0, -uTime * 0.012));
  col += vec3(0.13, 0.060, 0.016) * pow(neb, 4.0) * 0.045;
  col += vec3(0.05, 0.025, 0.009) * pow(neb2, 3.6) * 0.040;
  // 星点：金白、两层
  float s1 = stars(rd, 54.0, 0.988, 3.1);
  float s2 = stars(rd, 110.0, 0.982, 17.7);
  float s3 = stars(rd, 205.0, 0.978, 41.3);
  col += vec3(1.0, 0.86, 0.62) * (s1 * 0.95 + s2 * 0.55 + s3 * 0.26);
  // 稀疏金尘
  col += vec3(0.9, 0.55, 0.22) * s2 * 0.22;
  return col;
}

vec3 envGold(vec3 d){
  float a = atan(d.z, d.x);
  float y = d.y;
  float bands = 0.5 + 0.5 * sin(a * 2.0 + y * 3.0 + uTime * 0.03);
  float g = fbm(d * 2.2 + vec3(0.0, 0.0, uTime * 0.04));
  vec3 base = mix(vec3(0.10, 0.055, 0.020), vec3(0.72, 0.46, 0.16), pow(g, 2.0));
  base += vec3(0.9, 0.62, 0.26) * pow(max(0.0, -y + 0.2), 2.0) * 0.30;
  base *= 0.55 + 0.45 * bands;
  return base;
}

// 球体周围的金色旋涡（背景平面；只在未击中球体时叠加，不会盖住球）
vec3 swirl(vec3 ro, vec3 rd){
  float t = (-0.78 - ro.y) / rd.y;
  if(t < 0.0) return vec3(0.0);
  vec3 p = ro + rd * t;
  float r = length(p.xz);
  if(r < 0.35 || r > 4.6) return vec3(0.0);
  float a = atan(p.z, p.x);
  vec2 q = vec2(cos(a), sin(a)) * r;
  float n = fbm(vec3(q * 1.35, r * 1.9 + uTime * 0.055));
  float n2 = ridged(vec3(q * 2.7, r * 3.4 - uTime * 0.04));
  float thread = pow(max(0.0, 1.0 - abs(2.0 * n - 1.0)), 3.5);
  float thread2 = pow(max(0.0, 1.0 - abs(2.0 * n2 - 1.0)), 4.0);
  float ring = exp(-abs(r - 1.55) * 1.15) + 0.45 * exp(-abs(r - 2.15) * 1.4);
  float fall = smoothstep(0.35, 0.9, r) * smoothstep(4.6, 2.8, r);
  float dens = (thread * 0.9 + thread2 * 0.8 + 0.18) * ring * fall;
  vec3 c = mix(vec3(0.55, 0.30, 0.10), vec3(1.0, 0.78, 0.38), thread2);
  return c * dens * 0.20;
}

vec3 shadeSphere(vec3 ro, vec3 rd, float t){
  vec3 hit = ro + rd * t;
  vec3 n = normalize(hit);
  vec3 v = -rd;
  float ndv = max(dot(n, v), 0.0);

  // 深蓝黑玻璃球体
  vec3 col = vec3(0.0016, 0.0022, 0.0036);
  float low = smoothstep(0.10, -0.95, n.y);
  col += vec3(0.12, 0.044, 0.008) * low * low * 0.20;

  vec3 rr = normalize(refract(rd, n, 1.0 / 1.58));
  vec3 acc = vec3(0.0);
  float depthW = 1.0;
  vec3 p = hit + rr * 0.05;
  for(int i = 0; i < 22; i++){
    p += rr * 0.075;
    float ang = 1.6 * p.y + uTime * 0.05;
    mat2 rot = mat2(cos(ang), -sin(ang), sin(ang), cos(ang));
    vec2 sw = rot * p.xz;
    // 低频长丝 + 中频分叉 + 高频细毛
    vec3 q = vec3(sw.x, p.y, sw.y) * 2.85 + vec3(0.0, uTime * 0.052, 0.0);
    float w = fbm(q + vec3(sin(uTime * 0.07 + float(i) * 0.27) * 0.38, 0.0, 0.0));
    float w2 = fbm(q * 2.2 + vec3(1.7, -uTime * 0.07, 2.3));
    float w3 = vnoise(q * 7.2 + vec3(0.0, uTime * 0.11, 4.0));
    float v1 = 1.0 - smoothstep(0.0, 0.013, abs(w - 0.512));
    float v2 = 1.0 - smoothstep(0.0, 0.0085, abs(w2 - 0.485));
    float v3 = 1.0 - smoothstep(0.0, 0.040, abs(w3 - 0.50));
    float thread = pow(v1, 2.6) * 1.0 + pow(v2, 3.4) * 0.86 + pow(v3, 2.0) * 0.20;
    // 粗金丝带：低频长弧，给参考图里那种“长而亮”的主脉
    float w0 = fbm(q * 0.52 + vec3(0.0, uTime * 0.03, 0.0));
    float rib = pow(max(0.0, 1.0 - abs(w0 - 0.50) * 18.0), 2.4);
    float ribGlow = pow(max(0.0, 1.0 - abs(w0 - 0.50) * 5.0), 3.0);
    // 金丝成束：下半部、左前、带旋臂；顶部留黑
    float arm = 0.50 + 0.50 * sin(p.y * 3.1 + atan(p.z, p.x) * 1.7 + uTime * 0.12);
    float mass = smoothstep(0.64, -0.34, p.y) * (0.34 + 0.66 * smoothstep(-0.92, 0.28, p.x)) * arm;
    // 球内金尘/小星：三档
    vec3 gp = p * 44.0;
    float s1 = step(0.992, hash31(floor(gp) + floor(uTime * 3.0))) * smoothstep(0.34, 0.0, length(fract(gp) - 0.5));
    vec3 gp2 = p * 93.0;
    float s2 = step(0.990, hash31(floor(gp2) + 7.0)) * smoothstep(0.30, 0.0, length(fract(gp2) - 0.5));
    vec3 gp3 = p * 180.0;
    float s3 = step(0.988, hash31(floor(gp3) + 11.0)) * smoothstep(0.26, 0.0, length(fract(gp3) - 0.5));
    float dens = thread * mass;
    vec3 gc = mix(vec3(1.0, 0.50, 0.14), vec3(1.0, 0.93, 0.68), clamp(v1 * 0.50 + v2 * 0.50, 0.0, 1.0));
    acc += gc * dens * depthW * 0.42;
    acc += vec3(1.0, 0.60, 0.20) * rib * mass * depthW * 0.13;
    acc += vec3(1.0, 0.68, 0.28) * ribGlow * mass * depthW * 0.028;
    acc += vec3(1.0, 0.86, 0.60) * (s1 * 0.40 + s2 * 0.30 + s3 * 0.22) * depthW;
    depthW *= 0.962;
  }
  col += acc * (0.42 + 0.58 * ndv);

  col += background(normalize(refract(rd, n, 1.0 / 1.55))) * 0.045;

  vec3 refl = reflect(rd, n);
  col += envGold(refl) * (0.03 + 0.97 * pow(1.0 - ndv, 5.0)) * 0.10;

  // 顶部大白罩：像参考图那块奶白弧顶
  float topMask = smoothstep(0.58, 0.97, n.y) * smoothstep(-0.92, 0.10, n.x);
  float topNoise = 0.70 + 0.30 * fbm(hit * 3.0 + vec3(0.0, uTime * 0.02, 0.0));
  vec3 L = normalize(vec3(-0.34, 0.90, 0.40));
  vec3 H = normalize(L + v);
  float sharp = pow(max(dot(n, H), 0.0), 260.0);
  col += vec3(1.0, 0.98, 0.93) * topMask * topNoise * 0.74;
  col += vec3(1.0, 0.97, 0.90) * sharp * 1.05;

  // 底部熔金池 + 细金流
  float under = smoothstep(-0.18, -0.96, n.y);
  float lf = fbm(hit * 9.0 + vec3(uTime * 0.04, 0.0, 0.0));
  float lr = pow(max(0.0, 1.0 - abs(2.0 * lf - 1.0)), 3.0);
  float lw = fbm(hit * 4.0 + vec3(0.0, -uTime * 0.05, 0.0));
  col += vec3(1.0, 0.54, 0.15) * under * (0.06 + 0.22 * lr + 0.14 * lw);
  col += (hash21(vUv * uRes + uTime) - 0.5) * 0.006;
  return col;
}

// 一条轨道环：平面圆环 + 光晕 + 断续弧段 + 轨道金珠；orbT>0 时被球遮挡
vec3 orbitRing(vec3 ro, vec3 rd, vec3 n, float R, float w, float glow, float orbT, float seg, float phase, float speed, float bright){
  float dn = dot(rd, n);
  if(abs(dn) < 0.0002) return vec3(0.0);
  float t = -dot(ro, n) / dn;
  if(t <= 0.0) return vec3(0.0);
  if(orbT > 0.0 && t > orbT + 0.012) return vec3(0.0);
  vec3 p = ro + rd * t;
  float r = length(p);
  if(r < R - glow * 5.0 || r > R + glow * 5.0) return vec3(0.0);
  vec3 u = normalize(cross(n, abs(n.y) < 0.92 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
  vec3 v = cross(n, u);
  float a = atan(dot(p, v), dot(p, u));
  // 亮弧 + 暗段：让环有“断”的感觉，不是死板圆规
  float arcPulse = 0.32 + 0.68 * pow(max(0.0, sin(a * seg + phase + uTime * speed) * 0.5 + 0.5), 2.4);
  float core = smoothstep(R - w, R, r) * (1.0 - smoothstep(R, R + w, r));
  float halo = exp(-abs(r - R) / glow) * 0.38;
  float beads = pow(max(0.0, 1.0 - abs(sin(a * seg * 2.0 + phase * 1.7 + uTime * speed * 1.8))), 44.0);
  vec3 cold = mix(vec3(1.0, 0.44, 0.10), vec3(1.0, 0.78, 0.38), clamp(core + beads * 0.7, 0.0, 1.0));
  vec3 c = cold * (core * 0.78 + halo * 0.46) * arcPulse;
  c += vec3(1.0, 0.88, 0.62) * beads * (core * 1.25 + halo * 0.55) * 1.25;
  return c * bright;
}

// 土星式星云环：宽盘、环缝、细环纹、颗粒金尘、星云晕；不是一条细线
vec3 saturnRings(vec3 ro, vec3 rd, vec3 n, float orbT, float R0, float R1, float bright){
  float dn = dot(rd, n);
  if(abs(dn) < 0.0002) return vec3(0.0);
  float t = -dot(ro, n) / dn;
  if(t <= 0.0) return vec3(0.0);
  if(orbT > 0.0 && t > orbT + 0.012) return vec3(0.0);
  // 环保留；只把“地平线/远处”那圈淡掉，别在画面中间切出硬横线
  float grazing = smoothstep(0.025, 0.24, abs(dn));
  float depthFade = smoothstep(17.0, 5.0, t);
  vec3 p = ro + rd * t;
  float r = length(p);
  if(r < R0 - 0.3 || r > R1 + 0.5) return vec3(0.0);
  vec3 u = normalize(cross(n, abs(n.y) < 0.92 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
  vec3 v = cross(n, u);
  float a = atan(dot(p, v), dot(p, u));
  float rn = clamp((r - R0) / (R1 - R0), 0.0, 1.0);
  float inner = smoothstep(R0 - 0.06, R0 + 0.22, r);
  float outer = smoothstep(R1 - 0.05, R1 - 1.00, r);
  // 旋臂：不是同心唱片纹，是卷起来的金色星云
  float spiral = a * 2.0 + log(r + 0.35) * 2.6 - uTime * 0.10;
  float angN = fbm(vec3(cos(a) * 2.3, sin(a) * 2.3, r * 3.6 + uTime * 0.03));
  float w1 = fbm(vec3(cos(spiral) * 1.55, sin(spiral) * 1.55, r * 2.4 + uTime * 0.045));
  float w2 = fbm(vec3(cos(spiral) * 4.2, sin(spiral) * 4.2, r * 6.4 - uTime * 0.075) + vec3(1.7, 0.0, 0.0));
  float w3 = fbm(vec3(cos(spiral) * 10.0, sin(spiral) * 10.0, r * 15.0 + uTime * 0.06));
  float ridge1 = pow(max(0.0, 1.0 - abs(2.0 * w1 - 1.0)), 2.7);
  float ridge2 = pow(max(0.0, 1.0 - abs(2.0 * w2 - 1.0)), 3.2);
  float fine = pow(max(0.0, 1.0 - abs(2.0 * w3 - 1.0)), 3.0);
  // 暗带/亮带：让盘里有空隙，不是一整块
  float lanes = 0.55 + 0.45 * sin(a * 2.0 - uTime * 0.05 + rn * 4.0 + angN * 3.0);
  float cloud = pow(max(0.0, w1 * 0.68 + w2 * 0.32), 2.0);
  float dens = inner * outer * lanes * (ridge1 * 0.94 + ridge2 * 0.66 + fine * 0.34 + cloud * 0.10);
  float side = 0.68 + 0.32 * sin(a + 0.65 + uTime * 0.04);
  float innerGlow = 0.55 + 0.75 * pow(1.0 - rn, 1.7);
  vec3 cold = mix(vec3(1.0, 0.70, 0.34), vec3(0.42, 0.18, 0.050), smoothstep(0.02, 0.95, rn));
  cold = mix(cold, vec3(1.0, 0.48, 0.13), 0.45 * angN);
  vec3 col = cold * dens * side * innerGlow * 1.18;
  col += vec3(0.95, 0.45, 0.13) * cloud * inner * outer * 0.07;
  // 星云尘：两层细颗粒
  vec2 g = vec2(a * 78.0, r * 66.0);
  vec2 gi = floor(g), gf = fract(g) - 0.5;
  float sp1 = step(0.972, hash21(gi + 5.0)) * smoothstep(0.34, 0.0, length(gf));
  vec2 g2 = vec2(a * 170.0, r * 140.0);
  vec2 gi2 = floor(g2), gf2 = fract(g2) - 0.5;
  float sp2 = step(0.962, hash21(gi2 + 9.0)) * smoothstep(0.28, 0.0, length(gf2));
  col += vec3(1.0, 0.86, 0.58) * (sp1 * 1.0 + sp2 * 0.55) * (0.35 + dens * 1.2);
  return col * bright * grazing * depthFade;
}

void main(){
  vec2 uv = (gl_FragCoord.xy / uRes) * 2.0 - 1.0;
  uv.x *= uRes.x / uRes.y;
  uv.x -= 0.34; // 主体右移，给左侧标题/数字留位
  uv.y -= 0.05; // 主体略上移
  vec2 m = (uMouse - 0.5) * 2.0;
  vec3 ro = vec3(0.0, 0.02, 3.46);
  ro.x += m.x * 0.16; ro.y += -m.y * 0.12;
  // 极慢呼吸镜头：不抢戏，但画面是活的
  ro.z += 0.09 * sin(uTime * 0.11);
  ro.x += 0.045 * sin(uTime * 0.07 + 1.3);
  vec3 ta = vec3(0.0, 0.03, 0.0);
  vec3 ww = normalize(ta - ro);
  vec3 uu = normalize(cross(ww, vec3(0.0, 1.0, 0.0)));
  vec3 vv = cross(uu, ww);
  vec3 rd = normalize(uv.x * uu + uv.y * vv + 1.60 * ww);

  // 球：解析求交（比步进更锐）
  vec3 oc = ro;
  float b = dot(oc, rd);
  float c = dot(oc, oc) - 1.22 * 1.22;
  float h = b * b - c;
  vec3 col;
  if(h > 0.0){
    float t = -b - sqrt(h);
    if(t > 0.0){
      vec3 bg = background(rd);
      // 球边 1px 抗锯齿
      float edge = smoothstep(0.0, 0.0009, h);
      vec3 orb = shadeSphere(ro, rd, t);
      col = mix(bg, orb, edge);
    } else {
      col = background(rd);
    }
  } else {
    col = background(rd);
  }

  // 土星式星云环：主盘 + 外圈薄尘盘；原来的环，原样放回
  float tOrb = (h > 0.0) ? (-b - sqrt(h)) : -1.0;
  if(tOrb <= 0.0) tOrb = -1.0;
  vec3 rings = vec3(0.0);
  float ry = uTime * 0.020;
  mat3 R1 = mat3(cos(ry), 0.0, -sin(ry), 0.0, 1.0, 0.0, sin(ry), 0.0, cos(ry));
  // 主环盘：宽、斜，前缘压过球底
  rings += saturnRings(ro, rd, normalize(vec3(0.09, 1.0, 0.15)), tOrb, 1.36, 3.15, 0.52);
  // 外层薄尘环：更大、更淡、换倾角，造尺度
  rings += saturnRings(ro, rd, normalize(R1 * vec3(0.24, 1.0, 0.24)), tOrb, 2.15, 4.35, 0.22);
  col += rings;

  // 前景金尘：小而密，拉开纵深
  {
    vec2 buv = uv * vec2(8.5, 5.2) + vec2(uTime * 0.020, -uTime * 0.014);
    vec2 ci = floor(buv), cf = fract(buv) - 0.5;
    float bh = hash21(ci + 7.0);
    float d1 = step(0.90, bh) * smoothstep(0.22, 0.0, length(cf)) * (0.35 + 0.65 * bh);
    vec2 buv2 = uv * vec2(17.0, 10.4) - vec2(uTime * 0.028, uTime * 0.020);
    vec2 ci2 = floor(buv2), cf2 = fract(buv2) - 0.5;
    float bh2 = hash21(ci2 + 19.0);
    float d2 = step(0.93, bh2) * smoothstep(0.23, 0.0, length(cf2)) * (0.3 + 0.7 * bh2);
    col += vec3(1.0, 0.68, 0.30) * (d1 * 0.022 + d2 * 0.048);
  }

  // 顶部/侧向的金色光束（很淡，给“压下来”的感觉）
  {
    float a = atan(uv.y - 0.10, uv.x * 0.85);
    float r = length(uv * vec2(0.85, 1.0));
    float rays = pow(max(0.0, sin(a * 9.0 + uTime * 0.06) * 0.5 + 0.5), 7.0);
    float shaft = exp(-abs(r - 0.72) * 2.6);
    col += vec3(1.0, 0.64, 0.26) * rays * shaft * 0.020;
  }

  // 球外光晕（背景上，让金核融进暗场）
  float halo = 0.0;
  if(h <= 0.0){
    vec3 q = ro + rd * (-b);
    float d = length(q);
    float dd = max(0.0, d - 1.22);
    halo = exp(-dd * 2.6) * 0.026 + exp(-dd * 17.0) * 0.075;
  }
  col += vec3(1.0, 0.66, 0.30) * halo;
  // 球底后方的一团暖金雾（替代整块“地面”，只留氛围）
  float warm = exp(-pow((uv.y + 0.62) * 2.4, 2.0) - pow(uv.x * 0.72, 2.0));
  col += vec3(0.75, 0.42, 0.14) * warm * 0.010;

  // 球底金涡：只在球外画，绕球底卷；不是地面，是流金
  if(h <= 0.0){
    vec2 vp = uv - vec2(0.0, -0.52); vp.x *= 0.60;
    float vr = length(vp);
    float va = atan(vp.y, vp.x);
    float sw1 = fbm(vec3(cos(va) * 2.2, sin(va) * 2.2, vr * 4.6 - uTime * 0.075));
    float sw2 = fbm(vec3(cos(va) * 4.8, sin(va) * 4.8, vr * 9.2 - uTime * 0.11) + vec3(1.7, 0.0, 0.0));
    float r1 = pow(max(0.0, 1.0 - abs(2.0 * sw1 - 1.0)), 2.8);
    float r2 = pow(max(0.0, 1.0 - abs(2.0 * sw2 - 1.0)), 3.6);
    float band = exp(-pow((vr - 0.56) * 4.2, 2.0)) + 0.42 * exp(-pow((vr - 0.83) * 5.2, 2.0));
    vec3 swc = mix(vec3(1.0, 0.38, 0.06), vec3(1.0, 0.70, 0.24), clamp(r2 * 1.2, 0.0, 1.0));
    float lowMask = smoothstep(0.28, -0.62, uv.y);
    col += swc * (r1 * 0.62 + r2 * 0.42) * band * 0.065 * lowMask * smoothstep(0.0, 0.22, vr);
    col += vec3(1.0, 0.52, 0.18) * exp(-vr * 3.4) * 0.014 * lowMask;
  }

  // 轻微暗角与颗粒
  float vig = smoothstep(1.55, 0.25, length(uv * vec2(0.82, 1.0)));
  col *= 0.62 + 0.38 * vig;
  // 横向镜头光斑已撤：它就是横贯全屏的那条亮线
  col += (hash21(gl_FragCoord.xy + uTime * 13.0) - 0.5) * 0.008;
  gl_FragColor = vec4(max(col, 0.0), 1.0);
}
`


let renderer = null, composer = null, uniforms = null, scene = null, camera = null
let active = true, CAPTURE = false, FIXED_T = null, FIXED_DPR = null
let W = 1920, H = 820, baseDpr = 1.5, dpr = 1.5
let start = 0, frames = 0, fpsT = 0, lastFps = 0, lowStreak = 0, ready = false, initT = 0
let mx = 0.5, my = 0.5
const raf = (cb) => (typeof self.requestAnimationFrame === 'function' ? self.requestAnimationFrame(cb) : setTimeout(() => cb(performance.now()), 16))

async function init(m){
  try {
    initT = performance.now()
    CAPTURE = !!m.capture; FIXED_T = m.fixedT == null ? null : Number(m.fixedT); FIXED_DPR = m.fixedDpr == null ? null : Number(m.fixedDpr)
    W = m.w; H = m.h; baseDpr = m.dpr; dpr = baseDpr
    renderer = new THREE.WebGLRenderer({ canvas: m.canvas, antialias: false, alpha: false, powerPreference: 'high-performance', preserveDrawingBuffer: CAPTURE })
    renderer.setClearColor(0x04060a, 1)
    renderer.outputColorSpace = THREE.SRGBColorSpace
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 0.62
    scene = new THREE.Scene()
    camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
    if (W >= 2400) dpr = Math.min(dpr, 1.25)
    renderer.setPixelRatio(dpr)
    renderer.setSize(W, H, false)

    uniforms = {
      uRes: { value: new THREE.Vector2(1, 1) },
      uTime: { value: FIXED_T ?? 0 },
      uMouse: { value: new THREE.Vector2(0.5, 0.5) },
    }
    const mat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, uniforms, depthTest: false, depthWrite: false })
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat)
    quad.frustumCulled = false
    scene.add(quad)

    composer = new EffectComposer(renderer)
    composer.setPixelRatio(dpr)
    composer.setSize(W, H)
    composer.addPass(new RenderPass(scene, camera))
    const bloom = new UnrealBloomPass(new THREE.Vector2(W, H), 0.27, 0.52, 0.90)
    composer.addPass(bloom)
    composer.addPass(new OutputPass())
    resize(W, H, dpr)

    start = performance.now(); fpsT = start
    raf(frame)
  } catch (e) {
    self.postMessage({ type: 'error', message: String((e && (e.stack || e.message)) || e) })
  }
}

function resize(w, h, ndpr){
  W = Math.max(w || W, 360); H = Math.max(h || H, 420); dpr = ndpr || dpr
  renderer.setPixelRatio(dpr); renderer.setSize(W, H, false)
  composer.setPixelRatio(dpr); composer.setSize(W, H)
  uniforms.uRes.value.set(W * dpr, H * dpr)
}

function frame(now){
  raf(frame)
  if (!renderer || !active) return
  const t = (now - start) / 1000
  uniforms.uMouse.value.x += (mx - uniforms.uMouse.value.x) * 0.045
  uniforms.uMouse.value.y += (my - uniforms.uMouse.value.y) * 0.045
  uniforms.uTime.value = FIXED_T ?? t
  composer.render()
  if (!ready) { ready = true; self.postMessage({ type: 'ready', ms: Math.round(performance.now() - initT) }) }
  frames++
  if (now - fpsT > 1000) {
    lastFps = Math.round(frames * 1000 / (now - fpsT)); frames = 0; fpsT = now
    if (!CAPTURE && !FIXED_DPR && (now - start) > 6500 && lastFps > 0) {
      lowStreak = lastFps < 38 ? lowStreak + 1 : 0
      if (lowStreak >= 3 && dpr > 1.0) { dpr = Math.max(1.0, dpr - 0.25); resize(W, H, dpr); lowStreak = 0 }
    }
    self.postMessage({ type: 'fps', fps: lastFps, dpr })
  }
}

self.onmessage = (ev) => {
  const m = ev.data || {}
  if (m.type === 'init') init(m)
  else if (m.type === 'resize') { if (renderer) resize(m.w, m.h, m.dpr) }
  else if (m.type === 'pointer') { mx = Math.min(1, Math.max(0, Number(m.mx) || 0.5)); my = Math.min(1, Math.max(0, Number(m.my) || 0.5)) }
  else if (m.type === 'active') { active = !!m.on }
}

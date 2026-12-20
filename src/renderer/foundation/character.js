// Albireo のキャラクター。WebGL2 の自作のシェーダー。
// 粒の球（被写界深度のボケ。Blurry から）＋ SDF の顔（溶けて混ざる・レンズのにじみ。SDFLensBlur から）。
// 使い方：
//   const ch = createCharacter(canvas, { state: "on" });
//   ch.setState("speaking"); ch.setLevel(0.6) /* 再生中の音量 0〜1 */; ch.setMic(0.3) /* マイクの音量 */;
//   ch.setLook(x, y) /* -1〜1。見る向き。clearLook() か setLook(null, null) で既定の向きへ戻す */; ch.destroy();
//   ch.setTone("highlight") /* 話す調子：normal / highlight（重要な結論）/ alert（注意・警告）/ await（返事待ち） */;
//   ch.setCountdown(0.4) /* 人が話し終えてからの区切り待ち 0〜1。null か -1 で消す */;
// 状態：on / off / listening / thinking / speaking / operating / muted
// 色は tokens.css の --art-* を読む。
// file:// で開けるよう、モジュールにせず window.Albireo に載せる。先に motion の UMD（window.Motion）を読むこと。
(function () {
const { animate } = window.Motion;

const STATES = ["on", "off", "listening", "thinking", "speaking", "operating", "muted"];

const BASE = {
  scale: 1, collapse: 0, ripple: 0, hue: 0, glow: 1, wire: 0, beam: 0, dim: 0,
  ringTilt: .28, ringLevel: .5, rot: .16, swirl: 0, orbit: .5, comp: .7,
  eyeW: .075, eyeH: .12, eyeCurve: 0, eyeVis: 1,
  mouthW: .15, mouthCurve: 1.6, mouthOpen: 0, mouthVis: 1,
  goo: 0, scan: .35, think: 0, listen: 0, speak: 0, op: 0, lookX: 0, lookY: 0,
  headTilt: 0, eyeSlant: 0, await: 0, alert: 0, highlight: 0,
};
// 話す調子（非言語表現。setTone）。状態の見た目（LOOK）の上に重ねる。off の間は重ねない。
//   highlight：重要な結論。球と輪が白金に光り、外に光輪と 4 光芒のきらめき（入ったときに 1 回だけ弾む：triggerBurst）
//   alert：注意・警告。--art-danger の赤へ寄せ、困り眉の目（eyeSlant < 0 で内側が上がる「／ ＼」。正だと怒り目になる）。
//          入ったときに 1 回だけ身震いする（triggerShiver）
//   await：AI が確認・質問で終えて、人の返事を待つ。首をかしげ、内の輪と伴星がサファイアで呼吸し、正面を見る
const TONES = {
  normal:    {},
  highlight: { highlight: 1, glow: 1.12 },
  alert:     { alert: 1, eyeSlant: -.36, eyeW: .095, eyeH: .06, eyeCurve: 0, mouthCurve: -.55, mouthW: .12 },
  await:     { await: 1, headTilt: .17, lookX: 0, lookY: 0, eyeH: .13, mouthCurve: 1.2 },
};
// setLook で向きを変えてよい状態（考える・聞くは自分の向きを持つので変えない。off は眠っている）
const LOOK_FREE = new Set(["operating", "speaking", "on", "muted"]);
const LOOK = {
  on:        {},
  off:       { scale: .92, collapse: 1, glow: .62, dim: .85, ringTilt: .16, ringLevel: .12, rot: .035, orbit: .06, comp: .08,
               eyeW: .09, eyeH: .014, eyeCurve: 5, mouthVis: 0, goo: .05, scan: .12 },
  listening: { scale: 1.05, ripple: 1, hue: .9, ringLevel: .85, rot: .2, comp: .95, ringTilt: .34,
               eyeW: .085, eyeH: .145, mouthCurve: .7, mouthW: .12, listen: 1, lookY: .06 },
  thinking:  { scale: .98, swirl: .9, rot: .08, think: 1, orbit: 1.7, comp: 2.3, ringTilt: .52, ringLevel: .85,
               eyeW: .085, eyeH: .06, eyeCurve: -3, mouthCurve: 0, mouthW: .08, lookX: -.24, lookY: .3 },
  speaking:  { scale: 1.02, speak: 1, glow: 1.08, ringLevel: .7, mouthCurve: 1.1 },
  operating: { scale: .9, wire: 1, beam: 1, op: 1, rot: .26, scan: .6, ringTilt: .22, ringLevel: .6,
               eyeW: .1, eyeH: .042, mouthCurve: .5, mouthW: .1, lookX: .55, lookY: -.25 },
  muted:     { ringTilt: 0, ringLevel: .22, comp: .2, eyeW: .085, eyeH: .036, eyeCurve: 2.5, mouthCurve: .9, mouthW: .11, scan: .3 },
};

const IDLE_STATES = new Set(["on", "muted"]);
const BUSY_STATES = new Set(["thinking", "operating", "speaking"]);
const BLINK_STATES = new Set(["on", "speaking", "listening", "muted"]);
// 待機中のひととき（承認済み 2026-12-19。docs/ui-rules.md）。間隔は秒で、乱数でばらつかせる
const IDLE = {
  gazeGap: [12, 25], gazeHold: [2, 4], gazeX: .32, gazeY: .22,
  yawnGap: [35, 80], yawnDur: 2.1,
  meteorGap: [45, 120], meteorDur: .9, meteorN: 14,
  calmPeriod: 14, calmFloor: .2,
  startleDur: .45, burstDur: .65,
  retry: 2, lowFps: 30, blinkGap: [2.4, 5.6],
};
const IDLE_FRAME_MS = 1000 / IDLE.lowFps;
const rand = (a, b) => a + Math.random() * (b - a);
const smooth = (t, a, b) => { const x = Math.max(0, Math.min(1, (t - a) / (b - a))); return x * x * (3 - 2 * x); };
/** あくびの時間（秒）：口の開きと目の細り */
function yawnEnv(t) {
  return { open: smooth(t, .2, .8) * (1 - smooth(t, 1.25, 2.0)), squint: smooth(t, 0, .35) * (1 - smooth(t, 1.35, 2.1)) };
}
/** 作業終わりの「はっ」：目を見開く・小さく跳ねる・口を少し開ける */
function startleEnv(t) {
  return {
    wide: smooth(t, 0, .06) * (1 - smooth(t, .1, .4)),
    pop: smooth(t, 0, .08) * (1 - smooth(t, .1, .36)),
    mouth: smooth(t, 0, .05) * (1 - smooth(t, .08, .3)),
  };
}

const VS_POINTS = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec4 aSeed;
layout(location=2) in float aType;
uniform float uBreath, uTime, uScale, uCollapse, uRipple, uMic, uLevel, uHue, uGlow, uWire, uBeam, uDim;
uniform float uRingTilt, uRingLevel, uPx, uPhRot, uPhSwirl, uPhOrbit, uPhComp, uEdgeFade;
uniform float uMeteorP, uBurstP;
uniform float uHeadTilt, uAwait, uBurst, uAlert, uHighlight, uShake;
uniform vec2 uMeteorA, uMeteorB, uBurstDir, uLook;
uniform vec3 uTopaz, uSapph, uWhite, uOff, uDanger;
out vec4 vCol;
out float vBlur;
out float vFade;
const float PI = 3.14159265;
mat3 rotY(float a){ float c=cos(a), s=sin(a); return mat3(c,0.,-s, 0.,1.,0., s,0.,c); }
mat3 rotX(float a){ float c=cos(a), s=sin(a); return mat3(1.,0.,0., 0.,c,s, 0.,-s,c); }
mat3 rotZ(float a){ float c=cos(a), s=sin(a); return mat3(c,s,0., -s,c,0., 0.,0.,1.); }
void main(){
  float t = uTime;
  vec3 p = vec3(0.);
  vec3 col = uTopaz;
  float alpha = 1.;
  float baseSize = 1.5;
  if (aType < .5) {
    vec3 d = aPos;
    float lat = asin(clamp(d.y, -1., 1.));
    float lon = atan(d.z, d.x);
    float band = sin(lat * 5.0) > 0. ? 1. : -1.;
    lon += uPhRot + uPhSwirl * band;
    float latq = floor(lat / (PI / 14.) + .5) * (PI / 14.);
    float la = mix(lat, latq, uWire);
    d = vec3(cos(la) * cos(lon), sin(la), cos(la) * sin(lon));
    d = rotX(.3) * d;
    float ang = acos(clamp(d.z, -1., 1.));
    float r = uBreath;
    r += uRipple * (.25 + uMic) * .075 * sin(ang * 10. - t * 7.) * smoothstep(1.7, 0., ang);
    r += uLevel * .1 * (.55 + .45 * sin(aSeed.x * 40. + t * 18.)) * smoothstep(-.4, 1., d.z);
    r = mix(r, .36 + .05 * aSeed.y, uCollapse);
    p = d * r;
    float isBeam = step(aSeed.z, .16) * uBeam;
    if (isBeam > .001) {
      vec3 dir = normalize(vec3(uLook * 1.6, .9));
      float s = fract(t * .32 + aSeed.w * 7.);
      vec3 target = dir * 3.3 + (aSeed.xyw - .5) * .4 * s;
      p = mix(p, target, isBeam * s * s);
      alpha *= mix(1., 1. - s, isBeam);
    }
    col = mix(uTopaz, uWhite, (.3 + uHighlight * .48) * smoothstep(.1, 1., d.z));
    col = mix(col, uSapph, uHue * smoothstep(-.3, .9, d.z));
    col = mix(col, uDanger, uAlert * .88);
    alpha *= .5 + .5 * smoothstep(-1., .6, d.z);
    baseSize = 1.0 + aSeed.y * .7;
  } else if (aType < 1.5) {
    float which = aPos.y;
    float a0 = aPos.x + (which > .5 ? -uPhOrbit * .6 : uPhOrbit);
    float rad = which > .5 ? 1.5 : 1.25;
    rad *= 1. + uHighlight * .08;
    rad = mix(rad, .62, uCollapse);
    vec3 q = vec3(cos(a0) * rad, 0., sin(a0) * rad);
    q = rotZ((which > .5 ? -.38 : .26) + uHeadTilt * .55) * (rotX(uRingTilt + (which > .5 ? .1 : 0.)) * q);
    p = q;
    float arc = .5 + .5 * sin(aPos.x * 3. + uPhOrbit * 1.7 + which * 2.);
    float awPulse = (which < .5 ? 1. : .35) * uAwait * (.55 + .45 * sin(t * 2.6));
    alpha *= mix(.2, 1., arc * arc) * (.45 + uRingLevel * .9 + awPulse * .65 + uHighlight * .5 + uAlert * .35) * (1. + uLevel * .8);
    col = mix(uTopaz, uWhite, .4 + uHighlight * .45);
    col = mix(col, uSapph, clamp(uHue * .85 + (which < .5 ? uAwait * .92 : uAwait * .35), 0., 1.));
    col = mix(col, uDanger, uAlert * .92);
    baseSize = .85 + aSeed.y * .5;
  } else if (aType < 2.5) {
    // 1.6: 左右の端まで窓の余白に収まる軌道半径（1.85 だと聞き取り中や大サイズで窓の端に切れる）
    float rad = mix(1.6, .5, uCollapse);
    vec3 c = vec3(cos(uPhComp) * rad, 0., sin(uPhComp) * rad);
    c = rotZ(.26 + uHeadTilt * .5) * (rotX(uRingTilt + .05) * c);
    float compScale = 1. + uAwait * .42 * (.5 + .5 * sin(t * 2.6));
    p = c + aPos * (.11 + .04 * sin(t * 2. + aSeed.x * 6.)) * mix(1., .4, uCollapse) * compScale;
    col = mix(uSapph, uWhite, .35 * aSeed.z);
    col = mix(col, uDanger, uAlert * .85);
    baseSize = (1.1 + aSeed.y * .8) * (1. + uAwait * .28);
    alpha *= .95 + uAwait * .25;
  } else if (aType < 3.5 && uBurst > .001 && aSeed.w < .22) {
    // 重要な結論の弾み：背景の粒の一部が、星の縁から外へ散って消える（1 回きり。uBurst は 0→1 の進み）
    float angB = aSeed.x * 6.2831853;
    vec3 dirB = normalize(vec3(cos(angB), sin(angB), (aSeed.y - .5) * .6));
    float easeB = 1. - pow(1. - clamp(uBurst, 0., 1.), 2.2);
    p = dirB * (.95 + easeB * (.65 + aSeed.z * .38));
    p.z = 1.05;
    col = mix(uWhite, uTopaz, .25);
    alpha = sin(clamp(uBurst, 0., 1.) * PI) * 1.8;
    baseSize = 4.8 + aSeed.z * 2.6;
  } else if (aType < 3.5) {
    vec3 q = aPos;
    q.x += sin(t * .07 + aSeed.x * 6.28) * .25;
    q.y += cos(t * .05 + aSeed.y * 6.28) * .25;
    q = rotY(uPhRot * .15) * q;
    p = q;
    col = aSeed.z > .72 ? uSapph : uTopaz;
    alpha *= .34 * (1. - uCollapse * .7);
    baseSize = 1.4;
  } else if (aType < 4.5) {
    // 流星：一粒の頭と細い尾。uMeteorP が 0〜1 の間だけ見える
    float vis = step(0., uMeteorP) * (1. - step(1., uMeteorP));
    vec2 dir = normalize(uMeteorB - uMeteorA);
    vec2 head = mix(uMeteorA, uMeteorB, uMeteorP);
    vec2 mp = head - dir * aPos.x * .22;
    p = vec3(mp / .53, .8);
    float life = smoothstep(0., .12, uMeteorP) * (1. - smoothstep(.7, 1., uMeteorP));
    alpha = vis * life * (1. - aPos.x) * (1. - aPos.x);
    col = mix(uWhite, uTopaz, .25 + aPos.x * .6);
    baseSize = mix(3.2, 1.2, aPos.x);
  } else {
    // 作業終わりの星が一粒はじける（uBurstP が 0〜1 の間だけ）
    float vis = step(0., uBurstP) * (1. - step(1., uBurstP));
    float e = 1. - (1. - uBurstP) * (1. - uBurstP);
    p = vec3(uBurstDir * (1.05 + .8 * e), 1.0);
    float life = 1. - smoothstep(.2, 1., uBurstP);
    alpha = vis * life;
    col = mix(uWhite, uTopaz, .3);
    baseSize = 2.4 + 1.0 * (1. - uBurstP);
  }
  p *= uScale;
  // 周回する輪と惑星は、星の球の後ろに回ったら隠す（カメラは z=4.2、球は原点で半径 R）。
  // 球の縁では滑らかに消し、手前を通るときは隠さない。
  if (aType > .5 && aType < 2.5) {
    vec3 cam = vec3(0., 0., 4.2);
    vec3 toP = p - cam;
    float tP = length(toP);
    vec3 rd = toP / max(tP, .0001);
    float tc = dot(-cam, rd);
    float d = length(cam + rd * tc);
    float R = uScale * mix(uBreath, .38, uCollapse);
    float sil = 1. - smoothstep(R - .04, R + .04, d);
    float entry = tc - sqrt(max(R * R - d * d, 0.));
    float behind = smoothstep(entry - .08, entry + .08, tP);
    alpha *= 1. - sil * behind;
  }
  float zc = 4.2 - p.z;
  float persp = 1.8 / max(zc, .4);
  gl_Position = vec4(p.xy * persp + vec2(uShake, 0.), 0., 1.);
  // 背景の粒だけ、画面の外側でぼかして消す（消す距離はフラグメント側で画面の位置から測る。
  // 粒は大きくぼけるので、点の中心ではなく 1 画素ごとに消さないと縁まで薄く残る）
  vFade = (aType > 2.5 && aType < 3.5) ? uEdgeFade : 0.;
  float coc = abs(zc - 3.25) * 5.5;
  float sharp = baseSize * (4.2 / max(zc, .4)) * 1.4;
  float size = (sharp + coc) * uPx;
  gl_PointSize = clamp(size, 1., 110.);
  vBlur = clamp(coc / (sharp + coc), 0., 1.);
  float energy = (sharp * sharp) / ((sharp + coc) * (sharp + coc));
  alpha *= mix(1., energy, .82);
  alpha *= uGlow;
  col = mix(col, uOff, uDim);
  alpha *= 1. - uDim * .5;
  vCol = vec4(col * alpha, alpha);
}`;

const FS_POINTS = `#version 300 es
precision highp float;
in vec4 vCol;
in float vBlur;
in float vFade;
uniform vec2 uRes;
out vec4 o;
float sdHex(vec2 p, float r){
  const vec3 k = vec3(-0.866025404, 0.5, 0.577350269);
  p = abs(p);
  p -= 2.0 * min(dot(k.xy, p), 0.0) * k.xy;
  p -= vec2(clamp(p.x, -k.z * r, k.z * r), r);
  return length(p) * sign(p.y);
}
void main(){
  vec2 c = gl_PointCoord * 2. - 1.;
  float dc = length(c) - .8;
  float dh = sdHex(c, .72);
  float d = mix(dc, dh, smoothstep(.35, .85, vBlur));
  float m = 1. - smoothstep(-.14, .05, d);
  float rim = smoothstep(-.3, -.02, d) * m * vBlur * .7;
  float core = exp(-dot(c, c) * 3.2) * (1. - vBlur);
  float v = m * (.5 + rim) + core * .7;
  float edge = 1. - smoothstep(.62, .80, length((gl_FragCoord.xy / uRes) * 2. - 1.));
  o = vCol * v * mix(1., edge, vFade);
}`;

const VS_QUAD = `#version 300 es
const vec2 P[3] = vec2[3](vec2(-1., -1.), vec2(3., -1.), vec2(-1., 3.));
void main(){ gl_Position = vec4(P[gl_VertexID], 0., 1.); }`;

const FS_FACE = `#version 300 es
precision highp float;
uniform vec4 uDisc;
uniform vec2 uRes, uLook, uPointer;
uniform float uBreath, uTime, uScale, uCollapse, uLevel, uMic, uHue, uGlow, uWire, uDim, uGoo, uScan;
uniform float uEyeW, uEyeH, uEyeCurve, uEyeVis, uBlink, uMouthW, uMouthCurve, uMouthOpen, uMouthVis;
uniform float uThink, uListen, uSpeak, uOp, uPhRot, uLens, uEdgeFade;
uniform float uHeadTilt, uEyeSlant, uAwait, uAlert, uHighlight, uCountdown, uCountVis, uShake;
uniform vec3 uTopaz, uSapph, uWhite, uOff, uDanger;
out vec4 o;
const float PI = 3.14159265;
float sdRB(vec2 p, vec2 b, float r){ vec2 q = abs(p) - b + r; return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r; }
float smin(float a, float b, float k){ if (k < .0001) return min(a, b); float h = clamp(.5 + .5 * (b - a) / k, 0., 1.); return mix(b, a, h) - k * h * (1. - h); }
float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float eyeD(vec2 q, float side){
  vec2 e = q - vec2(.33 * side, .1);
  // 目の傾き。uEyeSlant < 0 で左の目は「／」・右の目は「＼」（内側が上がる困り眉）。正にすると怒り目になる
  if (abs(uEyeSlant) > .001) {
    float sa = sin(uEyeSlant * side), ca = cos(uEyeSlant * side);
    e = mat2(ca, -sa, sa, ca) * e;
  }
  e.y -= uEyeCurve * e.x * e.x;
  float h = max(uEyeH * (1. - uBlink), .012);
  float w = uEyeW;
  return sdRB(e, vec2(w, h), min(w, h));
}
// 顔の明るさ（塗り＋光）。q は顔の座標（球の縁が 1）。
float faceI(vec2 q, float aa, out float wave){
  vec2 fq = q - uLook * .2;
  // 首かしげ（返事待ち）：顔ごと少し傾ける
  if (abs(uHeadTilt) > .001) {
    float st = sin(uHeadTilt), ct = cos(uHeadTilt);
    fq = mat2(ct, -st, st, ct) * fq;
  }
  float el = eyeD(fq, -1.);
  float er = eyeD(fq, 1.);
  float eyes = smin(el, er, uGoo);
  vec2 m = fq - vec2(0., -.3);
  float open = clamp(uMouthOpen + uLevel * .95 * uSpeak, 0., 1.);
  m.y -= uMouthCurve * m.x * m.x * (1. - open);
  float mh = .014 + open * .115;
  float mw = uMouthW * (1. - .3 * open);
  float md = sdRB(m, vec2(mw, mh), min(mw, mh));
  md = mix(4., md, uMouthVis);
  eyes = mix(4., eyes, uEyeVis);
  float d = smin(eyes, md, uGoo);
  float fill = 1. - smoothstep(-aa, aa, d);
  float inner = smoothstep(.0, -.035, md) * open;
  fill *= 1. - inner * .72;
  float y = sin(m.x * 38. + uTime * 13.) * uLevel * mh * .55;
  wave = exp(-abs(m.y - y) * 90.) * smoothstep(.01, -.01, md) * open;
  float glow = exp(-max(d, 0.) * 26.) * .45;
  return fill + glow + wave * .9;
}
void main(){
  vec2 p = (gl_FragCoord.xy / uRes) * 2. - 1.;
  p.x -= uShake;
  // 頂点側と同じカメラから球へ引いた接線を画面に投影する。
  float radius = uScale * mix(uBreath, .38, uCollapse);
  float Rsph = 1.8 * radius / sqrt(4.2 * 4.2 - radius * radius);
  float Rface = .441 * uScale * mix(1., .56, uCollapse);
  vec2 qs = p / Rsph;
  float rr = length(qs);
  vec2 q = p / Rface;
  float aa = (2. / uRes.y) / Rface * 1.3;
  vec3 col = vec3(0.);
  float A = 0.;

  // 芯の光
  float core = exp(-rr * 2.2) * .2 * uGlow * (1. + uLevel * .9 * uSpeak) * (1. - uDim * .5);
  vec3 coreC = mix(uTopaz, uSapph, uHue * .6);
  coreC = mix(coreC, uWhite, uHighlight * .65);
  coreC = mix(coreC, uDanger, uAlert * .9);
  coreC = mix(coreC, uOff, uDim);
  core *= 1. + uHighlight * .95 + uAlert * .45;
  col += coreC * core; A += core;

  // 縁（ガラスの輪。色がずれる）
  float rimR = exp(-abs(rr * 1.014 - 1.) * 34.);
  float rimG = exp(-abs(rr - 1.) * 34.);
  float rimB = exp(-abs(rr * .986 - 1.) * 34.);
  vec3 rim = vec3(rimR, rimG, rimB) * (.16 + uHighlight * .22 + uAlert * .18) * uGlow * (1. - uCollapse * .5);
  vec3 rimTint = mix(mix(uTopaz, uWhite, .4 + uHighlight * .5), uDanger, uAlert * .85);
  rimTint = mix(rimTint, uOff, uDim);
  col += rim * rimTint; A += rimG * .16 * uGlow;

  // 緯線・経線（操作中）
  if (uWire > .01 && rr < 1.) {
    float z = sqrt(1. - rr * rr);
    vec3 n = vec3(qs, z);
    float c = cos(-.3), s = sin(-.3);
    n = vec3(n.x, c * n.y - s * n.z, s * n.y + c * n.z);
    float lat = asin(clamp(n.y, -1., 1.));
    float lon = atan(n.z, n.x) - uPhRot;
    float fl = abs(fract(lat / (PI / 14.) + .5) - .5);
    float fo = abs(fract(lon / (PI / 12.) + .5) - .5);
    float lines = exp(-fl * 60.) * .8 + exp(-fo * 70.) * .5;
    float g = lines * uWire * .2 * (.3 + .7 * z);
    col += mix(uTopaz, uWhite, .3) * g; A += g;
  }

  // 考え中：縁を回る光
  float ang = atan(qs.y, qs.x);
  if (uThink > .01) {
    float sw = uTime * 2.6;
    float d1 = abs(mod(ang - sw + PI, 2. * PI) - PI);
    float d2 = abs(mod(ang - sw * .7 + PI * 2., 2. * PI) - PI);
    float band = exp(-abs(rr - 1.09) * 60.);
    float th = (exp(-d1 * 2.6) + exp(-d2 * 3.5) * .6) * band * uThink * .95;
    col += mix(uWhite, uTopaz, .3) * th; A += th;
  }
  // 操作中：照準の 4 つの弧
  if (uOp > .01) {
    float seg = abs(mod(ang - uTime * .45, PI * .5) - PI * .25);
    float arc = smoothstep(.34, .3, seg) * exp(-abs(rr - 1.17) * 110.);
    float g = arc * uOp * .9;
    col += mix(uTopaz, uWhite, .25) * g; A += g;
  }
  // 目盛りの輪（計器のような細い刻み。ゆっくり回る）
  {
    float R = 1.27;
    float n = 96.;
    float a = ang + uPhRot * .35;
    float cell = a / (2. * PI) * n;
    float id = floor(cell + .5);
    float dx = abs(cell - id) * (2. * PI / n) * R;
    float major = step(.5, fract(id / 8. + .01) < .125 ? 1. : 0.);
    float len = mix(.035, .085, major);
    float inBand = step(R - len, rr) * step(rr, R);
    float tick = exp(-dx * dx * 9000.) * inBand;
    float circle = exp(-abs(rr - (R + .02)) * 220.) * .5;
    float vis = (.16 + uOp * .5 + uThink * .2 + uLevel * uSpeak * .3) * (1. - uCollapse) * uGlow;
    float g = (tick * mix(.55, 1., major) + circle) * vis;
    vec3 tc = mix(mix(uTopaz, uWhite, .45), uSapph, uHue * .7);
    col += mix(tc, uOff, uDim) * g; A += g;
  }
  // 話す：外へ出る波（トパーズ。重要は白金・注意は赤へ寄せる）／聞く：内へ入る波（サファイア）
  vec3 speakWaveC = mix(mix(uTopaz, uWhite, uHighlight * .55), uDanger, uAlert * .92);
  for (int k = 0; k < 3; k++) {
    float fk = float(k) / 3.;
    float ph = fract(uTime * .55 + fk);
    float ro = 1.05 + ph * 1.05;
    float wo = exp(-abs(rr - ro) * 70.) * (1. - ph) * uSpeak * (.12 + uLevel * 1.1) * (.5 + uHighlight * .35 + uAlert * .35);
    col += speakWaveC * wo; A += wo;
    float pi = fract(uTime * .55 + fk);
    float ri = 2.1 - pi * 1.05;
    float wi = exp(-abs(rr - ri) * 70.) * pi * uListen * (.2 + uMic * 1.3) * .45;
    col += uSapph * wi; A += wi;
  }
  // 区切り待ち（人が話し終えてから送るまで）：12 時から時計回りに伸びる外周の弧。サファイア → トパーズの金、先端に小さな光
  if (uCountVis > .01) {
    float rArc = 1.24;
    float bandArc = exp(-abs(rr - rArc) * 32.);
    float cw = fract(atan(qs.x, qs.y) / (2. * PI));
    float track = bandArc * .16 * uCountVis;
    col += uSapph * track; A += track;
    float filled = smoothstep(uCountdown + .018, uCountdown - .018, cw) * step(.005, uCountdown);
    vec3 arcCol = mix(uSapph, mix(uTopaz, uWhite, .35), clamp(cw * 1.15, 0., 1.));
    float headDist = length(qs - vec2(sin(uCountdown * 2. * PI), cos(uCountdown * 2. * PI)) * rArc);
    float headGlow = exp(-headDist * 16.) * step(.01, uCountdown) * .95;
    float gArc = (bandArc * filled * .95 + headGlow) * uCountVis;
    col += mix(arcCol, uWhite, headGlow * .5) * gArc; A += gArc;
  }
  // 返事待ち：サファイアの呼吸の輪
  if (uAwait > .01) {
    float breath = .5 + .5 * sin(uTime * 2.5);
    float wAw = exp(-abs(rr - (1.14 + breath * .06)) * 50.) * uAwait * (.25 + breath * .38);
    col += uSapph * wAw; A += wAw;
  }
  // 重要な結論：白金の内の光輪とサファイアの外の光輪（コロナ）、3 つの 4 光芒のきらめき
  if (uHighlight > .01) {
    float hPulse = .5 + .5 * sin(uTime * 4.5);
    float ringIn = exp(-abs(rr - 1.15) * 42.) * (.75 + hPulse * .35);
    float ringOut = exp(-abs(rr - 1.30) * 36.) * (.48 + (1. - hPulse) * .35);
    col += mix(uWhite, uTopaz, .25) * ringIn * uHighlight;
    col += mix(uSapph, uWhite, .55) * ringOut * uHighlight;
    A += (ringIn + ringOut) * uHighlight;
    vec2 spPos[3] = vec2[3](vec2(.92, .86), vec2(-.98, .62), vec2(.88, -.74));
    float spSize[3] = float[3](.26, .20, .18);
    for (int s = 0; s < 3; s++) {
      float tw = .45 + .55 * abs(sin(uTime * 3.2 + float(s) * 1.15));
      vec2 dSp = (qs - spPos[s]) / (spSize[s] * (.75 + tw * .45));
      float starCore = exp(-(pow(abs(dSp.x), .58) + pow(abs(dSp.y), .58)) * 3.1);
      float starDot = exp(-dot(dSp, dSp) * 8.5);
      float gSp = (starCore * .95 + starDot * .7) * tw * uHighlight * 1.25;
      vec3 spCol = s == 1 ? mix(uWhite, uSapph, .35) : mix(uWhite, uTopaz, .2);
      col += spCol * gSp; A += gSp;
    }
  }
  // 注意：赤のゆっくりした脈の輪（速く点滅させない）
  if (uAlert > .01) {
    float pAl = .5 + .5 * sin(uTime * 3.);
    float wAl = exp(-abs(rr - (1.20 + pAl * .05)) * 36.) * uAlert * (.45 + pAl * .35);
    col += uDanger * wAl; A += wAl;
  }

  // 顔（レンズのにじみ付き）
  float wave;
  float fi = faceI(q, aa, wave);
  if (uLens > .01) {
    vec2 pq = uPointer / Rface;
    vec2 dl = q - pq;
    float dist = length(dl) * Rface;
    float w = uLens * smoothstep(.36, .0, dist);
    if (w > .002) {
      float acc = fi, wv;
      for (int i = 1; i < 6; i++) {
        acc += faceI(q - dl * w * .55 * float(i) / 5., aa * (1. + w * 6.), wv);
      }
      fi = mix(fi, acc / 6., min(w * 1.6, 1.));
    }
  }
  vec3 faceC = mix(uWhite, uTopaz, .28 * (1. - uHighlight * .7));
  faceC = mix(faceC, uSapph, uHue * .35);
  faceC = mix(faceC, mix(uWhite, uDanger, .45), uAlert * .75);
  faceC = mix(faceC, uOff, uDim * .8);
  float fI = fi * (1. - uDim * .35);

  // 走査線と、上から下へ流れる明るい帯
  float sl = .5 + .5 * sin(gl_FragCoord.y * 2.0944);
  float y01 = 1. - gl_FragCoord.y / uRes.y;
  float sweep = exp(-abs(y01 - fract(uTime * .17)) * 40.) * .35;
  float scan = (1. - uScan * .38 * sl) * (1. + sweep * uScan);
  fI *= scan;
  col *= .9 + .1 * scan;
  col += faceC * fI; A += fI;

  // 粒子の粗さ（フィルムの粒）
  float gr = (hash(gl_FragCoord.xy + fract(uTime) * 100.) - .5) * .06;
  col *= 1. + gr;

  A = clamp(A, 0., 1.);
  // 球と同じ半径で背景を合成する。縁の 1 画素だけをなめらかにする。
  float halfPixel = 1. / (uRes.x * Rsph);
  float disc = uDisc.a * (1. - smoothstep(1. - halfPixel, 1. + halfPixel, rr));
  // 星の絵（光の芯や話す・聞くの波）も、画面の外側でぼかして消す（惑星と輪はこの後に描くので消えない）
  float edge = 1. - smoothstep(.62, .80, length(p));
  o = vec4(col + uDisc.rgb * disc, max(disc, min(A, 1.))) * mix(1., edge, uEdgeFade);
}`;

function compile(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
  return s;
}
function program(gl, vs, fs) {
  const p = gl.createProgram();
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vs));
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  const u = {};
  const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) { const info = gl.getActiveUniform(p, i); u[info.name] = gl.getUniformLocation(p, info.name); }
  return { p, u };
}

function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

function buildPoints() {
  const r = rng(7);
  const pos = [], seed = [], type = [];
  const NS = 1700;
  const ga = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < NS; i++) {
    const y = 1 - (i / (NS - 1)) * 2, rad = Math.sqrt(1 - y * y), th = ga * i;
    pos.push(Math.cos(th) * rad, y, Math.sin(th) * rad);
    seed.push(r(), r(), r(), r()); type.push(0);
  }
  const orbitStart = type.length;
  for (let ring = 0; ring < 2; ring++) {
    const n = ring ? 260 : 220;
    for (let i = 0; i < n; i++) { pos.push((i / n) * Math.PI * 2, ring, 0); seed.push(r(), r(), r(), r()); type.push(1); }
  }
  for (let i = 0; i < 70; i++) {
    const g = () => (r() + r() + r() - 1.5) / 1.5;
    pos.push(g(), g(), g()); seed.push(r(), r(), r(), r()); type.push(2);
  }
  const dustStart = type.length;
  for (let i = 0; i < 150; i++) {
    pos.push((r() * 2 - 1) * 3.2, (r() * 2 - 1) * 3.2, -3.6 + r() * 5.2);
    seed.push(r(), r(), r(), r()); type.push(3);
  }
  const dustCount = type.length - dustStart;
  // 流星（aPos.x が 0 で頭、1 で尾の先）と、作業終わりに一粒はじける星
  const meteorStart = type.length;
  for (let i = 0; i < IDLE.meteorN; i++) { pos.push(i / (IDLE.meteorN - 1), 0, 0); seed.push(r(), r(), r(), r()); type.push(4); }
  const burstStart = type.length;
  pos.push(0, 0, 0); seed.push(r(), r(), r(), r()); type.push(5);
  return {
    pos: new Float32Array(pos), seed: new Float32Array(seed), type: new Float32Array(type), count: type.length,
    sphereCount: NS, orbitStart, orbitCount: dustStart - orbitStart, dustStart, dustCount,
    meteorStart, meteorCount: IDLE.meteorN, burstStart, burstCount: type.length - burstStart,
  };
}

function readArt(el) {
  const cs = getComputedStyle(el);
  const v = (n) => cs.getPropertyValue(n).trim().split(/\s+/).map((x) => Number(x) / 255);
  const topaz = v("--art-topaz"), danger = v("--art-danger");
  return {
    topaz, sapph: v("--art-sapphire"), white: v("--art-white"), off: v("--art-off"),
    // 注意の赤。トークンが無い窓では金のまま（赤へは寄せない）
    danger: danger.length === 3 && danger.every((x) => Number.isFinite(x)) ? danger : topaz,
    burst: parseFloat(cs.getPropertyValue("--dur-burst")) / 1000 || 1.1,
    shiver: parseFloat(cs.getPropertyValue("--dur-shiver")) / 1000 || .52,
    disc: cs.getPropertyValue("--art-disc").trim() ? [...v("--art-disc"), 1] : [0, 0, 0, 0],
    spr: { duration: Number(cs.getPropertyValue("--spr-state")) || .9, bounce: Number(cs.getPropertyValue("--spr-state-b")) || .1 },
    blink: parseFloat(cs.getPropertyValue("--dur-blink")) / 1000 || .14,
  };
}

function createCharacter(canvas, opts = {}) {
  const gl = canvas.getContext("webgl2", { premultipliedAlpha: true, alpha: true, antialias: true, preserveDrawingBuffer: true });
  if (!gl) throw new Error("WebGL2 が使えません");
  const mq = matchMedia("(prefers-reduced-motion: reduce)");
  let osReduce = mq.matches, appReduce = !!opts.reduce;
  const isReduce = () => osReduce || appReduce;
  const pts = program(gl, VS_POINTS, FS_POINTS);
  const face = program(gl, VS_QUAD, FS_FACE);
  const data = buildPoints();
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const buf = (arr, loc, size) => {
    const b = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, arr, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
  };
  buf(data.pos, 0, 3); buf(data.seed, 1, 4); buf(data.type, 2, 1);
  gl.bindVertexArray(null);
  const quadVao = gl.createVertexArray();

  const P = { ...BASE, blink: 0, lens: 0 };
  let state = opts.state || "on";
  Object.assign(P, BASE, LOOK[state]);
  let art = readArt(canvas);
  const edgeFade = opts.edgeFade ? 1 : 0; // 背景の粒を画面の外側でぼかして消す（メインの星だけ）
  let level = 0, levelT = 0, mic = 0, micT = 0;
  let look = { x: P.lookX, y: P.lookY }, lookOverride = null;
  let tone = "normal";
  // 区切り待ちの弧（目標・いまの値・見えている濃さ）と、1 回きりの弾み・身震いの始まりの時刻（-1 は無し）
  let cdT = -1, cd = 0, cdVis = 0, burstAt = -1, shiverAt = -1;
  let pointer = { x: 0, y: 0, in: false };
  const ph = { rot: 0, swirl: 0, orbit: 0, comp: 1.2 };
  // 待機中の小さな暮らしの上書き（P は setState が動かすので、別に持って足す）
  const fx = {
    gaze: { x: 0, y: 0, tx: 0, ty: 0, hold: 0 },
    yawn: -1, startle: -1, burst: -1, burstDx: 1, burstDy: 0,
    meteor: -1, meteorAx: 0, meteorAy: 0, meteorBx: 0, meteorBy: 0,
    nextGaze: 0, nextYawn: 0, nextMeteor: 0, blinkIn: 0,
    calm: 1, calmT: 0,
  };
  let anim = null, blinkAnim = null, raf = 0, lastDraw = 0, last = performance.now(), t0 = last, visible = true, dead = false;

  function resize() {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(canvas.clientWidth * dpr)), h = Math.max(1, Math.round(canvas.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  }
  const ro = new ResizeObserver(resize); ro.observe(canvas); resize();
  function stopLoop() { if (raf) cancelAnimationFrame(raf); raf = 0; }
  /** いま描いてよいか（画面と交差している・窓が裏に回っていない・CSS で隠されていない） */
  const isShown = () => visible && !document.hidden && (!canvas.checkVisibility || canvas.checkVisibility({ visibilityProperty: true, checkVisibilityCSS: true }));
  // 隠れている間は rAF を回さない（電池にやさしい。承認済み 2026-12-19「画面が見えない間は描画を止め」）。
  // visibility: hidden は IntersectionObserver では交差したままなので、document の可視の変化と
  // 先祖の属性（data-hidden・hidden・style・class）の変化を見て、見える状態に戻ったら起こす
  let wake = null;
  function unwatch() {
    if (!wake) return;
    wake();
    wake = null;
  }
  function watchVisibility() {
    if (wake || dead) return;
    const onVis = () => { if (isShown()) resume(); };
    const mo = new MutationObserver(onVis);
    for (let el = canvas; el; el = el.parentElement) mo.observe(el, { attributes: true, attributeFilter: ["style", "class", "hidden", "data-hidden"] });
    document.addEventListener("visibilitychange", onVis);
    wake = () => { mo.disconnect(); document.removeEventListener("visibilitychange", onVis); };
  }
  function resume() {
    if (dead || raf || !isShown()) return;
    unwatch();
    last = performance.now();
    raf = requestAnimationFrame(tick);
  }
  function tick(now) {
    raf = 0;
    if (dead) return;
    if (!isShown()) { watchVisibility(); return; }
    // 待機中は 30fps に落とす（電池にやさしい）。描かないフレームは時刻を見るだけにして、描画を減らす。
    // ポインタが乗っている間と、動いている間は毎フレーム描く（タイマーと違い、窓が隠れても止まらず遅れない）
    if (IDLE_STATES.has(state) && !pointer.in && now - lastDraw < IDLE_FRAME_MS - 1) {
      raf = requestAnimationFrame(tick);
      return;
    }
    lastDraw = now;
    frame(now);
    raf = requestAnimationFrame(tick);
  }
  const io = new IntersectionObserver((es) => {
    visible = es[0].isIntersecting;
    if (!visible) stopLoop();
    else resume();
  });
  io.observe(canvas);

  function onMove(e) {
    const r = canvas.getBoundingClientRect();
    pointer.x = ((e.clientX - r.left) / r.width) * 2 - 1;
    pointer.y = -(((e.clientY - r.top) / r.height) * 2 - 1);
    pointer.in = true;
  }
  function onLeave() { pointer.in = false; }
  const pt = opts.pointerTarget || canvas;   // 触れる場所（キャラの上に別の要素を重ねるとき）
  if (opts.interactive !== false) {
    pt.addEventListener("pointermove", onMove);
    pt.addEventListener("pointerleave", onLeave);
  }

  // ---------- 待機中の小さな暮らし ----------
  function armIdle() {
    fx.nextGaze = rand(IDLE.gazeGap[0], IDLE.gazeGap[1]);
    fx.nextYawn = rand(IDLE.yawnGap[0], IDLE.yawnGap[1]);
    fx.nextMeteor = rand(IDLE.meteorGap[0], IDLE.meteorGap[1]);
  }
  function resetGaze() { fx.gaze.tx = 0; fx.gaze.ty = 0; fx.gaze.hold = 0; }
  function startGaze() {
    const a = Math.random() * Math.PI * 2, r = rand(.55, 1);
    fx.gaze.tx = Math.cos(a) * IDLE.gazeX * r;
    fx.gaze.ty = Math.sin(a) * IDLE.gazeY * r;
    fx.gaze.hold = rand(IDLE.gazeHold[0], IDLE.gazeHold[1]);
  }
  function startMeteor() {
    const side = Math.random() < .5 ? -1 : 1;
    // 画面上の座標（NDC）。星の上側を通って、星の後ろに隠れる
    fx.meteorAx = side * rand(.3, .45); fx.meteorAy = rand(.48, .56);
    fx.meteorBx = -side * rand(.05, .25); fx.meteorBy = fx.meteorAy - rand(.5, .7);
    fx.meteor = 0;
  }
  /** 作業が終わって待機に戻った瞬間の「はっ」と、星が一粒はじける */
  function startle() {
    fx.startle = 0;
    fx.burst = 0;
    const a = Math.random() * Math.PI * 2;
    fx.burstDx = Math.cos(a); fx.burstDy = Math.sin(a);
    armIdle();
  }
  function clearReduceFx() {
    resetGaze();
    fx.yawn = -1; fx.meteor = -1; fx.burst = -1; fx.startle = -1;
    fx.calm = 1; fx.calmT = 0;
    blinkAnim?.stop?.(); blinkAnim = null; P.blink = 0;
  }
  function onReduceChange() {
    osReduce = mq.matches;
    if (isReduce()) clearReduceFx();
    else if (IDLE_STATES.has(state)) armIdle();
  }
  mq.addEventListener("change", onReduceChange);

  /** いまの状態・調子・向きの指定から、動かしていく先の値を作る */
  function targetOf() {
    const target = { ...BASE, ...LOOK[state] };
    if (state !== "off") Object.assign(target, TONES[tone]);
    // 明示の向き（setLook）は、向きを変えてよい状態の間だけ。返事待ちは正面を見る（人の番であることを顔で示す）
    if (lookOverride && LOOK_FREE.has(state) && tone !== "await") { target.lookX = lookOverride.x; target.lookY = lookOverride.y; }
    delete target.blink;
    return target;
  }
  function retarget() {
    anim?.stop?.();
    const tr = isReduce() ? { duration: art.spr.duration * .6, ease: "easeOut" } : { type: "spring", duration: art.spr.duration, bounce: art.spr.bounce };
    anim = animate(P, targetOf(), tr);
  }
  function clearLook() {
    if (!lookOverride) return;
    lookOverride = null;
    retarget();
  }
  function setTone(next) {
    const n = TONES[next] ? next : "normal";
    if (n === tone) return;
    tone = n;
    retarget();
    if (state === "off") return;
    if (n === "highlight") burstAt = performance.now();
    else if (n === "alert") shiverAt = performance.now();
  }
  function setState(s) {
    if (!LOOK[s]) return;
    const prev = state;
    state = s;
    retarget();
    const wasIdle = IDLE_STATES.has(prev), nowIdle = IDLE_STATES.has(s);
    if (nowIdle && !wasIdle) {
      armIdle(); fx.calmT = 0;
      if (BUSY_STATES.has(prev) && !isReduce()) startle();
    } else if (!nowIdle && wasIdle) {
      resetGaze(); fx.yawn = -1; fx.meteor = -1; fx.startle = -1; fx.burst = -1;
    }
  }
  if (IDLE_STATES.has(state)) armIdle();
  fx.blinkIn = rand(IDLE.blinkGap[0], IDLE.blinkGap[1]);

  function updateFx(dt) {
    const reduce = isReduce();
    const idleNow = IDLE_STATES.has(state) && !reduce;
    // まばたき（待機と会話の状態で。間隔は frame の時間で数え、画面が見えない間は進めない）
    if (!reduce && BLINK_STATES.has(state)) {
      fx.blinkIn -= dt;
      if (fx.blinkIn <= 0) {
        fx.blinkIn = rand(IDLE.blinkGap[0], IDLE.blinkGap[1]);
        blinkAnim = animate(P, { blink: [0, 1, 0] }, { duration: art.blink * 2, ease: "easeInOut" });
      }
    }
    // 視線の泳ぎ：ポインタが乗っている間は引っ込む
    if (pointer.in) resetGaze();
    else if (idleNow) {
      fx.nextGaze -= dt;
      if (fx.nextGaze <= 0) {
        fx.nextGaze = rand(IDLE.gazeGap[0], IDLE.gazeGap[1]);
        if (fx.yawn < 0 && fx.meteor < 0 && fx.gaze.hold <= 0) startGaze();
      }
    }
    if (fx.gaze.hold > 0) { fx.gaze.hold -= dt; if (fx.gaze.hold <= 0) { fx.gaze.tx = 0; fx.gaze.ty = 0; } }
    const gk = 1 - Math.exp(-dt * 4);
    fx.gaze.x += (fx.gaze.tx - fx.gaze.x) * gk; fx.gaze.y += (fx.gaze.ty - fx.gaze.y) * gk;

    // あくび
    if (fx.yawn >= 0) {
      fx.yawn += dt;
      if (fx.yawn >= IDLE.yawnDur || !idleNow) fx.yawn = -1;
    } else if (idleNow) {
      fx.nextYawn -= dt;
      if (fx.nextYawn <= 0) {
        if (fx.meteor < 0 && fx.burst < 0 && fx.gaze.hold <= 0) { fx.yawn = 0; fx.nextYawn = rand(IDLE.yawnGap[0], IDLE.yawnGap[1]); }
        else fx.nextYawn = IDLE.retry;
      }
    }
    // 流星
    if (fx.meteor >= 0) {
      fx.meteor += dt;
      if (fx.meteor >= IDLE.meteorDur || !idleNow) fx.meteor = -1;
    } else if (idleNow) {
      fx.nextMeteor -= dt;
      if (fx.nextMeteor <= 0) {
        if (fx.yawn < 0 && fx.burst < 0 && fx.gaze.hold <= 0) { startMeteor(); fx.nextMeteor = rand(IDLE.meteorGap[0], IDLE.meteorGap[1]); }
        else fx.nextMeteor = IDLE.retry;
      }
    }
    // 作業終わりの「はっ」とはじける粒
    if (fx.startle >= 0) { fx.startle += dt; if (fx.startle >= IDLE.startleDur) fx.startle = -1; }
    if (fx.burst >= 0) { fx.burst += dt; if (fx.burst >= IDLE.burstDur) fx.burst = -1; }
    // 輪と惑星の「呼吸」：待機中はゆっくり 20% まで落ち、また戻る
    let calmT = 1;
    if (idleNow) {
      fx.calmT += dt;
      const p = (fx.calmT % IDLE.calmPeriod) / IDLE.calmPeriod;
      calmT = 1 - (1 - IDLE.calmFloor) * (.5 - .5 * Math.cos(p * Math.PI * 2));
    }
    fx.calm += (calmT - fx.calm) * (1 - Math.exp(-dt * 1.5));
  }

  function frame(now) {
    // 見えていない間（パネルを開いて星を隠している間・端のタブに隠している間）は描かない。
    // visibility: hidden は IntersectionObserver では交差したままなので、ここで確かめる
    if (document.hidden || (canvas.checkVisibility && !canvas.checkVisibility({ visibilityProperty: true, checkVisibilityCSS: true }))) { last = now; return; }
    const dt = Math.min(.05, (now - last) / 1000); last = now;
    const t = (now - t0) / 1000;
    const reduce = isReduce();
    const speed = reduce ? .25 : 1;
    level += (levelT - level) * (levelT > level ? .55 : .2);
    mic += (micT - mic) * (micT > mic ? .5 : .15);
    updateFx(dt);
    ph.rot += dt * P.rot * speed; ph.swirl += dt * P.swirl * speed;
    ph.orbit += dt * P.orbit * speed * fx.calm; ph.comp += dt * P.comp * speed * fx.calm;
    const lens = pointer.in && state !== "off" ? 1 : 0;
    P.lens += (lens - P.lens) * .12;
    const tx = pointer.in ? P.lookX * .4 + pointer.x * .5 : P.lookX + fx.gaze.x;
    const ty = pointer.in ? P.lookY * .4 + pointer.y * .45 : P.lookY + fx.gaze.y;
    const lk = 1 - Math.exp(-dt * 6);
    look.x += (tx - look.x) * lk; look.y += (ty - look.y) * lk;

    const yv = fx.yawn >= 0 ? yawnEnv(fx.yawn) : { open: 0, squint: 0 };
    const sv = fx.startle >= 0 ? startleEnv(fx.startle) : { wide: 0, pop: 0, mouth: 0 };
    const eyeH = P.eyeH * (1 - .62 * yv.squint) * (1 + .35 * sv.wide);
    const eyeCurve = P.eyeCurve + 2.6 * yv.squint;
    const mouthOpen = Math.max(0, P.mouthOpen + .95 * yv.open + .3 * sv.mouth);
    // 区切り待ちの弧：届く値は間をあけて来るので、間を滑らかにつなぐ。戻ったとき（話し直した）はすぐ合わせる
    const cdOn = cdT >= 0 && state !== "off";
    cdVis += ((cdOn ? 1 : 0) - cdVis) * .18;
    if (cdOn) cd = cdVis < .05 || cdT < cd - .2 ? cdT : cd + (cdT - cd) * .3;
    // 1 回きりの弾み（重要な結論）と身震い（注意）。動きを減らす設定では、光だけ出して揺らさない
    let burst = 0, pop = 0, shake = 0;
    if (burstAt >= 0) {
      const b = (now - burstAt) / 1000 / art.burst;
      if (b >= 1) burstAt = -1;
      else { burst = Math.max(0, b); pop = reduce ? 0 : Math.exp(-burst * 5) * Math.sin(burst * Math.PI * 3) * .05; }
    }
    if (shiverAt >= 0) {
      const b = (now - shiverAt) / 1000 / art.shiver;
      if (b >= 1) shiverAt = -1;
      else if (!reduce) { const k = 1 - Math.max(0, b); shake = Math.sin(b * Math.PI * 9) * k * k * .018; }
    }
    const scale = P.scale * (1 + .03 * yv.open + .055 * sv.pop) * (1 + pop);

    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    const breath = 1 + .012 * Math.sin(t * 1.6);
    const common = (u) => {
      gl.uniform1f(u.uBreath, breath);
      gl.uniform1f(u.uTime, t);
      gl.uniform1f(u.uScale, scale);
      gl.uniform1f(u.uShake, shake);
      gl.uniform1f(u.uHeadTilt, P.headTilt);
      gl.uniform1f(u.uAwait, P.await);
      gl.uniform1f(u.uAlert, P.alert);
      gl.uniform1f(u.uHighlight, P.highlight);
      gl.uniform1f(u.uCollapse, P.collapse);
      gl.uniform1f(u.uLevel, level);
      gl.uniform1f(u.uMic, mic);
      gl.uniform1f(u.uHue, P.hue);
      gl.uniform1f(u.uGlow, P.glow);
      gl.uniform1f(u.uWire, P.wire);
      gl.uniform1f(u.uDim, P.dim);
      gl.uniform1f(u.uPhRot, ph.rot);
      gl.uniform2f(u.uRes, canvas.width, canvas.height);
      gl.uniform1f(u.uEdgeFade, edgeFade);
      gl.uniform2f(u.uLook, look.x, look.y);
      gl.uniform3fv(u.uTopaz, art.topaz); gl.uniform3fv(u.uSapph, art.sapph);
      gl.uniform3fv(u.uWhite, art.white); gl.uniform3fv(u.uOff, art.off); gl.uniform3fv(u.uDanger, art.danger);
    };
    gl.useProgram(pts.p);
    common(pts.u);
    const u = pts.u;
    gl.uniform1f(u.uRipple, P.ripple); gl.uniform1f(u.uBeam, P.beam);
    gl.uniform1f(u.uRingTilt, P.ringTilt); gl.uniform1f(u.uRingLevel, P.ringLevel);
    gl.uniform1f(u.uPx, (canvas.width / 380));
    gl.uniform1f(u.uPhSwirl, ph.swirl); gl.uniform1f(u.uPhOrbit, ph.orbit); gl.uniform1f(u.uPhComp, ph.comp);
    gl.uniform1f(u.uMeteorP, fx.meteor >= 0 ? fx.meteor / IDLE.meteorDur : -1);
    gl.uniform2f(u.uMeteorA, fx.meteorAx, fx.meteorAy); gl.uniform2f(u.uMeteorB, fx.meteorBx, fx.meteorBy);
    gl.uniform1f(u.uBurstP, fx.burst >= 0 ? fx.burst / IDLE.burstDur : -1);
    gl.uniform2f(u.uBurstDir, fx.burstDx, fx.burstDy);
    gl.uniform1f(u.uBurst, burst);
    // 奥から順に：背景の粒と流星 → 星の球 → 顔 → 周回する輪と惑星 → はじける星。
    // 輪と惑星は球の後ろではシェーダーで消えるので、手前にあるときだけ顔の上に出る。
    gl.bindVertexArray(vao);
    gl.drawArrays(gl.POINTS, data.dustStart, data.dustCount);
    if (fx.meteor >= 0) gl.drawArrays(gl.POINTS, data.meteorStart, data.meteorCount);
    gl.drawArrays(gl.POINTS, 0, data.sphereCount);

    gl.useProgram(face.p);
    const f = face.u;
    common(f);
    gl.uniform4fv(f.uDisc, art.disc);
    gl.uniform2f(f.uPointer, pointer.x, pointer.y);
    gl.uniform1f(f.uGoo, P.goo); gl.uniform1f(f.uScan, P.scan);
    gl.uniform1f(f.uEyeW, P.eyeW); gl.uniform1f(f.uEyeH, eyeH); gl.uniform1f(f.uEyeCurve, eyeCurve); gl.uniform1f(f.uEyeVis, P.eyeVis);
    gl.uniform1f(f.uBlink, P.blink);
    gl.uniform1f(f.uMouthW, P.mouthW); gl.uniform1f(f.uMouthCurve, P.mouthCurve); gl.uniform1f(f.uMouthOpen, mouthOpen); gl.uniform1f(f.uMouthVis, P.mouthVis);
    gl.uniform1f(f.uThink, P.think); gl.uniform1f(f.uListen, P.listen); gl.uniform1f(f.uSpeak, P.speak); gl.uniform1f(f.uOp, P.op);
    gl.uniform1f(f.uLens, P.lens);
    gl.uniform1f(f.uEyeSlant, P.eyeSlant);
    gl.uniform1f(f.uCountdown, cd); gl.uniform1f(f.uCountVis, cdVis);
    gl.bindVertexArray(quadVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.useProgram(pts.p);
    gl.bindVertexArray(vao);
    gl.drawArrays(gl.POINTS, data.orbitStart, data.orbitCount);
    if (fx.burst >= 0) gl.drawArrays(gl.POINTS, data.burstStart, data.burstCount);
  }
  if (visible) raf = requestAnimationFrame(tick);

  return {
    get state() { return state; },
    setState,
    setLevel(v) { levelT = Math.max(0, Math.min(1, v)); },
    setMic(v) { micT = Math.max(0, Math.min(1, v)); },
    /** 見る向き（-1〜1）。操作・話す・待機の間はその向きを向き、clearLook()（setLook(null, null)）まで覚えておく */
    setLook(x, y) {
      if (x == null || y == null || !Number.isFinite(x) || !Number.isFinite(y)) { clearLook(); return; }
      lookOverride = { x, y };
      if (LOOK_FREE.has(state)) retarget();
    },
    /** 明示の向きをやめ、状態の既定の向きへ滑らかに戻す */
    clearLook,
    get tone() { return tone; },
    setTone,
    /** 重要な結論の弾み（光の粒が散る・1 回だけ軽く弾む）。setTone("highlight") に入るときにも出る */
    triggerBurst() { if (state !== "off") burstAt = performance.now(); },
    /** 注意の身震い（1 回だけ）。setTone("alert") に入るときにも出る */
    triggerShiver() { if (state !== "off") shiverAt = performance.now(); },
    /** 区切り待ちの外周の弧。0〜1 で 12 時から時計回りに伸びる。null・負の値で消す */
    setCountdown(v) { cdT = v == null || !(v >= 0) ? -1 : Math.min(1, v); },
    setReduce(v) {
      const on = !!v;
      if (appReduce === on) return;
      appReduce = on;
      if (isReduce()) clearReduceFx();
      else if (IDLE_STATES.has(state)) armIdle();
    },
    refreshTheme() { art = readArt(canvas); },
    destroy() {
      dead = true; stopLoop(); unwatch(); ro.disconnect(); io.disconnect(); mq.removeEventListener("change", onReduceChange);
      pt.removeEventListener("pointermove", onMove); pt.removeEventListener("pointerleave", onLeave);
    },
  };
}

window.Albireo = Object.assign(window.Albireo || {}, { createCharacter, STATES });
})();

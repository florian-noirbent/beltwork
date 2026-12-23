import { useEffect, useRef } from 'react'
import { useAnimationLoop } from './useAnimationLoop'

/**
 * The ambient light of the app: a slow nebula drawn by one WebGL fragment shader over the page
 * background art. It is drawn at a third of the screen's resolution (the nebula is soft, so the
 * upscale costs nothing visible), at most 24 times a second, and not at all while the tab is
 * hidden. Under `prefers-reduced-motion` it holds still. Without WebGL nothing is drawn and the
 * CSS background shows alone.
 *
 * It is decoration: it lets the pointer through and is hidden from assistive technology.
 */

const VERTEX_SHADER = `
attribute vec2 position;
void main() {
  gl_Position = vec4(position, 0.0, 1.0);
}
`

const FRAGMENT_SHADER = `
precision mediump float;
uniform vec2 resolution;
uniform float time;
uniform float strength;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float fbm(vec2 p) {
  float value = 0.0;
  float amplitude = 0.5;
  for (int octave = 0; octave < 5; octave++) {
    value += amplitude * noise(p);
    p = p * 2.03 + vec2(1.7, 9.2);
    amplitude *= 0.5;
  }
  return value;
}

void main() {
  vec2 uv = gl_FragCoord.xy / resolution;
  vec2 p = (gl_FragCoord.xy - 0.5 * resolution) / min(resolution.x, resolution.y);
  float t = time * 0.012;

  // Domain-warped noise: clouds that fold slowly into themselves.
  vec2 q = vec2(fbm(p * 1.4 + vec2(0.0, t)), fbm(p * 1.4 + vec2(5.2, -t)));
  float cloud = fbm(p * 1.8 + 2.2 * q + vec2(t * 0.6, -t * 0.4));

  vec3 signal = vec3(0.18, 0.77, 0.80);
  vec3 violet = vec3(0.36, 0.38, 0.78);
  vec3 brass = vec3(0.95, 0.71, 0.37);
  vec3 color = mix(violet, signal, smoothstep(0.25, 0.75, q.x));
  color = mix(color, brass, smoothstep(0.62, 0.95, q.y) * 0.35);

  float density = smoothstep(0.35, 0.95, cloud);
  // Darker toward the edges, so the content in the middle stays calm.
  float vignette = smoothstep(1.25, 0.2, length(p * vec2(0.9, 1.15)));
  float alpha = density * 0.42 * vignette * strength;

  gl_FragColor = vec4(color * alpha, alpha);
}
`

/** Share of the screen's resolution the shader runs at. */
const RESOLUTION_SCALE = 0.33

type AmbientBackdropProps = {
  /** How strongly the nebula shows, from 0 to 1. */
  strength: number
}

type GlState = {
  gl: WebGLRenderingContext
  resolution: WebGLUniformLocation | null
  time: WebGLUniformLocation | null
  strength: WebGLUniformLocation | null
}

function compile(gl: WebGLRenderingContext, type: number, source: string): WebGLShader | null {
  const shader = gl.createShader(type)
  if (!shader) {
    return null
  }
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  return gl.getShaderParameter(shader, gl.COMPILE_STATUS) ? shader : null
}

function setUpGl(canvas: HTMLCanvasElement): GlState | null {
  let gl: WebGLRenderingContext | null
  try {
    gl = canvas.getContext('webgl', { premultipliedAlpha: true, antialias: false })
  } catch {
    return null
  }
  if (!gl || typeof gl.createShader !== 'function') {
    return null
  }
  const vertex = compile(gl, gl.VERTEX_SHADER, VERTEX_SHADER)
  const fragment = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER)
  const program = gl.createProgram()
  if (!vertex || !fragment || !program) {
    return null
  }
  gl.attachShader(program, vertex)
  gl.attachShader(program, fragment)
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    return null
  }
  gl.useProgram(program)

  // One triangle that covers the screen.
  const buffer = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  const position = gl.getAttribLocation(program, 'position')
  gl.enableVertexAttribArray(position)
  gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0)

  return {
    gl,
    resolution: gl.getUniformLocation(program, 'resolution'),
    time: gl.getUniformLocation(program, 'time'),
    strength: gl.getUniformLocation(program, 'strength'),
  }
}

export function AmbientBackdrop({ strength }: AmbientBackdropProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const glRef = useRef<GlState | null>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || typeof window.WebGLRenderingContext === 'undefined') {
      return
    }
    glRef.current = setUpGl(canvas)
    return () => {
      glRef.current?.gl.getExtension('WEBGL_lose_context')?.loseContext()
      glRef.current = null
    }
  }, [])

  useAnimationLoop((timeMs) => {
    const canvas = canvasRef.current
    const state = glRef.current
    if (!canvas || !state) {
      return
    }
    const width = Math.max(1, Math.round(canvas.clientWidth * RESOLUTION_SCALE))
    const height = Math.max(1, Math.round(canvas.clientHeight * RESOLUTION_SCALE))
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width
      canvas.height = height
    }
    const { gl } = state
    gl.viewport(0, 0, width, height)
    gl.uniform2f(state.resolution, width, height)
    // A fixed moment of the drift when motion is reduced, so the still frame has clouds.
    gl.uniform1f(state.time, timeMs === 0 ? 40 : 40 + timeMs / 1000)
    gl.uniform1f(state.strength, strength)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }, 24)

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-0 h-full w-full"
    />
  )
}

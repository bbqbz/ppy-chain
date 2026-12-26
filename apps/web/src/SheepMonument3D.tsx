import { useEffect, useRef, useState } from "react"
import * as THREE from "three"
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js"

/**
 * OVIS SACRA — Real-Time 3D Sacred Biotech-Theology Monument
 * Loads high-poly CC0 sculpted Ram Skull (18.9k tris) & Bighorn Ram (19.9k tris) GLB meshes,
 * preserving their sculpted normal & micro-roughness maps while re-shading them into:
 * - Brushed Dark Obsidian-Titanium Ceramic with native physical champagne-gold sheen & subtle iridescence
 * - Standalone additive GLSL Fresnel molten-gold rim & serene vertical quantum scanline shell
 * - Subtle golden hairline wireframe aura, segmented brushed-titanium halo & 48-tick astrolabe ring
 */

type SpecimenMode = "relic" | "guardian"

function createStudioEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer)
  pmrem.compileEquirectangularShader()

  const envScene = new THREE.Scene()
  envScene.background = new THREE.Color(0x030305)

  const addPanel = (
    color: number,
    intensity: number,
    w: number,
    h: number,
    pos: [number, number, number],
    look: [number, number, number] = [0, 0, 0],
  ) => {
    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(color).multiplyScalar(intensity),
      side: THREE.DoubleSide,
    })
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat)
    mesh.position.set(...pos)
    mesh.lookAt(...look)
    envScene.add(mesh)
  }

  // Overhead cinema softbox (sculpts smooth liquid-ceramic crown & horn ridges)
  addPanel(0xffffff, 4.6, 10, 2.6, [0, 7.6, 3.4])
  // Left cool silver-platinum rim panel
  addPanel(0xe2e8ff, 3.4, 5.4, 9.5, [-8.5, 1.8, 3.0])
  // Right warm molten champagne-gold rim panel (MONEXA-inspired warmth)
  addPanel(0xf6cf84, 4.6, 5.8, 9.2, [8.5, 1.6, 3.6])
  // Back-upper subtle twilight indigo-violet depth bounce
  addPanel(0x7c6cf0, 1.8, 10, 4.8, [-2, 4.5, -8.5])
  // Lower warm gold bounce illuminating undersides of spiral horns & jaw
  addPanel(0xe8bd70, 2.8, 7.8, 2.4, [0, -6.0, 4.5])

  const rt = pmrem.fromScene(envScene, 0.04)
  pmrem.dispose()
  return rt.texture
}

/**
 * Native Three.js Physical Material preserving sculpted normalMap & roughnessMap:
 * Deep obsidian-titanium ceramic with champagne-gold grazing sheen & subtle biotech iridescence.
 */
function createBiotechRelicMaterial(orig: THREE.MeshStandardMaterial | null): THREE.MeshPhysicalMaterial {
  return new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(0x282933),
    metalness: 0.86,
    roughness: 0.34,
    clearcoat: 0.72,
    clearcoatRoughness: 0.16,
    sheen: 0.85,
    sheenRoughness: 0.38,
    sheenColor: new THREE.Color(0xf2cb80),
    iridescence: 0.28,
    iridescenceIOR: 1.42,
    envMapIntensity: 2.5,
    normalMap: orig?.normalMap ?? null,
    normalScale: new THREE.Vector2(1.4, 1.4),
    roughnessMap: orig?.roughnessMap ?? null,
    aoMap: orig?.aoMap ?? null,
  })
}

/** Standalone zero-dependency GLSL additive shell: crisp molten-gold Fresnel rim + upward biotech scan wave */
function createBiotechAuraShellMaterial(timeUniform: { value: number }): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    uniforms: {
      uTime: timeUniform,
    },
    vertexShader: `
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 N = normalize(vWorldNormal);
        float ndv = max(dot(N, V), 0.0);
        float fresnel = pow(1.0 - ndv, 3.2);

        float goldBias = smoothstep(-0.35, 0.75, N.x * 0.65 + N.y * 0.55);
        vec3 gold = vec3(0.96, 0.78, 0.44);
        vec3 silver = vec3(0.84, 0.88, 1.0);
        vec3 rimCol = mix(silver, gold, goldBias);

        // Serene biotech-theology quantum scanline gliding upward every ~5.5s
        float scanPhase = mod(uTime * 0.52, 4.4) - 1.7;
        float dist = abs(vWorldPos.y - scanPhase);
        float scan = exp(-dist * dist * 55.0) * (0.28 + 0.72 * fresnel);

        vec3 col = rimCol * fresnel * 0.58 + gold * scan * 0.65;
        float alpha = clamp(fresnel * 0.52 + scan * 0.58, 0.0, 0.92);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  })
}

function createGlowDiscMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uTime: { value: 0 } },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec2 vUv;
      uniform float uTime;
      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float d = length(p);
        float breathe = 0.92 + 0.08 * sin(uTime * 0.85);
        float innerGlow = exp(-d * d * 4.5) * 0.26 * breathe;
        float ring = exp(-pow((d - 0.58) * 14.0, 2.0)) * 0.14 * breathe;
        float outerGlow = exp(-d * d * 1.9) * 0.10;
        vec3 gold = vec3(0.93, 0.77, 0.48);
        vec3 violet = vec3(0.42, 0.34, 0.78);
        vec3 col = gold * (innerGlow + ring) + violet * outerGlow;
        float edgeFade = smoothstep(1.0, 0.48, d);
        gl_FragColor = vec4(col * edgeFade, (innerGlow + ring + outerGlow) * edgeFade);
      }
    `,
  })
}

export function SheepMonument3D(props: { zh?: boolean; blockHeight?: number | null }) {
  const { zh = true, blockHeight } = props
  const mountRef = useRef<HTMLDivElement>(null)
  const [specimen, setSpecimen] = useState<SpecimenMode>("relic")
  const [loading, setLoading] = useState(true)
  const specimenRef = useRef<SpecimenMode>("relic")
  const switchFnRef = useRef<((mode: SpecimenMode) => void) | null>(null)

  function handleSwitch(next: SpecimenMode) {
    setSpecimen(next)
    specimenRef.current = next
    switchFnRef.current?.(next)
  }

  useEffect(() => {
    const container = mountRef.current
    if (!container) return

    let width = container.clientWidth || 560
    let height = container.clientHeight || 560

    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(34, width / height, 0.1, 100)
    camera.position.set(0, 0.08, 6.85)

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
    })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    renderer.setSize(width, height)
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.28
    renderer.outputColorSpace = THREE.SRGBColorSpace
    container.appendChild(renderer.domElement)

    const envMap = createStudioEnvironment(renderer)
    scene.environment = envMap

    const keyLight = new THREE.DirectionalLight(0xfff6e8, 2.8)
    keyLight.position.set(4.5, 6.0, 6.5)
    scene.add(keyLight)

    const fillFront = new THREE.DirectionalLight(0xdce6ff, 1.35)
    fillFront.position.set(-4.5, 2.4, 5.5)
    scene.add(fillFront)

    const rimSilver = new THREE.DirectionalLight(0xe4ecff, 2.8)
    rimSilver.position.set(-6.0, 3.5, -3.5)
    scene.add(rimSilver)

    const rimGold = new THREE.PointLight(0xf5c976, 10.5, 18, 1.45)
    rimGold.position.set(3.4, 1.4, 3.2)
    scene.add(rimGold)

    // Warm inner sacred relic light glowing gently from behind/inside orbital cavities
    const innerRelicLight = new THREE.PointLight(0xf6ce7d, 6.0, 4.5, 1.7)
    innerRelicLight.position.set(0, -0.02, 0.08)
    scene.add(innerRelicLight)

    const violetBack = new THREE.PointLight(0x6d5ce7, 3.4, 15, 1.6)
    violetBack.position.set(-2.6, -1.2, -3.4)
    scene.add(violetBack)

    // Halo & Astrolabe Materials
    const gunmetalTitanium = new THREE.MeshPhysicalMaterial({
      color: 0x20212a,
      metalness: 0.96,
      roughness: 0.18,
      clearcoat: 0.45,
      envMapIntensity: 2.2,
    })

    const brushedPlatinum = new THREE.MeshPhysicalMaterial({
      color: 0xcfd3de,
      metalness: 0.96,
      roughness: 0.16,
      envMapIntensity: 2.0,
    })

    const moltenGold = new THREE.MeshStandardMaterial({
      color: 0xf0c982,
      emissive: 0xd9a14a,
      emissiveIntensity: 1.45,
      metalness: 0.92,
      roughness: 0.18,
    })

    const monument = new THREE.Group()
    monument.position.set(0, 0.04, 0)
    scene.add(monument)

    const glowMat = createGlowDiscMaterial()
    const glowDisc = new THREE.Mesh(new THREE.PlaneGeometry(7.8, 7.8), glowMat)
    glowDisc.position.set(0, 0.06, -1.8)
    monument.add(glowDisc)

    const specimenPivot = new THREE.Group()
    monument.add(specimenPivot)

    const innerCore = new THREE.Group()
    innerCore.position.set(0, 0.02, -0.06)
    specimenPivot.add(innerCore)
    const coreDiamond = new THREE.Mesh(new THREE.OctahedronGeometry(0.14, 0), moltenGold)
    innerCore.add(coreDiamond)

    const scanTimeUniform = { value: 0 }
    const auraShellMat = createBiotechAuraShellMaterial(scanTimeUniform)
    const wireMat = new THREE.MeshBasicMaterial({
      color: 0xf0ca80,
      wireframe: true,
      transparent: true,
      opacity: 0.03,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })

    const loadedModels: Partial<Record<SpecimenMode, THREE.Group>> = {}
    const loader = new GLTFLoader()
    let disposed = false

    const prepareModel = (gltfScene: THREE.Group, mode: SpecimenMode): THREE.Group => {
      const wrapper = new THREE.Group()

      // Collect meshes FIRST before adding overlay children (never mutate inside traverse!)
      const meshes: THREE.Mesh[] = []
      gltfScene.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) meshes.push(obj as THREE.Mesh)
      })

      for (const mesh of meshes) {
        const orig = mesh.material as THREE.MeshStandardMaterial | null
        mesh.material = createBiotechRelicMaterial(orig)
        mesh.castShadow = false
        mesh.receiveShadow = false

        // Additive Fresnel molten-gold rim & quantum scanline shell
        const auraMesh = new THREE.Mesh(mesh.geometry, auraShellMat)
        auraMesh.scale.setScalar(1.0015)
        mesh.add(auraMesh)

        // Subtle biotech-lattice wireframe skin
        const wireMesh = new THREE.Mesh(mesh.geometry, wireMat)
        wireMesh.scale.setScalar(1.004)
        mesh.add(wireMesh)
      }

      // Compute bounds on raw geometry & center cleanly inside the sacred halo
      gltfScene.updateMatrixWorld(true)
      const box = new THREE.Box3().setFromObject(gltfScene)
      const size = box.getSize(new THREE.Vector3())
      const center = box.getCenter(new THREE.Vector3())
      gltfScene.position.sub(center)

      const maxDim = Math.max(size.x, size.y, size.z) || 1
      const targetSize = mode === "relic" ? 4.2 : 3.65
      gltfScene.scale.setScalar(targetSize / maxDim)

      if (mode === "relic") {
        wrapper.position.set(0, 0.02, 0.28)
        wrapper.rotation.x = 0.08
      } else {
        wrapper.position.set(0, -0.06, 0.14)
        wrapper.rotation.y = 0.62
      }

      wrapper.add(gltfScene)
      return wrapper
    }

    const showSpecimen = (mode: SpecimenMode) => {
      for (const key of ["relic", "guardian"] as const) {
        const grp = loadedModels[key]
        if (grp) grp.visible = key === mode
      }
      innerCore.visible = mode === "relic"
      if (!loadedModels[mode]) {
        setLoading(true)
        const url = mode === "relic"
          ? `${import.meta.env.BASE_URL}models/ram-skull-with-horns.glb`
          : `${import.meta.env.BASE_URL}models/bighorn-sheep.glb`
        loader.load(
          url,
          (gltf) => {
            if (disposed) return
            const prepared = prepareModel(gltf.scene, mode)
            prepared.visible = specimenRef.current === mode
            loadedModels[mode] = prepared
            specimenPivot.add(prepared)
            if (specimenRef.current === mode) setLoading(false)
          },
          undefined,
          (err) => {
            console.error("[SheepMonument3D] GLB load failed:", url, err)
            if (!disposed) setLoading(false)
          },
        )
      } else {
        setLoading(false)
      }
    }

    switchFnRef.current = showSpecimen
    showSpecimen("relic")

    // ===== Precision Sacred Halo & Counter-Rotating Astrolabe =====
    const haloGroup = new THREE.Group()
    haloGroup.position.set(0, 0.05, -0.88)
    monument.add(haloGroup)

    const arcLen = (Math.PI * 2) / 3 - 0.18
    for (let s = 0; s < 3; s++) {
      const startAngle = s * ((Math.PI * 2) / 3) + 0.09
      const segOuter = new THREE.Mesh(new THREE.TorusGeometry(2.22, 0.048, 20, 72, arcLen), gunmetalTitanium)
      segOuter.rotation.z = startAngle
      haloGroup.add(segOuter)

      const segGold = new THREE.Mesh(new THREE.TorusGeometry(2.155, 0.011, 10, 72, arcLen), moltenGold)
      segGold.rotation.z = startAngle
      haloGroup.add(segGold)
    }

    const astrolabeGroup = new THREE.Group()
    astrolabeGroup.position.set(0, 0.04, -0.42)
    astrolabeGroup.rotation.x = 0.36
    astrolabeGroup.rotation.y = -0.22
    monument.add(astrolabeGroup)

    astrolabeGroup.add(new THREE.Mesh(new THREE.TorusGeometry(2.64, 0.009, 12, 128), brushedPlatinum))
    const tickGeo = new THREE.BoxGeometry(0.011, 0.086, 0.011)
    for (let k = 0; k < 54; k++) {
      const ang = (k / 54) * Math.PI * 2
      const tick = new THREE.Mesh(tickGeo, k % 6 === 0 ? moltenGold : brushedPlatinum)
      tick.position.set(Math.cos(ang) * 2.64, Math.sin(ang) * 2.64, 0)
      tick.rotation.z = ang + Math.PI / 2
      if (k % 6 === 0) tick.scale.set(1.5, 1.65, 1.5)
      astrolabeGroup.add(tick)
    }

    // Secondary inclined golden-hairline orbital ring + 4 sculpted floating titanium arc blades
    const inclinedOrbitGroup = new THREE.Group()
    inclinedOrbitGroup.position.set(0, 0.02, -0.18)
    inclinedOrbitGroup.rotation.x = -0.58
    inclinedOrbitGroup.rotation.y = 0.42
    monument.add(inclinedOrbitGroup)

    inclinedOrbitGroup.add(
      new THREE.Mesh(
        new THREE.TorusGeometry(2.5, 0.0055, 10, 128),
        new THREE.MeshStandardMaterial({
          color: 0xf0ca80,
          emissive: 0xd49b44,
          emissiveIntensity: 0.9,
          metalness: 0.9,
          roughness: 0.2,
          transparent: true,
          opacity: 0.72,
        }),
      ),
    )

    for (let a = 0; a < 4; a++) {
      const start = a * (Math.PI / 2) + 0.25
      const blade = new THREE.Mesh(
        new THREE.TorusGeometry(2.5, 0.022, 12, 32, 0.34),
        a % 2 === 0 ? gunmetalTitanium : brushedPlatinum,
      )
      blade.rotation.z = start
      inclinedOrbitGroup.add(blade)

      const bead = new THREE.Mesh(new THREE.OctahedronGeometry(0.048, 0), moltenGold)
      const beadAng = start + 0.17
      bead.position.set(Math.cos(beadAng) * 2.5, Math.sin(beadAng) * 2.5, 0)
      inclinedOrbitGroup.add(bead)
    }

    // Richer sculpted orbiting ML-DSA-65 lattice matter (14 varied crystals, shards & micro-rings)
    const orbitNodesGroup = new THREE.Group()
    monument.add(orbitNodesGroup)
    const octGeo = new THREE.OctahedronGeometry(0.068, 0)
    const icoGeo = new THREE.IcosahedronGeometry(0.052, 0)
    const ringletGeo = new THREE.TorusGeometry(0.068, 0.011, 10, 24)
    const orbitNodes: Array<{ mesh: THREE.Mesh; radius: number; speed: number; phase: number; tilt: number; yOff: number; spin: number }> = []
    for (let n = 0; n < 14; n++) {
      const geo = n % 3 === 0 ? octGeo : n % 3 === 1 ? icoGeo : ringletGeo
      const mat = n % 3 === 0 ? moltenGold : n % 3 === 1 ? brushedPlatinum : gunmetalTitanium
      const mesh = new THREE.Mesh(geo, mat)
      const s = 0.55 + (n % 4) * 0.22
      mesh.scale.set(s, n % 3 === 0 ? s * 1.42 : s, s)
      orbitNodesGroup.add(mesh)
      orbitNodes.push({
        mesh,
        radius: 2.15 + (n % 4) * 0.32,
        speed: (n % 2 === 0 ? 1 : -1) * (0.14 + (n % 5) * 0.048),
        phase: (n / 14) * Math.PI * 2,
        tilt: 0.22 + (n % 4) * 0.24,
        yOff: -0.78 + (n / 13) * 1.56,
        spin: 0.55 + (n % 4) * 0.28,
      })
    }

    const outerLattice = new THREE.Mesh(
      new THREE.IcosahedronGeometry(3.02, 2),
      new THREE.MeshBasicMaterial({ color: 0xffffff, wireframe: true, transparent: true, opacity: 0.045 }),
    )
    outerLattice.position.set(0, 0.04, -0.58)
    monument.add(outerLattice)

    // Dual-layer quantum stardust: tight golden orbital belt + wider silver-gold cosmic dust (460 motes)
    const dustCount = 460
    const dustPos = new Float32Array(dustCount * 3)
    const dustCol = new Float32Array(dustCount * 3)
    const cWhite = new THREE.Color(0xffffff)
    const cGold = new THREE.Color(0xf4ce84)
    const cSilver = new THREE.Color(0xd6deff)
    for (let i = 0; i < dustCount; i++) {
      const isBelt = i < 240
      if (isBelt) {
        // Swirling golden-titanium orbital dust belt hugging the halo plane
        const r = 1.9 + Math.random() * 1.35
        const ang = Math.random() * Math.PI * 2
        const spreadY = (Math.random() - 0.5) * 1.35
        const spreadZ = (Math.random() - 0.5) * 1.45 - 0.35
        dustPos[i * 3] = Math.cos(ang) * r
        dustPos[i * 3 + 1] = Math.sin(ang) * r * 0.78 + spreadY * 0.28
        dustPos[i * 3 + 2] = Math.sin(ang) * 0.85 + spreadZ
        const c = Math.random() > 0.35 ? cGold : cWhite
        dustCol[i * 3] = c.r
        dustCol[i * 3 + 1] = c.g
        dustCol[i * 3 + 2] = c.b
      } else {
        const r = 2.0 + Math.random() * 3.5
        const theta = Math.random() * Math.PI * 2
        const phi = Math.acos(2 * Math.random() - 1)
        dustPos[i * 3] = r * Math.sin(phi) * Math.cos(theta)
        dustPos[i * 3 + 1] = r * Math.cos(phi) * 0.85
        dustPos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta) - 0.45
        const c = Math.random() > 0.5 ? cSilver : cGold
        dustCol[i * 3] = c.r
        dustCol[i * 3 + 1] = c.g
        dustCol[i * 3 + 2] = c.b
      }
    }
    const dustGeo = new THREE.BufferGeometry()
    dustGeo.setAttribute("position", new THREE.BufferAttribute(dustPos, 3))
    dustGeo.setAttribute("color", new THREE.BufferAttribute(dustCol, 3))
    const dust = new THREE.Points(
      dustGeo,
      new THREE.PointsMaterial({
        size: 0.03,
        vertexColors: true,
        transparent: true,
        opacity: 0.64,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    )
    monument.add(dust)

    // ===== Pointer Parallax & 360° Drag-to-Inspect =====
    let pointerX = 0
    let pointerY = 0
    let dragging = false
    let lastX = 0
    let lastY = 0
    let dragOffsetY = 0
    let dragOffsetX = 0

    const onPointerMove = (e: PointerEvent) => {
      const rect = container.getBoundingClientRect()
      pointerX = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1
      pointerY = ((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1
      if (dragging) {
        dragOffsetY += (e.clientX - lastX) * 0.009
        dragOffsetX = Math.max(-0.55, Math.min(0.55, dragOffsetX + (e.clientY - lastY) * 0.006))
        lastX = e.clientX
        lastY = e.clientY
      }
    }
    const onPointerDown = (e: PointerEvent) => {
      dragging = true
      lastX = e.clientX
      lastY = e.clientY
      container.setPointerCapture?.(e.pointerId)
    }
    const onPointerUp = (e: PointerEvent) => {
      dragging = false
      container.releasePointerCapture?.(e.pointerId)
    }

    container.addEventListener("pointermove", onPointerMove)
    container.addEventListener("pointerdown", onPointerDown)
    window.addEventListener("pointerup", onPointerUp)

    const onResize = () => {
      if (!container) return
      width = container.clientWidth || 560
      height = container.clientHeight || 560
      camera.aspect = width / height
      camera.updateProjectionMatrix()
      renderer.setSize(width, height)
    }
    const ro = new ResizeObserver(onResize)
    ro.observe(container)

    const clock = new THREE.Clock()
    let rafId = 0

    const animate = () => {
      rafId = requestAnimationFrame(animate)
      const t = clock.getElapsedTime()
      glowMat.uniforms.uTime.value = t
      scanTimeUniform.value = t

      specimenPivot.position.y = Math.sin(t * 0.85) * 0.065
      if (!dragging) {
        dragOffsetY *= 0.985
        dragOffsetX *= 0.96
      }

      const baseYaw = specimenRef.current === "relic" ? -0.16 : -0.1
      const targetRotY = baseYaw + Math.sin(t * 0.34) * 0.2 + pointerX * 0.26 + dragOffsetY
      const targetRotX = 0.04 + Math.cos(t * 0.45) * 0.04 + pointerY * 0.13 + dragOffsetX
      specimenPivot.rotation.y += (targetRotY - specimenPivot.rotation.y) * 0.055
      specimenPivot.rotation.x += (targetRotX - specimenPivot.rotation.x) * 0.055

      innerCore.rotation.y = t * 0.65
      innerCore.rotation.x = t * 0.4
      coreDiamond.scale.setScalar(0.92 + 0.1 * Math.sin(t * 1.9))
      innerRelicLight.intensity = 5.2 + 1.6 * Math.sin(t * 1.9)

      haloGroup.rotation.z = t * 0.085
      astrolabeGroup.rotation.z = -t * 0.13
      astrolabeGroup.rotation.y = -0.22 + Math.sin(t * 0.25) * 0.1 + pointerX * 0.08
      inclinedOrbitGroup.rotation.z = t * 0.16
      inclinedOrbitGroup.rotation.y = 0.42 + Math.cos(t * 0.22) * 0.12 - pointerX * 0.09
      outerLattice.rotation.y = t * 0.038
      outerLattice.rotation.x = t * 0.022

      for (const node of orbitNodes) {
        const a = t * node.speed + node.phase
        node.mesh.position.set(
          Math.cos(a) * node.radius,
          node.yOff + Math.sin(a * 1.4) * 0.28,
          Math.sin(a) * node.radius * Math.cos(node.tilt) - 0.25,
        )
        node.mesh.rotation.y = t * node.spin + node.phase
        node.mesh.rotation.x = t * (node.spin * 0.6)
      }

      dust.rotation.y = t * 0.032 + pointerX * 0.05
      dust.rotation.x = pointerY * 0.03

      renderer.render(scene, camera)
    }

    animate()

    return () => {
      disposed = true
      cancelAnimationFrame(rafId)
      ro.disconnect()
      container.removeEventListener("pointermove", onPointerMove)
      container.removeEventListener("pointerdown", onPointerDown)
      window.removeEventListener("pointerup", onPointerUp)
      renderer.dispose()
      envMap.dispose()
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement)
      }
    }
  }, [])

  return (
    <div className="sheep-stage" data-testid="sheep-3d-stage" aria-label="Ovis Sacra 3D Biotech-Theology Monument">
      <div className="sheep-canvas-mount" ref={mountRef} />
      {loading && (
        <div className="sheep-loading mono">{zh ? "加载高精度 3D 雕塑…" : "LOADING 3D RELIC…"}</div>
      )}
      <div className="sheep-hud sheep-hud-tl mono">
        <span className="sheep-hud-line" />
        <span>{specimen === "relic" ? "OVIS RELIC · X LAYER" : "OVIS GUARDIAN · X LAYER"}</span>
      </div>
      <div className="sheep-switch" role="tablist" aria-label={zh ? "切换 3D 形态" : "Switch 3D form"}>
        <button
          type="button"
          className={specimen === "relic" ? "on" : ""}
          data-testid="switch-sheep-relic"
          onClick={() => handleSwitch("relic")}
        >
          {zh ? "圣格遗物" : "Relic"}
        </button>
        <button
          type="button"
          className={specimen === "guardian" ? "on" : ""}
          data-testid="switch-sheep-guardian"
          onClick={() => handleSwitch("guardian")}
        >
          {zh ? "圣域盘羊" : "Guardian"}
        </button>
      </div>
      <div className="sheep-hud sheep-hud-br mono">
        <span>X LAYER · ML-DSA-65 · {blockHeight ? `#${blockHeight}` : "FIPS 204"}</span>
        <span className="sheep-hud-hint">{zh ? "拖拽 360° 观赏" : "DRAG 360°"}</span>
      </div>
    </div>
  )
}

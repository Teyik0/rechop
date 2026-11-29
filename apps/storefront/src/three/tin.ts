import {
  ACESFilmicToneMapping,
  AmbientLight,
  BackSide,
  CanvasTexture,
  CircleGeometry,
  Color,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  LatheGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  PCFShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  RepeatWrapping,
  Scene,
  ShadowMaterial,
  SphereGeometry,
  SRGBColorSpace,
  Vector2,
  Vector3,
  WebGLRenderer,
} from "three";

export interface Label {
  accent: string;
  meta: string;
  name: string;
  no: string;
}

export type Layout = "hero" | "trio";

const canvas2d = (width: number, height: number) => {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("2D canvas unavailable");
  }
  return { canvas, ctx };
};

const brushedRoughness = () => {
  const { canvas, ctx } = canvas2d(1024, 64);
  ctx.fillStyle = "#808080";
  ctx.fillRect(0, 0, 1024, 64);
  for (let i = 0; i < 2600; i += 1) {
    const v = 110 + Math.random() * 60;
    ctx.fillStyle = `rgba(${v},${v},${v},.35)`;
    ctx.fillRect(Math.random() * 1024, 0, 1 + Math.random(), 64);
  }
  const texture = new CanvasTexture(canvas);
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  return texture;
};

const studio = (renderer: WebGLRenderer) => {
  const scene = new Scene();
  scene.add(
    new Mesh(
      new SphereGeometry(20, 32, 16),
      new MeshBasicMaterial({ color: 0x3c_3c_3b, side: BackSide }),
    ),
  );
  const panels: [number, number, [number, number, number], number][] = [
    [12, 4, [0, 12, 2], 3],
    [2.2, 14, [-11, 3, 4], 7],
    [1.4, 14, [11, 3, -1], 5],
    [6, 10, [6, 3, 12], 1.6],
    [16, 3, [0, 0.5, -14], 1.2],
  ];
  for (const [width, height, [x, y, z], k] of panels) {
    const panel = new Mesh(
      new PlaneGeometry(width, height),
      new MeshBasicMaterial({ color: new Color(k, k, k), side: DoubleSide }),
    );
    panel.position.set(x, y, z);
    panel.lookAt(0, 1, 0);
    scene.add(panel);
  }
  return new PMREMGenerator(renderer).fromScene(scene, 0.035).texture;
};

const labelTexture = ({ accent, meta, name, no }: Label) => {
  const { canvas, ctx } = canvas2d(2304, 800);
  ctx.fillStyle = "#F4F2ED";
  ctx.fillRect(0, 0, 2304, 800);
  for (let i = 0; i < 9000; i += 1) {
    ctx.fillStyle = `rgba(0,0,0,${Math.random() * 0.025})`;
    ctx.fillRect(Math.random() * 2304, Math.random() * 800, 2, 2);
  }
  ctx.fillStyle = "#1A1A18";
  ctx.fillRect(560, 70, 1184, 2);
  ctx.fillRect(560, 728, 1184, 2);
  ctx.textAlign = "center";
  ctx.font = "500 30px 'Hanken Grotesk'";
  ctx.fillText("S P I C E   W O R L D", 1152, 140);
  ctx.fillText(meta, 1152, 640);
  ctx.font = "400 84px 'Hanken Grotesk'";
  ctx.fillText(name, 1152, 520);
  ctx.fillStyle = accent;
  ctx.font = "300 240px 'Hanken Grotesk'";
  ctx.fillText(no, 1152, 400);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
};

const peppercorn = () => {
  const geometry = new IcosahedronGeometry(1, 3);
  const { position } = geometry.attributes;
  if (!position) {
    return geometry;
  }
  const v = new Vector3();
  for (let i = 0; i < position.count; i += 1) {
    v.fromBufferAttribute(position, i).normalize();
    const wrinkle =
      Math.sin(v.x * 11 + 1) *
        Math.sin(v.y * 13 + 2) *
        Math.sin(v.z * 12) *
        0.09 +
      Math.sin(v.x * 23 + v.y * 19) * 0.03;
    v.multiplyScalar(1 + wrinkle);
    position.setXYZ(i, v.x, v.y, v.z);
  }
  geometry.computeVertexNormals();
  return geometry;
};

const DRIED = ["#2a0a08", "#3a0f0b", "#46120d", "#220806"];

const peppercorns = (
  count: number,
  place: (o: Object3D, i: number) => void,
) => {
  const mesh = new InstancedMesh(
    peppercorn(),
    new MeshStandardMaterial({ roughness: 0.7, envMapIntensity: 0.35 }),
    count,
  );
  const dummy = new Object3D();
  const color = new Color();
  for (let i = 0; i < count; i += 1) {
    place(dummy, i);
    dummy.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
    mesh.setColorAt(i, color.set(DRIED[i % DRIED.length] ?? "#2a0a08"));
  }
  mesh.castShadow = true;
  return mesh;
};

const lathe = (points: [number, number][], material: MeshStandardMaterial) =>
  new Mesh(
    new LatheGeometry(
      points.map(([x, y]) => new Vector2(x, y)),
      160,
    ),
    material,
  );

const tin = (label: Label) => {
  const metal = new MeshStandardMaterial({
    color: 0xd6_d6_d2,
    metalness: 1,
    roughness: 0.24,
    roughnessMap: brushedRoughness(),
  });
  const body = lathe(
    [
      [0, 0],
      [0.93, 0],
      [0.975, 0.012],
      [0.998, 0.045],
      [1, 0.09],
      [1, 2.1],
      [0.992, 2.13],
      [0.985, 2.2],
      [0, 2.2],
    ],
    metal,
  );
  const lid = lathe(
    [
      [1.012, 0],
      [1.022, 0.008],
      [1.024, 0.03],
      [1.024, 0.47],
      [1.016, 0.5],
      [0.995, 0.516],
      [0.96, 0.52],
      [0, 0.52],
    ],
    metal,
  );
  lid.position.y = 2.06;
  const arc = 3.5;
  const paper = new Mesh(
    new CylinderGeometry(1.004, 1.004, 1.2, 160, 1, true, -arc / 2, arc),
    new MeshStandardMaterial({ map: labelTexture(label), roughness: 0.82 }),
  );
  paper.position.y = 1.02;
  const group = new Group().add(body, lid, paper);
  group.traverse((child) => {
    child.castShadow = true;
  });
  return group;
};

const contactShadow = (width: number, depth: number) => {
  const { canvas, ctx } = canvas2d(256, 256);
  const gradient = ctx.createRadialGradient(128, 128, 40, 128, 128, 128);
  gradient.addColorStop(0, "rgba(0,0,0,.55)");
  gradient.addColorStop(0.55, "rgba(0,0,0,.18)");
  gradient.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 256, 256);
  const blob = new Mesh(
    new PlaneGeometry(width, depth),
    new MeshBasicMaterial({
      map: new CanvasTexture(canvas),
      transparent: true,
      depthWrite: false,
    }),
  );
  blob.rotation.x = -Math.PI / 2;
  blob.position.y = 0.003;
  return blob;
};

const SHOTS = {
  hero: {
    fov: 22,
    height: 926,
    position: [0, 2.6, 11.5],
    target: [0, 1.25, 0],
    width: 1440,
  },
  trio: {
    fov: 25,
    height: 840,
    position: [0, 3.4, 15],
    target: [0, 1.15, 0],
    width: 1300,
  },
} as const;

const compose = (scene: Scene, layout: Layout, labels: Label[]) => {
  if (layout === "hero") {
    const [label] = labels;
    if (!label) {
      return;
    }
    const single = tin(label);
    single.rotation.y = -0.22;
    scene.add(
      single,
      contactShadow(2.9, 2.9),
      peppercorns(22, (o) => {
        const angle = Math.random() * Math.PI * 2;
        const distance = 1.35 + Math.random() * 1.2;
        o.position.set(
          Math.cos(angle) * distance,
          0.08,
          Math.sin(angle) * distance * 0.8 + 0.5,
        );
        o.scale.setScalar(0.075 + Math.random() * 0.02);
      }),
    );
    return;
  }
  const slots = [
    [-2.2, 0.4],
    [0, -0.3],
    [2.2, 0.4],
  ] as const;
  labels.slice(0, 3).forEach((label, i) => {
    const [x, z] = slots[i] ?? [0, 0];
    const t = tin(label);
    t.position.set(x, 0, z);
    t.rotation.y = -x * 0.08;
    scene.add(t);
  });
  scene.add(contactShadow(7.5, 3.8));
};

export const renderTins = async (labels: Label[], layout: Layout) => {
  await document.fonts.load("300 40px 'Hanken Grotesk'");
  const shot = SHOTS[layout];
  const renderer = new WebGLRenderer({
    alpha: true,
    antialias: true,
    preserveDrawingBuffer: true,
  });
  renderer.setSize(shot.width, shot.height, false);
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.95;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;

  const scene = new Scene();
  scene.environment = studio(renderer);
  const key = new DirectionalLight(0xff_ff_ff, 1.1);
  key.position.set(-3, 9, 4);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.radius = 6;
  key.shadow.bias = -0.0004;
  Object.assign(key.shadow.camera, { left: -4, bottom: -4, right: 4, top: 4 });
  const floor = new Mesh(
    new CircleGeometry(20, 48),
    new ShadowMaterial({ opacity: 0.12 }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(key, new AmbientLight(0xff_ff_ff, 0.15), floor);
  compose(scene, layout, labels);

  const camera = new PerspectiveCamera(
    shot.fov,
    shot.width / shot.height,
    0.1,
    100,
  );
  camera.position.fromArray(shot.position);
  camera.lookAt(new Vector3().fromArray(shot.target));
  renderer.render(scene, camera);

  const blob = await new Promise<Blob | null>((resolve) =>
    renderer.domElement.toBlob(resolve, "image/webp", 0.9),
  );
  renderer.dispose();
  renderer.forceContextLoss();
  if (!blob) {
    throw new Error("3D render failed");
  }
  return blob;
};

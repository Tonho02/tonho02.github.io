// Visualizador 3D (IFC / GLB / GLTF / ZIP) para celular.
// Procura o modelo mais recente na pasta do projeto no GitHub e abre direto.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const REPO = 'Tonho02/tonho02.github.io';
const BRANCH = 'main';
const EXTS = ['ifc', 'ifczip', 'zip', 'glb', 'gltf'];
const LIBS = new URL('./libs/', import.meta.url);

const cfg = window.PROJETO;
const $ = (id) => document.getElementById(id);
const status = (t) => { $('status').textContent = t; $('status').hidden = !t; };
const ext = (n) => n.split('.').pop().toLowerCase();

// ---------- cena ----------
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.localClippingEnabled = true;
$('cena').appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xe9eef3);
const camera = new THREE.PerspectiveCamera(45, 1, 0.05, 5000);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.screenSpacePanning = true;

scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8a80, 2.2));
const sol = new THREE.DirectionalLight(0xffffff, 1.6);
sol.position.set(1, 2, 1.4);
scene.add(sol);

const corte = new THREE.Plane(new THREE.Vector3(0, -1, 0), 1e6);
const modelo = new THREE.Group();
scene.add(modelo);
let caixa = new THREE.Box3();

function redimensionar() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', redimensionar);
redimensionar();
renderer.setAnimationLoop(() => { controls.update(); renderer.render(scene, camera); });

function enquadrar() {
  caixa = new THREE.Box3().setFromObject(modelo);
  if (caixa.isEmpty()) return;
  const c = caixa.getCenter(new THREE.Vector3());
  const r = caixa.getBoundingSphere(new THREE.Sphere()).radius;
  const d = r / Math.sin((camera.fov * Math.PI) / 360) * 1.05;
  camera.near = Math.max(r / 1000, 0.01);
  camera.far = r * 50;
  camera.updateProjectionMatrix();
  camera.position.copy(c).add(new THREE.Vector3(1, 0.8, 1.2).normalize().multiplyScalar(d));
  controls.target.copy(c);
  controls.update();
  sol.position.copy(c).add(new THREE.Vector3(r, r * 2, r * 1.4));
  sol.target.position.copy(c);
  sol.target.updateMatrixWorld();
}

function aplicarCorte() {
  const v = Number($('corte').value) / 100;
  corte.constant = v >= 1 ? 1e6 : caixa.min.y + (caixa.max.y - caixa.min.y) * v;
}

function prepararMateriais() {
  modelo.traverse((o) => {
    if (!o.isMesh) return;
    const ms = Array.isArray(o.material) ? o.material : [o.material];
    ms.forEach((m) => { m.clippingPlanes = [corte]; m.side = THREE.DoubleSide; });
  });
}

// ---------- encontrar o arquivo mais recente ----------
async function api(caminho) {
  const r = await fetch(`https://api.github.com/repos/${REPO}/${caminho}`, { cache: 'no-store' });
  if (!r.ok) throw new Error(`GitHub respondeu ${r.status}`);
  return r.json();
}

async function encontrarModelo() {
  const lista = await api(`contents/${cfg.pasta}?ref=${BRANCH}`);
  const arquivos = lista.filter((f) => f.type === 'file' && EXTS.includes(ext(f.name)));
  if (!arquivos.length) return null;
  const comData = await Promise.all(arquivos.map(async (f) => {
    const [c] = await api(`commits?path=${encodeURIComponent(f.path)}&sha=${BRANCH}&per_page=1`);
    return { ...f, commit: c.sha, data: new Date(c.commit.committer.date) };
  }));
  comData.sort((a, b) => b.data - a.data);
  const m = comData[0];
  // URL fixada no commit: sempre a versão exata, sem cache velho
  m.url = `https://raw.githubusercontent.com/${REPO}/${m.commit}/${m.path.split('/').map(encodeURIComponent).join('/')}`;
  return m;
}

async function baixar(url, nome) {
  const r = await fetch(url, { cache: 'no-store' });
  if (!r.ok) throw new Error(`Não consegui baixar ${nome} (${r.status})`);
  const total = Number(r.headers.get('content-length')) || 0;
  const leitor = r.body.getReader();
  const partes = [];
  let lido = 0;
  for (;;) {
    const { done, value } = await leitor.read();
    if (done) break;
    partes.push(value);
    lido += value.length;
    status(`Baixando ${nome}… ${(lido / 1048576).toFixed(1)} MB${total ? ` de ${(total / 1048576).toFixed(1)} MB` : ''}`);
  }
  const buf = new Uint8Array(lido);
  let p = 0;
  for (const parte of partes) { buf.set(parte, p); p += parte.length; }
  return buf;
}

// ---------- leitores ----------
async function abrirGLB(dados) {
  const gltf = await new GLTFLoader().parseAsync(dados.buffer, '');
  modelo.add(gltf.scene);
}

async function abrirIFC(dados) {
  status('Lendo o IFC…');
  const WebIFC = await import(new URL('web-ifc/web-ifc-api.js', LIBS).href);
  const ifc = new WebIFC.IfcAPI();
  ifc.SetWasmPath(new URL('web-ifc/', LIBS).href, true);
  await ifc.Init();
  const id = ifc.OpenModel(dados, { COORDINATE_TO_ORIGIN: true });
  const materiais = new Map();
  const mat = (c) => {
    const k = `${c.x},${c.y},${c.z},${c.w}`;
    if (!materiais.has(k)) {
      materiais.set(k, new THREE.MeshLambertMaterial({
        color: new THREE.Color(c.x, c.y, c.z),
        transparent: c.w < 1, opacity: c.w, depthWrite: c.w >= 1,
      }));
    }
    return materiais.get(k);
  };
  ifc.StreamAllMeshes(id, (malha) => {
    const geos = malha.geometries;
    for (let i = 0; i < geos.size(); i++) {
      const pg = geos.get(i);
      const g = ifc.GetGeometry(id, pg.geometryExpressID);
      const v = ifc.GetVertexArray(g.GetVertexData(), g.GetVertexDataSize());
      const idx = ifc.GetIndexArray(g.GetIndexData(), g.GetIndexDataSize());
      const geo = new THREE.BufferGeometry();
      const inter = new THREE.InterleavedBuffer(new Float32Array(v), 6);
      geo.setAttribute('position', new THREE.InterleavedBufferAttribute(inter, 3, 0));
      geo.setAttribute('normal', new THREE.InterleavedBufferAttribute(inter, 3, 3));
      geo.setIndex(new THREE.BufferAttribute(new Uint32Array(idx), 1));
      const m = new THREE.Mesh(geo, mat(pg.color));
      m.matrix.fromArray(pg.flatTransformation);
      m.matrixAutoUpdate = false;
      modelo.add(m);
      g.delete();
    }
  });
  ifc.CloseModel(id);
}

async function abrirZIP(dados) {
  status('Descompactando…');
  const { unzipSync } = await import(new URL('fflate/fflate.js', LIBS).href);
  const arqs = unzipSync(dados);
  const nome = Object.keys(arqs).find((n) => ['ifc', 'glb'].includes(ext(n)));
  if (!nome) throw new Error('O ZIP não tem nenhum .ifc ou .glb dentro.');
  return ext(nome) === 'ifc' ? abrirIFC(arqs[nome]) : abrirGLB(arqs[nome]);
}

async function abrir(dados, nome) {
  modelo.clear();
  const e = ext(nome);
  if (e === 'ifc') await abrirIFC(dados);
  else if (e === 'zip' || e === 'ifczip') await abrirZIP(dados);
  else await abrirGLB(dados);
  prepararMateriais();
  enquadrar();
  aplicarCorte();
}

// ---------- início ----------
async function iniciar() {
  document.title = `${cfg.nome} – 3D`;
  $('titulo').textContent = cfg.nome;
  try {
    status('Procurando a versão mais recente…');
    const m = await encontrarModelo();
    if (!m) {
      status(`Ainda não há modelo na pasta ${cfg.pasta}. Envie um .ifc, .glb ou .zip para ela.`);
      return;
    }
    $('versao').textContent = `${m.name} · atualizado em ${m.data.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}`;
    const dados = await baixar(m.url, m.name);
    await abrir(dados, m.name);
    status('');
  } catch (err) {
    console.error(err);
    status(`Erro: ${err.message}`);
  }
}

$('reset').onclick = enquadrar;
$('corte').oninput = aplicarCorte;
$('recarregar').onclick = () => location.reload();
$('tela').onclick = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.());
iniciar();

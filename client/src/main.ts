import * as THREE from 'three';
import { Client, Room } from '@colyseus/sdk';
import './styles.css';

type PlayerView = { sessionId: string; name: string; x: number; z: number; color: number; ready: boolean; y: number };
type RoomStateLike = {
  players: Map<string, any>;
  phase: string;
  timeLeft: number;
  hostId: string;
};

const SERVER_URL = import.meta.env.VITE_SERVER_URL || `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.hostname}:2567`;
const client = new Client(SERVER_URL);

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const menu = $('menu');
const lobby = $('lobby');
const gameHud = $('game-hud');
const mobileControls = $('mobile-controls');
const desktopHint = $('desktop-hint');
const nameInput = $('player-name') as HTMLInputElement;
const codeInput = $('room-code') as HTMLInputElement;
const menuError = $('menu-error');
const connectionDot = $('connection-dot');
const connectionText = $('connection-text');
const playersList = $('players-list');
const activeCode = $('active-code');
const playerCount = $('player-count');
const readyButton = $('ready-button') as HTMLButtonElement;
const startButton = $('start-game') as HTMLButtonElement;
const lobbyMessage = $('lobby-message');
const hudCode = $('hud-code');
const gameStatus = $('game-status');
const toast = $('toast');

let room: Room<RoomStateLike> | null = null;
let mySessionId = '';
let currentCode = '';
let isHost = false;
let ready = false;
let phase = 'lobby';
let lastInputSend = 0;
let inputX = 0;
let inputZ = 0;
let jumpQueued = false;
let joystickPointer: number | null = null;
let toastTimeout = 0;

const scene = new THREE.Scene();
scene.background = new THREE.Color('#a7d9ff');
scene.fog = new THREE.Fog('#a7d9ff', 22, 62);
const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.1, 150);
camera.position.set(0, 9, 13);
const renderer = new THREE.WebGLRenderer({ canvas: $('game-canvas') as HTMLCanvasElement, antialias: true, alpha: false });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.7));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;

scene.add(new THREE.HemisphereLight(0xe6f4ff, 0x5b477d, 2.0));
const sun = new THREE.DirectionalLight(0xfff1c2, 3.1);
sun.position.set(-7, 14, 8);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
scene.add(sun);

const mat = (color: string, roughness = 0.8) => new THREE.MeshStandardMaterial({ color, roughness });
const floorMat = mat('#4fceaa');
const platformMat = mat('#ffcc62');
const pinkMat = mat('#ff7eaa');
const blueMat = mat('#6f91ff');
const whiteMat = mat('#f5f6ff');
const floor = new THREE.Mesh(new THREE.CylinderGeometry(17, 18, 1, 64), floorMat);
floor.position.y = -0.65;
floor.receiveShadow = true;
scene.add(floor);

function addBox(x:number,y:number,z:number,sx:number,sy:number,sz:number,material:THREE.Material,cast=true) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(sx,sy,sz), material);
  mesh.position.set(x,y,z); mesh.castShadow = cast; mesh.receiveShadow = true; scene.add(mesh); return mesh;
}
function addCylinder(x:number,y:number,z:number,r:number,h:number,material:THREE.Material) {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r,r,h,24), material);
  mesh.position.set(x,y,z); mesh.castShadow = true; scene.add(mesh); return mesh;
}

// A colorful, low-poly party arena built entirely in code.
addBox(0, -0.05, 0, 12, 0.35, 12, mat('#64d9bd'));
for (let i = 0; i < 7; i++) {
  const x = -5.1 + i * 1.7;
  addBox(x, 0.35, -4.8, 1.35, 0.35, 1.35, i % 2 ? pinkMat : platformMat);
  addBox(x, 0.35, 4.8, 1.35, 0.35, 1.35, i % 2 ? blueMat : platformMat);
}
for (let i = 0; i < 5; i++) {
  const z = -4 + i * 2;
  addBox(-5.1, 0.4, z, 0.7, 0.45, 0.7, pinkMat);
  addBox(5.1, 0.4, z, 0.7, 0.45, 0.7, blueMat);
}
// Decorative candy-colored columns
for (let i = 0; i < 12; i++) {
  const a = i / 12 * Math.PI * 2;
  const x = Math.cos(a) * 10.7, z = Math.sin(a) * 10.7;
  addCylinder(x, 0.7, z, 0.28, 1.4, i % 2 ? pinkMat : platformMat);
  const ball = new THREE.Mesh(new THREE.SphereGeometry(0.45, 16, 12), i % 3 ? blueMat : pinkMat);
  ball.position.set(x, 1.65, z); ball.castShadow = true; scene.add(ball);
}
// A rotating obstacle in the center
const spinner = new THREE.Group();
spinner.position.set(0, 0.75, 0);
const bar = new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.22, 0.38), pinkMat);
bar.castShadow = true; spinner.add(bar);
const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.5,0.5,0.45,24), platformMat);
hub.castShadow = true; spinner.add(hub); scene.add(spinner);

// Sky decorations
for (let i=0;i<20;i++) {
  const cloud = new THREE.Mesh(new THREE.SphereGeometry(0.45 + Math.random()*0.45, 12, 8), whiteMat);
  cloud.position.set((Math.random()-.5)*42, 5+Math.random()*10, (Math.random()-.5)*42);
  cloud.scale.set(1.8,0.7,1); scene.add(cloud);
}

const avatarColors = [0xffcc58,0xff719e,0x6d9bff,0x62e0b5,0xb78cff,0xff935b,0x66dce8,0xe5ecff];
const avatars = new Map<string, THREE.Group>();
const avatarLabels = new Map<string, THREE.Sprite>();
const playerData = new Map<string, PlayerView>();
const nameCanvas = document.createElement('canvas');
function makeLabel(text:string) {
  const canvas = document.createElement('canvas');
  canvas.width = 256; canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = 'rgba(18,22,48,.82)';
  ctx.beginPath(); ctx.roundRect(8, 6, 240, 52, 18); ctx.fill();
  ctx.font = 'bold 26px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff'; ctx.fillText(text.slice(0,18), 128, 32);
  const texture = new THREE.CanvasTexture(canvas);
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false }));
  sprite.scale.set(2.2,0.55,1); return sprite;
}
function createAvatar(id:string, color:number, name:string) {
  const group = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.42,0.55,4,8), new THREE.MeshStandardMaterial({color, roughness:0.55}));
  body.position.y = 0.8; body.castShadow = true; group.add(body);
  const face = new THREE.Mesh(new THREE.SphereGeometry(0.31,16,12), mat('#ffe0bd'));
  face.position.set(0,1.43,0.05); face.castShadow = true; group.add(face);
  const eyeMat = mat('#252542');
  for (const ex of [-0.11,0.11]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.035,8,8),eyeMat);
    eye.position.set(ex,1.46,0.33); group.add(eye);
  }
  const footMat = mat('#fff4df');
  for (const fx of [-0.22,0.22]) {
    const foot = new THREE.Mesh(new THREE.SphereGeometry(0.16,10,8),footMat);
    foot.scale.set(1,0.55,1.4); foot.position.set(fx,0.17,0.05); group.add(foot);
  }
  const label = makeLabel(name);
  label.position.y = 2.25; group.add(label);
  scene.add(group); avatars.set(id,group); avatarLabels.set(id,label);
  return group;
}
function updateAvatar(id:string, p:PlayerView) {
  let group = avatars.get(id);
  if (!group) group = createAvatar(id,p.color || avatarColors[avatars.size % avatarColors.length],p.name || 'لاعب');
  group.position.x = THREE.MathUtils.lerp(group.position.x,p.x,0.38);
  group.position.z = THREE.MathUtils.lerp(group.position.z,p.z,0.38);
  group.position.y = THREE.MathUtils.lerp(group.position.y,p.y || 0,0.38);
  const label = avatarLabels.get(id);
  if (label && label.userData.name !== p.name) {
    group.remove(label);
    const newLabel = makeLabel(p.name);
    newLabel.position.y = 2.25; group.add(newLabel);
    avatarLabels.set(id,newLabel); newLabel.userData.name=p.name;
  }
}
function removeAvatar(id:string) {
  const g=avatars.get(id); if(g){scene.remove(g);g.traverse(o=>{if(o instanceof THREE.Mesh){o.geometry.dispose(); if(Array.isArray(o.material))o.material.forEach(m=>m.dispose());else o.material.dispose();}})}
  avatars.delete(id); avatarLabels.delete(id); playerData.delete(id);
}

function showToast(message:string) {
  toast.textContent=message; toast.classList.add('show');
  window.clearTimeout(toastTimeout); toastTimeout=window.setTimeout(()=>toast.classList.remove('show'),2300);
}
function setConnection(online:boolean, text:string) {
  connectionDot.classList.toggle('online',online); connectionText.textContent=text;
}
function setMenuError(text:string) { menuError.textContent=text; }
function showLobby() {
  menu.classList.add('hidden'); lobby.classList.remove('hidden');
  gameHud.classList.add('hidden'); mobileControls.classList.add('hidden'); desktopHint.classList.add('hidden');
}
function showGame() {
  menu.classList.add('hidden'); lobby.classList.add('hidden'); gameHud.classList.remove('hidden');
  mobileControls.classList.remove('hidden');
  if (innerWidth >= 760) desktopHint.classList.remove('hidden');
}
function showMenu() {
  menu.classList.remove('hidden'); lobby.classList.add('hidden'); gameHud.classList.add('hidden');
  mobileControls.classList.add('hidden'); desktopHint.classList.add('hidden');
}
function safeName() { return nameInput.value.trim().slice(0,18) || 'لاعب'; }

async function createRoom() {
  setMenuError('');
  try {
    const created = await client.create('party', { name: safeName() }) as Room<RoomStateLike>;
    attachRoom(created);
  } catch (e) {
    console.error(e); setMenuError('تعذر إنشاء الغرفة. تأكد أن الخادم يعمل ثم حاول مجددًا.');
  }
}
async function joinRoom() {
  setMenuError('');
  const code = codeInput.value.trim().toUpperCase();
  if (!code) { setMenuError('اكتب كود الغرفة أولًا.'); return; }
  try {
    const joined = await client.joinById(code, { name: safeName() }) as Room<RoomStateLike>;
    attachRoom(joined);
  } catch (e) {
    console.error(e); setMenuError('لم نتمكن من دخول الغرفة. تحقق من الكود أو جرّب غرفة أخرى.');
  }
}
function attachRoom(newRoom:Room<RoomStateLike>) {
  room = newRoom;
  mySessionId = room.sessionId;
  currentCode = room.roomId;
  isHost = false;
  ready = false;
  setConnection(true,'متصل');
  activeCode.textContent = currentCode.toUpperCase();
  hudCode.textContent = currentCode.toUpperCase();
  showLobby();
  room.onStateChange((state:any) => {
    phase = state.phase || 'lobby';
    isHost = state.hostId === mySessionId;
    gameStatus.textContent = phase === 'playing' ? `الوقت ${Math.ceil(state.timeLeft || 0)} ث` : phase === 'finished' ? 'انتهت الجولة' : 'انتظار اللاعبين';
    startButton.classList.toggle('hidden',!isHost);
    readyButton.classList.toggle('hidden',isHost || phase !== 'lobby');
    if (phase === 'playing') showGame();
    if (phase === 'finished') {
      showGame();
      showToast('انتهت الجولة! استعدوا لجولة جديدة 🎉');
    }
    syncPlayers(state.players);
  });
  room.onMessage('notice',(m:any)=>showToast(m.message || 'تم التحديث'));
  room.onMessage('roomCode',(m:any)=>{
    // The Colyseus room ID is the shareable join code.
    currentCode = m.code || currentCode;
    activeCode.textContent=currentCode.toUpperCase();
    hudCode.textContent=currentCode.toUpperCase();
  });
  room.onLeave(() => {
    setConnection(false,'انقطع الاتصال');
    showToast('انقطع الاتصال بالغرفة');
    room = null;
    showMenu();
  });
  showToast('تم الاتصال بالغرفة 🎉');
}
function syncPlayers(players:any) {
  const entries: Array<[string,any]> = [];
  if (players && typeof players.forEach === 'function') players.forEach((p:any,id:string)=>entries.push([id,p]));
  else if (players && typeof players === 'object') Object.entries(players).forEach(([id,p])=>entries.push([id,p]));
  const seen = new Set<string>();
  entries.forEach(([id,p])=>{
    seen.add(id);
    const view:PlayerView={sessionId:id,name:p.name || 'لاعب',x:Number(p.x)||0,z:Number(p.z)||0,color:Number(p.color)||avatarColors[0],ready:!!p.ready,y:Number(p.y)||0};
    playerData.set(id,view); updateAvatar(id,view);
  });
  [...avatars.keys()].forEach(id=>{if(!seen.has(id))removeAvatar(id)});
  playersList.innerHTML='';
  entries.forEach(([id,p])=>{
    const card=document.createElement('div'); card.className='player-card';
    const dot=document.createElement('span'); dot.className='avatar-dot'; dot.style.backgroundColor='#'+(Number(p.color)||avatarColors[0]).toString(16).padStart(6,'0'); dot.textContent=(p.name||'ل').slice(0,1);
    const nm=document.createElement('span'); nm.textContent=(p.name||'لاعب')+(id===mySessionId?' (أنت)':'');
    card.append(dot,nm);
    if(p.ready) {const r=document.createElement('span');r.className='ready-state';r.textContent='جاهز';card.append(r)}
    playersList.append(card);
  });
  playerCount.textContent=`${entries.length} / 8`;
  lobbyMessage.textContent = isHost ? 'أنت المضيف. ابدأ الجولة عندما يصبح أصحابك جاهزين.' : 'شارك الكود مع أصحابك وانتظر المضيف.';
}

$('create-room').addEventListener('click',()=>void createRoom());
$('join-room').addEventListener('click',()=>void joinRoom());
codeInput.addEventListener('keydown',e=>{if(e.key==='Enter')void joinRoom()});
codeInput.addEventListener('input',()=>{codeInput.value=codeInput.value.toUpperCase().replace(/[^A-Z0-9]/g,'')});
$('copy-code').addEventListener('click',async()=>{
  try{await navigator.clipboard.writeText(currentCode.toUpperCase());showToast('تم نسخ كود الغرفة')}
  catch{showToast(`كود الغرفة: ${currentCode.toUpperCase()}`)}
});
readyButton.addEventListener('click',()=>{if(room){ready=!ready;room.send('ready',{ready});readyButton.textContent=ready?'إلغاء الجاهزية':'أنا جاهز ✓'}});
startButton.addEventListener('click',()=>{if(room)room.send('start')});
async function leaveRoom() { if(room){const r=room;room=null;await r.leave();} avatars.forEach((_,id)=>removeAvatar(id)); showMenu();setConnection(false,'غير متصل'); }
$('leave-room').addEventListener('click',()=>void leaveRoom());
$('hud-menu').addEventListener('click',()=>void leaveRoom());

function setMove(x:number,z:number){inputX=THREE.MathUtils.clamp(x,-1,1);inputZ=THREE.MathUtils.clamp(z,-1,1)}
function queueJump(){jumpQueued=true}
window.addEventListener('keydown',e=>{
  if(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight',' '].includes(e.key))e.preventDefault();
  const k=e.key.toLowerCase();
  if(k==='w'||k==='arrowup')inputZ=-1;
  if(k==='s'||k==='arrowdown')inputZ=1;
  if(k==='a'||k==='arrowleft')inputX=-1;
  if(k==='d'||k==='arrowright')inputX=1;
  if(k===' '||k==='spacebar')queueJump();
});
window.addEventListener('keyup',e=>{
  const k=e.key.toLowerCase();
  if(k==='w'||k==='arrowup'||k==='s'||k==='arrowdown')inputZ=0;
  if(k==='a'||k==='arrowleft'||k==='d'||k==='arrowright')inputX=0;
});
const joystick=$('joystick');
const knob=$('joystick-knob');
joystick.addEventListener('pointerdown',e=>{
  joystickPointer=e.pointerId; joystick.setPointerCapture(e.pointerId); updateJoystick(e);
});
joystick.addEventListener('pointermove',e=>{if(joystickPointer===e.pointerId)updateJoystick(e)});
function updateJoystick(e:PointerEvent){
  const rect=joystick.getBoundingClientRect(); const cx=rect.left+rect.width/2,cy=rect.top+rect.height/2;
  const dx=e.clientX-cx,dy=e.clientY-cy,max=rect.width*0.31,len=Math.hypot(dx,dy),scale=len>max?max/len:1;
  const x=dx*scale,y=dy*scale; knob.style.transform=`translate(${x}px,${y}px)`;setMove(x/max,y/max);
}
function resetJoystick(e:PointerEvent){if(joystickPointer===e.pointerId){joystickPointer=null;knob.style.transform='translate(0,0)';setMove(0,0)}}
joystick.addEventListener('pointerup',resetJoystick);joystick.addEventListener('pointercancel',resetJoystick);
$('jump-button').addEventListener('pointerdown',e=>{e.preventDefault();queueJump()});

const clock=new THREE.Clock();
function animate() {
  requestAnimationFrame(animate);
  const dt=Math.min(clock.getDelta(),0.05);
  spinner.rotation.y += dt*1.25;
  // Camera gently follows the local avatar while in a room.
  const mine=avatars.get(mySessionId);
  if (mine && lobby.classList.contains('hidden')) {
    const target=new THREE.Vector3(mine.position.x+0.5,7.5,mine.position.z+10);
    camera.position.lerp(target,0.035);
    camera.lookAt(mine.position.x,0.5,mine.position.z);
  } else {
    camera.position.lerp(new THREE.Vector3(0,10,15),0.025);
    camera.lookAt(0,0,0);
  }
  if(room && performance.now()-lastInputSend>50) {
    room.send('input',{x:inputX,z:inputZ,jump:jumpQueued});
    jumpQueued=false;lastInputSend=performance.now();
  }
  renderer.render(scene,camera);
}
animate();
window.addEventListener('resize',()=>{
  camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();
  renderer.setSize(innerWidth,innerHeight);renderer.setPixelRatio(Math.min(devicePixelRatio,1.7));
  if(innerWidth>=760 && !gameHud.classList.contains('hidden'))desktopHint.classList.remove('hidden');
  else desktopHint.classList.add('hidden');
});
setConnection(false,'غير متصل');

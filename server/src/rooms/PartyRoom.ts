import { Room, Client } from 'colyseus';
import { Schema, MapSchema, type, filter } from '@colyseus/schema';

const COLORS = [0xffcc58,0xff719e,0x6d9bff,0x62e0b5,0xb78cff,0xff935b,0x66dce8,0xe5ecff];

class PlayerState extends Schema {
  @type('string') name = 'لاعب';
  @type('number') x = 0;
  @type('number') y = 0;
  @type('number') z = 0;
  @type('number') color = COLORS[0];
  @type('boolean') ready = false;
  @type('number') score = 0;
}
class PartyState extends Schema {
  @type({ map: PlayerState }) players = new MapSchema<PlayerState>();
  @type('string') phase = 'lobby';
  @type('number') timeLeft = 0;
  @type('string') hostId = '';
}

export class PartyRoom extends Room {
  maxClients = 8;
  state = new PartyState();
  private elapsed = 0;
  private jumpVelocity = new Map<string, number>();
  private jumpCooldown = new Map<string, number>();

  onCreate() {
    this.setState(this.state);
    this.onMessage('ready', (client, message: { ready?: boolean }) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || this.state.phase !== 'lobby') return;
      player.ready = Boolean(message?.ready);
    });
    this.onMessage('start', (client) => {
      if (client.sessionId !== this.state.hostId) {
        client.send('notice', { message: 'المضيف فقط يستطيع بدء الجولة.' });
        return;
      }
      if (this.state.players.size < 2) {
        client.send('notice', { message: 'تحتاجون إلى لاعبين على الأقل لبدء الجولة.' });
        return;
      }
      this.state.phase = 'playing';
      this.state.timeLeft = 90;
      this.elapsed = 0;
      this.state.players.forEach(p => { p.score = 0; });
      this.broadcast('notice', { message: 'بدأ التحدي! تحركوا نحو الوسط 🎉' });
    });
    this.onMessage('input', (client, message: { x?: number; z?: number; jump?: boolean }) => {
      const p = this.state.players.get(client.sessionId);
      if (!p) return;
      const x = Number(message?.x);
      const z = Number(message?.z);
      const mx = Number.isFinite(x) ? Math.max(-1, Math.min(1, x)) : 0;
      const mz = Number.isFinite(z) ? Math.max(-1, Math.min(1, z)) : 0;
      const length = Math.hypot(mx, mz) || 1;
      const speed = this.state.phase === 'playing' ? 4.2 : 3.2;
      p.x += (mx / length) * speed * 0.05;
      p.z += (mz / length) * speed * 0.05;
      p.x = Math.max(-5.3, Math.min(5.3, p.x));
      p.z = Math.max(-5.3, Math.min(5.3, p.z));
      if (message?.jump && (this.jumpCooldown.get(client.sessionId) || 0) <= 0 && p.y <= 0.02) {
        this.jumpVelocity.set(client.sessionId, 5.2);
        this.jumpCooldown.set(client.sessionId, 0.35);
      }
    });
    this.setSimulationInterval((dt) => this.updateGame(dt), 50);
  }

  onJoin(client: Client, options: { name?: string }) {
    const p = new PlayerState();
    p.name = String(options?.name || 'لاعب').trim().slice(0, 18) || 'لاعب';
    p.color = COLORS[this.state.players.size % COLORS.length];
    p.x = (Math.random() - 0.5) * 3;
    p.z = (Math.random() - 0.5) * 3;
    this.state.players.set(client.sessionId, p);
    if (!this.state.hostId) this.state.hostId = client.sessionId;
    client.send('roomCode', { code: this.roomId });
    this.broadcast('notice', { message: `${p.name} دخل الغرفة` }, { except: client });
  }

  onLeave(client: Client) {
    const player = this.state.players.get(client.sessionId);
    const name = player?.name || 'لاعب';
    this.state.players.delete(client.sessionId);
    this.jumpVelocity.delete(client.sessionId);
    this.jumpCooldown.delete(client.sessionId);
    if (this.state.hostId === client.sessionId) {
      const next = this.state.players.keys().next();
      this.state.hostId = next.done ? '' : next.value;
    }
    this.broadcast('notice', { message: `${name} غادر الغرفة` });
    if (this.state.players.size === 0) this.disconnect();
  }

  private updateGame(deltaMs: number) {
    const dt = Math.min(deltaMs / 1000, 0.1);
    this.jumpCooldown.forEach((v,k)=>this.jumpCooldown.set(k,Math.max(0,v-dt)));
    this.state.players.forEach((p,id) => {
      const velocity = this.jumpVelocity.get(id) || 0;
      if (p.y > 0 || velocity > 0) {
        p.y = Math.max(0, p.y + velocity * dt);
        this.jumpVelocity.set(id, velocity - 12.5 * dt);
        if (p.y <= 0) { p.y = 0; this.jumpVelocity.set(id, 0); }
      }
      if (this.state.phase === 'playing') {
        // A small score for reaching the central challenge area.
        if (Math.abs(p.x) < 1.2 && Math.abs(p.z) < 1.2) p.score += dt * 0.15;
      }
    });
    if (this.state.phase === 'playing') {
      this.state.timeLeft = Math.max(0, this.state.timeLeft - dt);
      if (this.state.timeLeft <= 0) {
        this.state.phase = 'finished';
        let winner = 'لاعب';
        let best = -1;
        this.state.players.forEach(p => { if (p.score > best) { best = p.score; winner = p.name; } });
        this.broadcast('notice', { message: `انتهت الجولة! الفائز: ${winner} 🏆` });
      }
    }
  }
}

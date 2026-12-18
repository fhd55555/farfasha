import { Server } from 'colyseus';
import { WebSocketTransport } from '@colyseus/ws-transport';
import { createServer } from 'http';
import { PartyRoom } from './rooms/PartyRoom.js';

const port = Number(process.env.PORT || 2567);
const httpServer = createServer();
const gameServer = new Server({
  transport: new WebSocketTransport({ server: httpServer }),
});

gameServer.define('party', PartyRoom);
gameServer.onShutdown(() => console.log('Farfasha server is shutting down.'));
httpServer.listen(port, '0.0.0.0', () => {
  console.log(`🎉 Farfasha server listening on port ${port}`);
});

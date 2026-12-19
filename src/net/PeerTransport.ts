import Peer, { type DataConnection } from 'peerjs';
import { roomPeerId, type NetMessage } from './protocol';
import { HOST_ID, type RoomTransport, type TransportEvents } from './transport';

/**
 * WebRTC room transport built on PeerJS. The free public PeerJS Cloud server
 * is used only for signaling (finding peers); game data flows directly between
 * the browsers over encrypted WebRTC data channels.
 */
export class PeerTransport implements RoomTransport {
  readonly isHost: boolean;
  private peer: Peer | null = null;
  private conns = new Map<string, DataConnection>();
  private ev: TransportEvents | null = null;
  private closed = false;
  private opened = false;

  constructor(private readonly opts: { mode: 'host' | 'client'; code: string }) {
    this.isHost = opts.mode === 'host';
  }

  start(events: TransportEvents): void {
    this.ev = events;
    const targetId = roomPeerId(this.opts.code);
    try {
      this.peer = this.isHost ? new Peer(targetId, { debug: 0 }) : new Peer({ debug: 0 });
    } catch {
      events.onError('Could not open the connection.', true);
      return;
    }
    const peer = this.peer;

    peer.on('open', () => {
      if (this.closed) return;
      this.opened = true;
      if (this.isHost) {
        this.ev?.onOpen();
      } else {
        // Connect to the host right after our own peer id is ready.
        const conn = peer.connect(targetId, { reliable: true });
        this.conns.set(HOST_ID, conn);
        conn.on('open', () => {
          if (this.closed) {
            try {
              conn.close();
            } catch {
              // ignore
            }
            return;
          }
          this.ev?.onOpen();
        });
        conn.on('data', (data) => {
          this.ev?.onMessage(HOST_ID, data as NetMessage);
        });
        conn.on('close', () => {
          if (!this.closed) this.ev?.onClose('The host closed the room.');
        });
        conn.on('error', () => {
          if (!this.closed && !this.opened) this.ev?.onError('Could not join the room. Try again.', true);
        });
      }
    });

    peer.on('connection', (conn) => {
      if (!this.isHost || this.closed) return;
      const cid = conn.peer;
      conn.on('open', () => {
        if (this.closed) {
          try {
            conn.close();
          } catch {
            // ignore
          }
          return;
        }
        this.conns.set(cid, conn);
        this.ev?.onPeerJoin(cid);
      });
      conn.on('data', (data) => {
        this.ev?.onMessage(cid, data as NetMessage);
      });
      const gone = (): void => {
        if (this.conns.delete(cid)) this.ev?.onPeerLeave(cid);
      };
      conn.on('close', gone);
      conn.on('error', gone);
    });

    peer.on('disconnected', () => {
      if (!this.closed && !peer.destroyed) {
        try {
          peer.reconnect();
        } catch {
          // ignore reconnect failures
        }
      }
    });

    peer.on('error', (err: Error & { type?: string }) => {
      if (this.closed) return;
      const type = err.type ?? '';
      if (type === 'peer-unavailable') {
        this.ev?.onError('Room not found. Check the code and try again.', true);
        return;
      }
      if (type === 'unavailable-id') {
        this.ev?.onError('taken', true);
        return;
      }
      if (!this.opened) {
        this.ev?.onError('Could not reach the room service. Check your internet and try again.', true);
      } else {
        this.ev?.onError('A connection problem happened. Trying to reconnect.', false);
      }
    });
  }

  broadcast(msg: NetMessage): void {
    if (this.closed) return;
    if (!this.isHost) {
      this.sendTo(HOST_ID, msg);
      return;
    }
    for (const conn of this.conns.values()) this.safeSend(conn, msg);
  }

  sendTo(clientId: string, msg: NetMessage): void {
    if (this.closed) return;
    const conn = this.conns.get(this.isHost ? clientId : HOST_ID);
    if (conn) this.safeSend(conn, msg);
  }

  kick(clientId: string, msg: NetMessage): void {
    if (this.closed || !this.isHost) return;
    const conn = this.conns.get(clientId);
    if (!conn) return;
    this.safeSend(conn, msg);
    this.conns.delete(clientId);
    setTimeout(() => {
      try {
        conn.close();
      } catch {
        // ignore
      }
    }, 120);
  }

  private safeSend(conn: DataConnection, msg: NetMessage): void {
    if (!conn.open) return;
    try {
      conn.send(msg);
    } catch {
      // a broken channel is handled by its close event
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    for (const conn of this.conns.values()) {
      try {
        conn.close();
      } catch {
        // ignore
      }
    }
    this.conns.clear();
    try {
      this.peer?.destroy();
    } catch {
      // ignore
    }
    this.peer = null;
  }
}

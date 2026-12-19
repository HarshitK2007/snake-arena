import type { NetMessage } from './protocol';

/** Transport abstraction: PeerJS in the app, an in-memory hub in tests. */

export const HOST_ID = 'host';

export interface TransportEvents {
  /** Host: the room is open. Client: the data channel to the host is open. */
  onOpen: () => void;
  /** Host only: a remote peer opened a data channel. */
  onPeerJoin: (clientId: string) => void;
  /** Host only: a remote peer closed its data channel. */
  onPeerLeave: (clientId: string) => void;
  onMessage: (fromId: string, msg: NetMessage) => void;
  onError: (reason: string, fatal: boolean) => void;
  onClose: (reason: string) => void;
}

export interface RoomTransport {
  readonly isHost: boolean;
  start(events: TransportEvents): void;
  /** Host: send to every client. Client: send to the host. */
  broadcast(msg: NetMessage): void;
  /** Host: send to one client. Client: send to the host. */
  sendTo(clientId: string, msg: NetMessage): void;
  /** Host: send a final message to a client, then close that client. */
  kick(clientId: string, msg: NetMessage): void;
  close(): void;
}

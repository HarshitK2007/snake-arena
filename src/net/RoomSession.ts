import { ROOM_DEFAULT_BOTS, ROOM_MAX_BOTS, ROOM_MAX_PLAYERS } from '../config';
import type { SimEvent } from '../world/Simulation';
import {
  paletteForName,
  sanitizePlayerName,
  type LobbyPlayer,
  type LobbyState,
  type NetMessage,
  type Snapshot,
  type StartInfo,
} from './protocol';
import { HOST_ID, type RoomTransport, type TransportEvents } from './transport';

export interface RoomSessionCallbacks {
  /** The lobby changed. `you` is the local human slot (0..4). */
  onLobby: (lobby: LobbyState, you: number) => void;
  /** Host started the match (host and clients). */
  onStart: (info: StartInfo) => void;
  /** Client: first food list chunk. */
  onFoods: (items: number[][]) => void;
  /** Client: one world snapshot with events for the local player. */
  onSnapshot: (snap: Snapshot, events: SimEvent[]) => void;
  /** Client: host paused or resumed the room. */
  onPause: (on: boolean) => void;
  /** Host: a client asked to pause. */
  onPauseRequested: () => void;
  /** Host: input from a client human. */
  onInput: (index: number, angle: number | null, boost: boolean) => void;
  /** Host: a client left during a match. */
  onPlayerLeft: (index: number) => void;
  /** Client: the host ended the round; back to the lobby. */
  onRoundEnd: () => void;
  /** The room is gone (host left, connection lost). */
  onClosed: (reason: string) => void;
  /** A recoverable error (shows a toast). */
  onError: (reason: string) => void;
}

const OPEN_TIMEOUT_MS = 12000;

/**
 * Room logic that does not depend on the network library: lobby roster (max 5
 * players, host is slot 0), bots (0..20), message routing and round control.
 * Host uses `transport` to talk to clients; clients talk only to the host.
 */
export class RoomSession {
  readonly isHost: boolean;
  readonly code: string;
  phase: 'lobby' | 'match' = 'lobby';
  /** Local human slot (host 0; client: assigned by the host). */
  you = 0;
  players: LobbyPlayer[] = [];
  bots = ROOM_DEFAULT_BOTS;
  private clients = new Map<string, number>();
  private pending: { resolve: () => void; reject: (err: Error) => void } | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private closedByUs = false;
  private finished = false;

  constructor(
    private readonly transport: RoomTransport,
    isHost: boolean,
    code: string,
    private readonly localName: string,
    private readonly cb: RoomSessionCallbacks,
  ) {
    this.isHost = isHost;
    this.code = code;
    if (isHost) {
      const name = sanitizePlayerName(localName) || 'Host';
      const palette = paletteForName(name, 0);
      this.players = [{ index: 0, name, paletteId: palette.id, special: Boolean(palette.unlockName) }];
    }
  }

  /** Start the transport and resolve when the room is ready (host: open, client: welcome). */
  open(): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      this.pending = { resolve, reject };
      this.timer = setTimeout(() => this.fail('The connection timed out. Check your internet and try again.'), OPEN_TIMEOUT_MS);
      this.transport.start(this.events);
    });
  }

  lobby(): LobbyState {
    return {
      code: this.code,
      players: this.players
        .slice()
        .sort((a, b) => a.index - b.index)
        .map((p) => ({ ...p })),
      bots: this.bots,
    };
  }

  get full(): boolean {
    return this.players.length >= ROOM_MAX_PLAYERS;
  }

  // ---------------------------------------------------------------------------
  // Host actions
  // ---------------------------------------------------------------------------

  setBots(count: number): void {
    if (!this.isHost || this.phase !== 'lobby') return;
    const next = Math.max(0, Math.min(ROOM_MAX_BOTS, Math.floor(count)));
    if (next === this.bots) return;
    this.bots = next;
    this.broadcastLobby();
  }

  /** Host: broadcast the match start. Returns false when not allowed. */
  startMatch(info: StartInfo): boolean {
    if (!this.isHost || this.phase !== 'lobby') return false;
    if (this.players.length !== ROOM_MAX_PLAYERS) return false;
    this.phase = 'match';
    this.transport.broadcast({ t: 'start', info });
    return true;
  }

  broadcastFoods(items: number[][]): void {
    if (!this.isHost) return;
    this.transport.broadcast({ t: 'foods', items });
  }

  /** Host: send every client only the snapshot and events meant for it. */
  sendSnapshots(byIndex: Map<number, { snap: Snapshot; ev: SimEvent[] }>): void {
    if (!this.isHost) return;
    for (const [clientId, index] of this.clients) {
      const data = byIndex.get(index);
      if (!data) continue;
      this.transport.sendTo(clientId, { t: 'snap', snap: data.snap, ev: data.ev });
    }
  }

  setPaused(on: boolean): void {
    if (!this.isHost || this.phase !== 'match') return;
    this.transport.broadcast({ t: 'pause', on });
  }

  /** Host: finish the round for everyone and go back to the room lobby. */
  endRound(): void {
    if (!this.isHost || this.phase !== 'match') return;
    this.phase = 'lobby';
    this.transport.broadcast({ t: 'endRound' });
    this.broadcastLobby();
  }

  // ---------------------------------------------------------------------------
  // Client actions
  // ---------------------------------------------------------------------------

  sendInput(angle: number | null, boost: boolean): void {
    if (this.isHost || this.phase !== 'match') return;
    this.transport.sendTo(HOST_ID, { t: 'input', angle, boost });
  }

  requestPause(): void {
    if (this.isHost || this.phase !== 'match') return;
    this.transport.sendTo(HOST_ID, { t: 'pauseReq' });
  }

  /** Leave the room (host: closes it for everyone). */
  leave(): void {
    if (this.finished) return;
    this.closedByUs = true;
    this.finished = true;
    try {
      if (this.isHost) {
        this.transport.broadcast({ t: 'closed', reason: 'The host closed the room.' });
      } else {
        this.transport.sendTo(HOST_ID, { t: 'leave' });
      }
    } catch {
      // ignore send errors while leaving
    }
    this.transport.close();
  }

  // ---------------------------------------------------------------------------
  // Transport events
  // ---------------------------------------------------------------------------

  private events: TransportEvents = {
    onOpen: () => {
      if (this.finished) return;
      if (this.isHost) {
        this.settle(true);
        this.cb.onLobby(this.lobby(), 0);
      } else {
        this.transport.sendTo(HOST_ID, { t: 'hello', name: this.localName });
      }
    },
    onPeerJoin: () => {
      // Wait for the hello message before adding a player.
    },
    onPeerLeave: (clientId) => {
      if (this.isHost) this.removeClient(clientId);
    },
    onMessage: (fromId, msg) => this.handleMessage(fromId, msg),
    onError: (reason, fatal) => {
      if (this.pending) {
        this.fail(reason);
        return;
      }
      if (fatal) this.cb.onClosed(reason);
      else this.cb.onError(reason);
    },
    onClose: (reason) => {
      if (this.closedByUs || this.finished) return;
      if (this.pending) {
        this.fail(reason);
        return;
      }
      this.cb.onClosed(reason);
    },
  };

  private handleMessage(fromId: string, msg: NetMessage): void {
    if (this.isHost) {
      switch (msg.t) {
        case 'hello':
          this.handleHello(fromId, msg.name);
          break;
        case 'input': {
          const index = this.clients.get(fromId);
          if (index !== undefined) this.cb.onInput(index, msg.angle, msg.boost);
          break;
        }
        case 'pauseReq':
          if (this.phase === 'match') this.cb.onPauseRequested();
          break;
        case 'leave':
          this.removeClient(fromId);
          break;
        default:
          break;
      }
      return;
    }
    switch (msg.t) {
      case 'welcome':
        this.you = msg.you;
        this.adoptLobby(msg.lobby);
        this.settle(true);
        this.cb.onLobby(msg.lobby, this.you);
        break;
      case 'lobby':
        this.adoptLobby(msg.lobby);
        this.cb.onLobby(msg.lobby, this.you);
        break;
      case 'reject':
        if (this.pending) this.fail(msg.reason);
        else this.cb.onClosed(msg.reason);
        break;
      case 'start':
        this.phase = 'match';
        this.cb.onStart(msg.info);
        break;
      case 'foods':
        this.cb.onFoods(msg.items);
        break;
      case 'snap':
        this.cb.onSnapshot(msg.snap, msg.ev ?? []);
        break;
      case 'pause':
        this.cb.onPause(msg.on);
        break;
      case 'endRound':
        this.phase = 'lobby';
        this.cb.onRoundEnd();
        break;
      case 'closed':
        this.finishClosed(msg.reason ?? 'The host closed the room.');
        break;
      default:
        break;
    }
  }

  private handleHello(clientId: string, rawName: string): void {
    const reject = (reason: string): void => this.transport.kick(clientId, { t: 'reject', reason });
    if (this.phase !== 'lobby') {
      reject('The match has started. Try again in a moment.');
      return;
    }
    if (this.full) {
      reject('The room is full (5 players max).');
      return;
    }
    const name = sanitizePlayerName(rawName);
    if (!name) {
      reject('Type your name first.');
      return;
    }
    if (this.players.some((p) => p.name.toLowerCase() === name.toLowerCase())) {
      reject('That name is already in the room.');
      return;
    }
    let index = -1;
    for (let i = 1; i < ROOM_MAX_PLAYERS; i++) {
      if (!this.players.some((p) => p.index === i)) {
        index = i;
        break;
      }
    }
    if (index < 0) {
      reject('The room is full (5 players max).');
      return;
    }
    const palette = paletteForName(name, index);
    this.players.push({ index, name, paletteId: palette.id, special: Boolean(palette.unlockName) });
    this.players.sort((a, b) => a.index - b.index);
    this.clients.set(clientId, index);
    this.transport.sendTo(clientId, { t: 'welcome', you: index, lobby: this.lobby() });
    this.broadcastLobby();
  }

  private removeClient(clientId: string): void {
    const index = this.clients.get(clientId);
    if (index === undefined) return;
    this.clients.delete(clientId);
    this.players = this.players.filter((p) => p.index !== index);
    if (this.phase === 'match') {
      this.cb.onPlayerLeft(index);
    } else {
      this.broadcastLobby();
    }
  }

  private adoptLobby(lobby: LobbyState): void {
    this.players = lobby.players
      .slice()
      .sort((a, b) => a.index - b.index)
      .map((p) => ({ ...p }));
    this.bots = lobby.bots;
  }

  private broadcastLobby(): void {
    if (!this.isHost) return;
    const lobby = this.lobby();
    this.transport.broadcast({ t: 'lobby', lobby });
    this.cb.onLobby(lobby, 0);
  }

  private settle(ok: boolean, reason = ''): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const p = this.pending;
    this.pending = null;
    if (!p) return;
    if (ok) p.resolve();
    else p.reject(new Error(reason || 'Could not connect.'));
  }

  /** Fail while opening the room: reject the promise and close the transport. */
  private fail(reason: string): void {
    this.closedByUs = true;
    this.finished = true;
    this.settle(false, reason);
    this.transport.close();
  }

  private finishClosed(reason: string): void {
    if (this.finished) return;
    this.finished = true;
    this.closedByUs = true;
    this.transport.close();
    this.cb.onClosed(reason);
  }
}

import type { Response } from 'express';

export type GroupEventType =
  | 'expense_created'
  | 'expense_updated'
  | 'expense_deleted'
  | 'payment_created'
  | 'payment_deleted'
  | 'participant_created'
  | 'participant_updated'
  | 'participant_deleted'
  | 'group_updated'
  | 'group_deleted';

export interface GroupChangeEvent {
  type: GroupEventType;
  groupId: string;
  actorClientId?: string;
  ts: string;
}

interface SseClient {
  res: Response;
  heartbeat: NodeJS.Timeout;
  cleanup: () => void;
}

const HEARTBEAT_INTERVAL_MS = 25_000;

export class GroupEventHub {
  private readonly channels = new Map<string, Set<SseClient>>();

  subscribe(groupId: string, res: Response): () => void {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    let closed = false;
    let client: SseClient;

    const cleanup = () => {
      if (closed) return;
      closed = true;
      clearInterval(client.heartbeat);
      const set = this.channels.get(groupId);
      if (set) {
        set.delete(client);
        if (set.size === 0) {
          this.channels.delete(groupId);
        }
      }
    };

    const heartbeat = setInterval(() => {
      if (closed) return;
      try {
        res.write(': ping\n\n');
      } catch {
        cleanup();
      }
    }, HEARTBEAT_INTERVAL_MS);

    heartbeat.unref?.();

    client = { res, heartbeat, cleanup };

    let set = this.channels.get(groupId);
    if (!set) {
      set = new Set<SseClient>();
      this.channels.set(groupId, set);
    }
    set.add(client);

    res.on('close', cleanup);

    try {
      const initial = JSON.stringify({ groupId, ts: new Date().toISOString() });
      res.write(`event: connected\ndata: ${initial}\n\n`);
    } catch {
      cleanup();
    }

    return cleanup;
  }

  publish(groupId: string, event: Omit<GroupChangeEvent, 'groupId' | 'ts'>): void {
    const set = this.channels.get(groupId);
    if (!set || set.size === 0) return;

    const payload: GroupChangeEvent = {
      ...event,
      groupId,
      ts: new Date().toISOString(),
    };
    const frame = `event: group_changed\ndata: ${JSON.stringify(payload)}\n\n`;

    for (const client of Array.from(set)) {
      try {
        client.res.write(frame);
      } catch {
        client.cleanup();
      }
    }
  }

  closeAll(): void {
    for (const set of Array.from(this.channels.values())) {
      for (const client of Array.from(set)) {
        client.cleanup();
        try {
          client.res.end();
        } catch {
          // ignore already-closed sockets
        }
      }
    }
    this.channels.clear();
  }
}

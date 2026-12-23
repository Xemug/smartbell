import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Only one tab uses the offline queue: each has its own cache, and saving one would overwrite the
 * writes queued in the other. The tab that holds a Web Lock runs the app; any other shows
 * `OtherTabNotice` until the user moves the app there.
 *
 * Taking over: the new tab says so on the channel and queues for the lock; the old one sends what is
 * on its way, stores the rest and lets go. One that doesn't answer (the system froze it) has the lock
 * taken by force: its writes were stored as they were made. Any the device could not store stay in
 * its memory, and it says so, until the app comes back to it.
 */
const LOCK = 'smartbell-queue';
const CHANNEL = 'smartbell';

/** In ms. Tests shorten them. */
export const tabTiming = {
  /** How long a new tab waits for the lock: a reload may ask before the old page has let go. */
  grace: 300,
  /** How long a tab being left waits for the writes it is sending. */
  sends: 3000,
  /** How long to wait for the other tab before taking the lock by force. More than `sends`. */
  force: 8000,
};

/** `unsaved`: the other tab kept the app, as it has writes the device could not store. */
export type TabPlace = 'asking' | 'here' | 'elsewhere' | 'taking' | 'unsaved';

export interface TabHandlers {
  /** Another tab wants the app: store everything. False if that failed and this tab must keep it. */
  handOver: () => Promise<boolean>;
  /** The app is no longer this tab's, handed over or taken by force: store and send nothing more. */
  leave: () => void;
}

function joinTabs(show: (place: TabPlace) => void, handlers: () => TabHandlers) {
  const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(CHANNEL);
  /** Lets go of the lock; set while this tab holds it. */
  let release: (() => void) | null = null;
  let waiting: AbortController | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let taking = false;
  let handing = false;
  let closed = false;

  const settle = (place: TabPlace) => {
    clearTimeout(timer);
    waiting = null;
    taking = false;
    show(place);
  };

  const request = async (options: LockOptions) => {
    let granted = false;
    try {
      await navigator.locks.request(LOCK, options, () => {
        if (closed) return undefined;
        granted = true;
        return new Promise<void>((resolve) => {
          release = resolve;
          settle('here');
        });
      });
    } catch (error) {
      if (closed) return;
      if (granted) {
        // Another tab took it by force.
        release = null;
        handlers().leave();
        settle('elsewhere');
      } else if ((error as Error | undefined)?.name !== 'AbortError') {
        // Locks don't work here: run as a browser without them does.
        console.error('offline queue: could not ask for the tab lock', error);
        settle('here');
      }
    }
  };

  /** Queues for the lock, and gives up after `ms`. */
  const queue = (ms: number, giveUp: () => void) => {
    const own = new AbortController();
    waiting = own;
    timer = setTimeout(() => {
      own.abort();
      giveUp();
    }, ms);
    void request({ signal: own.signal });
  };

  const handOver = async () => {
    if (!release || handing) return;
    handing = true;
    const stored = await handlers()
      .handOver()
      .catch((error: unknown) => {
        console.error('offline queue: could not hand over to the other tab', error);
        return false;
      });
    handing = false;
    // Taken by force meanwhile, or the page is closing.
    if (!release || closed) return;
    if (!stored) {
      channel?.postMessage('kept');
      return;
    }
    const letGo = release;
    release = null;
    handlers().leave();
    settle('elsewhere');
    letGo();
  };

  if (channel)
    channel.onmessage = ({ data }: MessageEvent<unknown>) => {
      if (data === 'take') void handOver();
      if (data === 'kept' && taking) {
        waiting?.abort();
        settle('unsaved');
      }
    };

  queue(tabTiming.grace, () => settle('elsewhere'));

  return {
    take: () => {
      if (release || taking) return;
      taking = true;
      show('taking');
      channel?.postMessage('take');
      queue(tabTiming.force, () => void request({ steal: true }));
    },
    close: () => {
      closed = true;
      clearTimeout(timer);
      waiting?.abort();
      release?.();
      channel?.close();
    },
  };
}

/** Whether this browser can tell its tabs apart. Without it every tab runs the app. */
export const canLockTabs = () => typeof navigator !== 'undefined' && !!navigator.locks;

/** Where the app is running, and `take` to bring it to this tab. */
export function useTabPlace(handlers: TabHandlers) {
  const [place, setPlace] = useState<TabPlace>('asking');
  const latest = useRef(handlers);
  latest.current = handlers;
  const tabs = useRef<ReturnType<typeof joinTabs>>();
  useEffect(() => {
    const joined = joinTabs(setPlace, () => latest.current);
    tabs.current = joined;
    return joined.close;
  }, []);
  const take = useCallback(() => tabs.current?.take(), []);
  return { place, take };
}

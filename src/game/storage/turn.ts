// Only one open tab plays at a time. Two tabs that write one save in the same moment would
// take results from each other (localStorage has no transactions), so the tab that starts or
// comes back last has the turn and the others step aside until they are used again.

interface Claim {
  at: number;
  id: number;
}

/** The part of BroadcastChannel this needs. */
export interface Channel {
  postMessage(message: unknown): void;
  onmessage: ((event: { data: unknown }) => void) | null;
}

export interface Turn {
  /** This tab plays from now on; every other tab hears it. */
  take(): void;
  /** Called when another tab takes the turn. */
  onLost(listener: () => void): void;
}

const isClaim = (v: unknown): v is Claim => typeof v === 'object' && v !== null && typeof (v as Claim).at === 'number' && typeof (v as Claim).id === 'number';

/** `open` may throw (blocked site data); the game then simply runs without other tabs to mind. */
export function openTurn(open: () => Channel, now: () => number, id: number): Turn {
  let mine: Claim = { at: 0, id };
  let lost: () => void = () => undefined;
  let channel: Channel | null = null;
  try {
    channel = open();
    channel.onmessage = ({ data }) => {
      // Two tabs may start at once and hear each other: the later claim wins, once.
      if (isClaim(data) && (data.at > mine.at || (data.at === mine.at && data.id > mine.id))) lost();
    };
  } catch {
    channel = null;
  }
  return {
    take() {
      mine = { at: now(), id };
      channel?.postMessage(mine);
    },
    onLost: (listener) => (lost = listener),
  };
}

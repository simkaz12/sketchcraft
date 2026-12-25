// Build with friends: is this window in a room now? For the tool windows, which show no live previews there: in a room each
// step goes to everybody's model, and a guest may not take one back.
// Apart from group/store.ts so that a window's code can ask without the room's.
let here = false;
export const setInRoom = (now: boolean) => void (here = now);
export const inRoom = () => here;

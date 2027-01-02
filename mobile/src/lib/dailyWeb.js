// Web stand-in for @daily-co/react-native-daily-js. The native WebRTC build has no
// web target, so the call object always reports that video belongs in the app —
// LiveRoomScreen already renders that as its error state, with a Leave button.
const noop = () => {};

function createCallObject() {
  const handlers = {};
  const call = {
    on(event, fn) { handlers[event] = fn; return call; },
    off(event) { delete handlers[event]; return call; },
    participants: () => ({}),
    join: async () => {
      const err = { errorMsg: 'Live video plays in the sqawk app. Open this stream on your phone.' };
      handlers.error?.(err);
      throw new Error(err.errorMsg);
    },
    leave: async () => { handlers['left-meeting']?.(); },
    destroy: noop,
    setLocalAudio: noop,
    setLocalVideo: noop,
  };
  return call;
}

const Daily = { createCallObject };
export const DailyMediaView = () => null;
export default Daily;

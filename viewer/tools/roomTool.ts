import type { Tool } from "./types";

/**
 * One click inside a room → AI traces its walls into an area polygon.
 * The work is async (vision service), so the tool only raises a request;
 * shell/RoomDetectFlow does the rest.
 */
export function createRoomTool(): Tool {
  return {
    id: "room",
    cursor: "cell",
    down(p, ctx) {
      ctx.requestRoom(p.pdf);
    },
    hasPending: () => false,
    cancel() {},
    draft: () => null,
  };
}

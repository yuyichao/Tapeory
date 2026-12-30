import type { LabelObject } from "./types";

const CORNERS = ["top-left", "top-right", "bottom-left", "bottom-right"];
const ALL = [...CORNERS, "top-center", "bottom-center", "middle-left", "middle-right"];

/** A finger finds a handle from 10 pixels around it. A side shorter than this has handles that leave
 * too little in between to move the object by. */
const SHORT_PX = 44;

/**
 * The handles to resize an object with. On a touch screen, a small one has only those that aren't in
 * the way of its middle; zoomed in, it has the others, too.
 *
 * @param scale Pixels per mm.
 */
export function handlesFor(object: LabelObject, scale: number, touchScreen: boolean): string[] {
  if (!touchScreen) return ALL;

  const [width, height] =
    object.type === "line"
      ? [Math.abs(object.points[2] - object.points[0]), Math.abs(object.points[3] - object.points[1])]
      : [object.width, object.height];
  const narrow = width * scale < SHORT_PX;
  const low = height * scale < SHORT_PX;
  return [
    ...(narrow && low ? ["bottom-right"] : CORNERS),
    ...(low ? [] : ["top-center", "bottom-center"]),
    ...(narrow ? [] : ["middle-left", "middle-right"]),
  ];
}

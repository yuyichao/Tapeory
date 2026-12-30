import type { Context } from "konva/lib/Context";
import type { Shape } from "konva/lib/Shape";
import type { Text } from "konva/lib/shapes/Text";

/**
 * Draws the lines of a text node the way the print renderer does (LabelRenderer.cs): all of them,
 * in their full length, also where they run past the box. Konva's own drawing leaves out the lines
 * that are too many for the height of the box, and the end of those that are too long.
 */
export function drawLines(context: Context, shape: Shape): void {
  const node = shape as Text;
  const lines = node.text().split("\n");
  const lineHeight = node.lineHeight() * node.fontSize();
  const free = node.height() - lines.length * lineHeight;
  const top = node.verticalAlign() === "middle" ? free / 2 : node.verticalAlign() === "bottom" ? free : 0;
  const align = node.align() as "left" | "center" | "right";
  const x = align === "center" ? node.width() / 2 : align === "right" ? node.width() : 0;

  context.setAttr("font", `${node.fontStyle()} ${node.fontSize()}px ${node.fontFamily()}`);
  context.setAttr("textBaseline", "alphabetic");
  context.setAttr("textAlign", align);
  context.setAttr("fillStyle", node.fill());

  // The ascent and the descent of the font are centred in the line.
  const { fontBoundingBoxAscent, fontBoundingBoxDescent } = context.measureText("M");
  const baseline = (fontBoundingBoxAscent - fontBoundingBoxDescent) / 2 + lineHeight / 2;
  lines.forEach((line, i) => context.fillText(line, x, top + i * lineHeight + baseline));
}

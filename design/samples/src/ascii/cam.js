/**
 * The camera, shared by the renderer and the layout: it sits D units from the
 * world origin (the middle of the open section), raised by `elev`, looking at
 * it. Far back, so a part at the top of a long list is drawn the same size as
 * one at the bottom, with a little perspective left in each part.
 */
export const D = 24;

/**
 * The height (world y) a point must have for it to land `dy` device px above
 * the origin on screen, given its world z, the focal length in device px and
 * the camera's elevation. The inverse of the projection, for one point.
 */
export function heightFor(dy, z, focal, elev) {
	const se = Math.sin(elev);
	const ce = Math.cos(elev);
	return (dy * (D - z * ce) + focal * z * se) / (focal * ce + dy * se);
}

/**
 * The camera, shared by the renderer and the layout: it sits D units from the
 * world origin, raised by `elev`, looking at the origin. Far enough that every
 * part is seen from a little above, near enough to keep some perspective.
 */
export const D = 12;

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

/** Screen offset (device px, up positive) of a world point, the other way. */
export function screenY(y, z, focal, elev) {
	const se = Math.sin(elev);
	const ce = Math.cos(elev);
	return (focal * (y * ce - z * se)) / (D - y * se - z * ce);
}

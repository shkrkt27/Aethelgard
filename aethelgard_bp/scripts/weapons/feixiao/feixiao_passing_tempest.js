import { tempestDamage } from "./feixiao_combat_math.js";
import { createTempestSkill, facing, isTempestEnemy } from "./feixiao_skill.js";

export const PASSING_TEMPEST = Object.freeze({
    name: "Passing Tempest",
    damage: 20,
    cooldown: 160,
    range: 12,
    halfAngle: Math.PI / 4,
    height: 2.5,
    flash: 23,
    release: 29,
    impact: 35,
    end: 60
});

// Measure the sector on the horizontal plane. A low ledge can be cleared,
// but a wall across the path to an individual foe blocks that hit.
function inSweep(dim, origin, line, point) {
    const x = point.x - origin.x,
        y = point.y - origin.y,
        z = point.z - origin.z;
    const distance = Math.hypot(x, z);
    if (
        distance < 0.001 ||
        distance > PASSING_TEMPEST.range ||
        Math.abs(y) > PASSING_TEMPEST.height ||
        x * line.x + z * line.z < distance * Math.cos(PASSING_TEMPEST.halfAngle) - 1e-6
    )
        return false;
    const length = Math.hypot(distance, y);
    return !dim.getBlockFromRay(
        { ...origin, y: origin.y + 1.1 },
        { x: x / length, y: y / length, z: z / length },
        { maxDistance: length, includeLiquidBlocks: false, includePassableBlocks: false }
    );
}

export function createPassingTempest(runtime) {
    function prepare(s) {
        s.line = facing(s.player);
        return true;
    }

    function advance(s, age) {
        const { player } = s;
        if (!s.origin) {
            s.line = facing(player);
            if (age >= PASSING_TEMPEST.release) s.origin = { ...player.location };
        }
        if (age < PASSING_TEMPEST.impact) return true;
        // The three luminous cuts are one attack, including when the area is empty.
        s.finished = true;
        s.impacts = [];
        const dim = player.dimension;
        const damage = tempestDamage(player, PASSING_TEMPEST.damage);
        const maxDistance = Math.hypot(PASSING_TEMPEST.range, PASSING_TEMPEST.height);
        for (const target of dim.getEntities({ location: s.origin, maxDistance })) {
            try {
                if (!isTempestEnemy(player, target, runtime.eligible)) continue;
                const point = target.location;
                if (inSweep(dim, s.origin, s.line, point) && runtime.hit(player, target, damage)) {
                    s.impacts.push(point);
                }
            } catch {
                /* A despawning entity must not cancel hits on the others. */
            }
        }
        return true;
    }

    return createTempestSkill(runtime, PASSING_TEMPEST, { requiresTarget: false, prepare, advance });
}

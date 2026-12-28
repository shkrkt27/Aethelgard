import { notifySkill } from "../../core/skill_notifications.js";
import { tempestDamage } from "./feixiao_combat_math.js";
import { alive, clearPath, createTempestSkill, lane } from "./feixiao_skill.js";

export const IRONTALON = Object.freeze({
    name: "Irontalon",
    range: 12,
    cooldown: 200,
    damage: 25,
    weaknessTicks: 400,
    leap: 6,
    dive: 21,
    impact: 26,
    end: 52,
    height: 4,
    reach: 1.25
});

const UP = { x: 0, y: 1, z: 0 };
const DOWN = { x: 0, y: -1, z: 0 };
const HAZARD =
    /:(magma|cactus|fire|soul_fire|campfire|soul_campfire|powder_snow|lava|flowing_lava|wither_rose|sweet_berry_bush)$/;
const HEADROOM = 1.9;
const APPROACHES = [0, 1, -1, 2, -2, 3, -3, 4].map(n => ({
    cos: Math.cos((n * Math.PI) / 4),
    sin: Math.sin((n * Math.PI) / 4)
}));
const horizontal = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const unsafe = block => !block || block.isLiquid || HAZARD.test(block.typeId);

function cell(dim, point, y) {
    return dim.getBlock({ x: Math.floor(point.x), y: Math.floor(y), z: Math.floor(point.z) });
}

function groundAt(dim, point) {
    // Start above a one-block step. Keep fractional surfaces such as slabs.
    const ray = dim.getBlockFromRay({ ...point, y: point.y + 1.1 }, DOWN, {
        maxDistance: 3,
        includeLiquidBlocks: true,
        includePassableBlocks: false
    });
    // A missed ray is not evidence of a void. Check the actual cell underfoot.
    const block = ray?.block && !ray.block.isAir ? ray.block : cell(dim, point, point.y - 0.05);
    if (unsafe(block) || block.isAir) return;
    const face = ray?.faceLocation?.y;
    const top = face > 0 && face <= 1 ? Math.round(face * 10000) / 10000 : 1;
    const y = block.location.y + top;
    if (y > point.y + 1.01 || unsafe(cell(dim, point, y + 0.05))) return;
    return { ...point, y };
}

function maxFeetY(dim, p) {
    const hit = dim.getBlockFromRay({ ...p, y: p.y + 0.1 }, UP, {
        maxDistance: 7,
        includeLiquidBlocks: true,
        includePassableBlocks: false
    });
    if (!hit || hit.block.isAir || hit.block.location.y < p.y) return Infinity;
    return hit.block.location.y - HEADROOM;
}

function reject(s, message) {
    notifySkill(s.player, IRONTALON.name, message);
    return false;
}

function move(player, point, line) {
    return player.tryTeleport(point, {
        checkForBlocks: true,
        keepVelocity: false,
        rotation: { x: 0, y: (Math.atan2(-line.x, line.z) * 180) / Math.PI }
    });
}

function updateRoute(s, landNow = false) {
    const dim = s.player.dimension;
    try {
        const ground = groundAt(dim, s.point);
        if (!ground) return reject(s, "No safe ground under the target.");
        if (s.ground && Math.abs(ground.y - s.ground.y) > 1) return false;
        const limit = maxFeetY(dim, ground);
        if (limit < ground.y + 0.5) return reject(s, "Ceiling too low. Find room for a short leap.");

        // Prefer the original approach. Keep the chosen side while tracking a moving target.
        for (const { cos, sin } of APPROACHES) {
            const x = s.line.x * cos - s.line.z * sin;
            const z = s.line.z * cos + s.line.x * sin;
            const landing = groundAt(dim, {
                x: ground.x - IRONTALON.reach * x,
                y: ground.y,
                z: ground.z - IRONTALON.reach * z
            });
            if (!landing || Math.abs(landing.y - ground.y) > 1) continue;
            const high = Math.max(ground.y, landing.y);
            const maxY = Math.min(limit, maxFeetY(dim, landing));
            if (maxY < high + 0.5) continue;
            const line = { x, y: 0, z };
            if (!clearPath(dim, { ...landing, y: high }, line, IRONTALON.reach)) continue;
            // Only the engine sees the entire player hitbox. Try another side if it clips.
            if (landNow && !move(s.player, landing, line)) continue;
            s.line = line;
            s.ground = ground;
            s.landing = landing;
            s.maxY = maxY;
            s.tracked = s.point;
            return true;
        }
        return reject(s, "No safe landing spot beside the target.");
    } catch {
        return reject(s, "Could not read the terrain. Try again.");
    }
}

function interrupt(s) {
    if (!s.airborne) return;
    try {
        const { player } = s;
        if (!alive(player) || player.dimension.id !== s.dimension || horizontal(player.location, s.lastPosition) > 1.4)
            return;
        player.tryTeleport(s.departure, { checkForBlocks: true, keepVelocity: false });
    } catch {
        /* The player may have left the world. */
    }
}

function weaken(target) {
    if (!alive(target)) return;
    const current = target.getEffect("weakness");
    if (!current || (current.amplifier === 0 && current.duration < IRONTALON.weaknessTicks)) {
        target.addEffect("weakness", IRONTALON.weaknessTicks, { amplifier: 0, showParticles: true });
    }
}

export function createIrontalon(runtime) {
    function advance(s, age) {
        const { player, target, point } = s;
        if (age < IRONTALON.leap) return true;
        if (age === IRONTALON.leap) {
            s.departure = { ...player.location };
            const aim = lane(s.departure, point);
            if (!aim || aim.distance > IRONTALON.range || !clearPath(player.dimension, s.departure, aim, aim.distance))
                return false;
            s.line = aim;
            s.anchor = point;
        }
        // Track ordinary movement, but never chase a teleport through the map.
        if (
            horizontal(s.anchor, point) > 3.5 ||
            Math.abs(point.y - s.anchor.y) > 2 ||
            (s.airborne && (horizontal(s.ground, point) > 1.1 || horizontal(player.location, s.lastPosition) > 1.4))
        )
            return false;
        // Recheck on movement, takeoff, dive and impact, not every stationary frame.
        if (age === IRONTALON.impact) {
            if (!updateRoute(s, true)) return false;
            s.airborne = false;
            s.finished = true;
            if (runtime.hit(player, target, tempestDamage(player, IRONTALON.damage))) {
                // Effects may be rejected by a boss or by a dying entity. The impact still landed.
                try {
                    weaken(target);
                } catch {}
            }
            return true;
        }
        if (
            age === IRONTALON.leap ||
            age === IRONTALON.dive ||
            horizontal(s.tracked, point) > 0.001 ||
            s.tracked.y !== point.y
        ) {
            if (!updateRoute(s)) return false;
        }
        const lift = Math.min(1, (age - IRONTALON.leap) / (IRONTALON.dive - IRONTALON.leap));
        const fall = Math.max(0, (age - IRONTALON.dive) / (IRONTALON.impact - IRONTALON.dive)) ** 2;
        const apex = Math.min(s.maxY, s.ground.y + IRONTALON.height + 0.35 * Math.sin(lift * Math.PI));
        // In low rooms, hover slightly to the side instead of inside the victim.
        const slide = apex - s.ground.y < HEADROOM ? 0.8 + 0.2 * fall : fall;
        const end = {
            x: s.ground.x + (s.landing.x - s.ground.x) * slide,
            y: apex + (s.landing.y - apex) * fall,
            z: s.ground.z + (s.landing.z - s.ground.z) * slide
        };
        if (!move(player, end, s.line)) return reject(s, "The leap is obstructed.");
        s.lastPosition = end;
        s.airborne = true;
        return true;
    }
    return createTempestSkill(runtime, IRONTALON, { prepare: updateRoute, advance, interrupt });
}
